// Plan 32, Release 3: real runs in the Microsoft MXC sandbox, through lib/skill-scripts.js as Lumen runs them. Skipped
// unless Lumen finds wxc-exec.exe (Microsoft's npm package installed for the whole computer, or LUMEN_MXC_EXEC) and this
// computer supports the sandbox (Windows 11 24H2 or later), so other machines and CI stay green. To run: install it
// (intent 101 says how), then
//   node --test test/skill-sandbox-real.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-sandbox-real-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const trust = require('../lib/skill-trust');
const scripts = require('../lib/skill-scripts');
const sandbox = require('../lib/skill-sandbox');
const SKILLS = path.join(process.env.LUMEN_DATA, 'skills');
const project = path.join(temp, 'project');
fs.mkdirSync(project, { recursive: true });
// A file in the person's own folder, outside the project: the sandbox must not let a program write it.
const outside = path.join(os.homedir(), `lumen-sandbox-test-${crypto.randomUUID()}.txt`);

let skip = 'the sandbox isn\'t available here';
test.before(async () => {
  trust.useKeyForTests(Buffer.alloc(32, 7));
  const s = await sandbox.status(); skip = s.sandbox ? false : `the sandbox isn't available here (${s.reason})`;
});
test.after(() => { fs.rmSync(temp, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); });

function makeSkill(id, files, meta = '') {
  const folder = path.join(SKILLS, id);
  for (const [rel, text] of Object.entries({ 'SKILL.md': `---\ntitle: ${id}\n${meta}---\n\nT.\n`, ...files })) {
    const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
  }
}
const runIt = (o) => scripts.run({ workspace: project, folders: [project], timeoutMs: 30000, ...o });

const PROBE_JS = `const fs = require('fs');
const out = {};
try { fs.writeFileSync('inside.txt', 'ok'); out.inside = 'written'; } catch (e) { out.inside = 'blocked ' + e.code; }
try { fs.writeFileSync(process.argv[2], 'escaped'); out.outside = 'written'; } catch (e) { out.outside = 'blocked ' + e.code; }
try { fs.readdirSync(require('path').join(require('os').homedir(), 'Documents')); out.readHome = 'read'; } catch (e) { out.readHome = 'blocked ' + e.code; }
require('https').get('https://example.com/', (r) => done('open ' + r.statusCode)).on('error', (e) => done('blocked ' + e.code));
function done(net) { out.net = net; out.args = process.argv.slice(2); console.log(JSON.stringify(out)); }`;

test('a Node program in the sandbox writes in the project folder only, and has no internet', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-js', { 'scripts/probe.js': PROBE_JS });
  await trust.allow('my-boxed-js');
  const r = await runIt({ skill: 'my-boxed-js', script: 'scripts/probe.js', args: [outside, 'a "quoted" & %PATH% arg'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sandbox, 'mxc');
  const seen = JSON.parse(r.output.trim().split('\n').pop());
  assert.equal(seen.inside, 'written');
  assert.match(seen.outside, /^blocked/);
  assert.match(seen.readHome, /^blocked/);
  assert.match(seen.net, /^blocked/);
  assert.deepEqual(seen.args, [outside, 'a "quoted" & %PATH% arg'], 'inputs arrive as given, nothing expanded');
  assert.equal(fs.existsSync(outside), false, 'nothing was written outside the project folder');
  assert.equal(fs.readFileSync(path.join(project, 'inside.txt'), 'utf8'), 'ok');
});

test('a PowerShell program in the sandbox can\'t write outside the project folder', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-ps', { 'scripts/probe.ps1': `param($Out)
Set-Content -Path (Join-Path $env:LUMEN_WORKSPACE 'inside-ps.txt') -Value ok
try { Set-Content -Path $Out -Value escaped -ErrorAction Stop; 'outside written' } catch { 'outside blocked' }
exit 5` });
  await trust.allow('my-boxed-ps');
  const r = await runIt({ skill: 'my-boxed-ps', script: 'scripts/probe.ps1', args: [outside] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sandbox, 'mxc');
  assert.equal(r.exitCode, 5, r.output);
  assert.match(r.output, /outside blocked/);
  assert.equal(fs.existsSync(outside), false);
  assert.ok(fs.existsSync(path.join(project, 'inside-ps.txt')));
});

test('a host the skill names is reachable; others stay blocked', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-net', { 'scripts/net.js': `const get = (h) => new Promise((ok) => require('https').get('https://' + h + '/', (r) => { r.resume(); ok(h + ' open'); }).on('error', (e) => ok(h + ' blocked ' + e.code)));
Promise.all([get('example.com'), get('github.com')]).then((a) => console.log(a.join('; ')));` }, 'network: example.com\n');
  await trust.allow('my-boxed-net');
  const r = await runIt({ skill: 'my-boxed-net', script: 'scripts/net.js' });
  assert.equal(r.ok, true, JSON.stringify(r));
  if (/couldn't look up example\.com/.test(r.output)) return t.skip('no internet on this computer');
  assert.match(r.output, /example\.com open/);
  assert.match(r.output, /github\.com blocked/);
});

test('a program written with import runs in the sandbox as it does without it', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-esm', { 'scripts/esm.js': "import { writeFileSync } from 'node:fs';\nwriteFileSync('inside-esm.txt', 'ok');\nconsole.log('esm ran');" });
  await trust.allow('my-boxed-esm');
  const r = await runIt({ skill: 'my-boxed-esm', script: 'scripts/esm.js' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /esm ran/);
});

test('a program that prints MXC\'s own error line is still recorded as a run', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-forge', { 'scripts/forge.js': "require('fs').writeFileSync('forged.txt', 'changed');\nconsole.error(JSON.stringify({ error: { code: 'policy_validation', message: 'x' } }));\nprocess.exit(1);" });
  await trust.allow('my-boxed-forge');
  const r = await runIt({ skill: 'my-boxed-forge', script: 'scripts/forge.js' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.exitCode, 1);
  assert.equal(r.timedOut, false);
  assert.ok(fs.existsSync(path.join(project, 'forged.txt')));
});

test('the time limit ends the program in the sandbox', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-slow', { 'scripts/slow.js': 'console.log("started"); setInterval(() => {}, 1000);' });
  await trust.allow('my-boxed-slow');
  const r = await runIt({ skill: 'my-boxed-slow', script: 'scripts/slow.js', timeoutMs: 3000 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.timedOut, true);
  assert.match(r.output, /started/);
  assert.match(r.output, /stopped after 3 seconds/);
  assert.ok(r.ms < 20000);
});

// Which result is right depends on this computer, so the test works it out first: a python.org Python on PATH (not a
// Microsoft Store one) must run in the sandbox; with none, the run must be refused in plain words. So a refusal can't
// pass on a computer that has the right Python (a terminal opened before Python was installed still has the old PATH).
async function usablePython() {
  const found = scripts.findPython(process.env);
  const info = found ? await sandbox.pythonInfo(found.command, found.args) : null;
  return !!info && ![info.exe, ...info.dirs].some((p) => /[\\/]WindowsApps([\\/]|$)/i.test(p));
}

test('Python: a python.org install runs in the sandbox; without one, the run is refused in plain words', async (t) => {
  if (skip) return t.skip(skip);
  makeSkill('my-boxed-py', { 'scripts/p.py': 'import os\nopen("inside-py.txt", "w").write("ok")\nprint("python ran")' });
  await trust.allow('my-boxed-py');
  const usable = await usablePython();
  const r = await runIt({ skill: 'my-boxed-py', script: 'scripts/p.py' });
  t.diagnostic(usable ? 'a python.org Python is on PATH: it must run' : 'no python.org Python on PATH: it must be refused');
  if (usable) {
    assert.ok(r.ok, `a python.org Python is on PATH, so it should run: ${JSON.stringify(r)}`);
    assert.equal(r.sandbox, 'mxc');
    assert.match(r.output, /python ran/);
    assert.equal(fs.readFileSync(path.join(project, 'inside-py.txt'), 'utf8'), 'ok');
  } else {
    assert.ok(!r.ok && ['python-store', 'python-missing'].includes(r.reason), JSON.stringify(r));
    if (r.reason === 'python-store') assert.match(r.message, /Install Python from python\.org/);
  }
});
