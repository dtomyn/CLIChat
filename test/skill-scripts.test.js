// Plan 32, Release 2: running a skill's own script (lib/skill-scripts.js). Only .ps1 / .js / .py, from a fresh copy of
// an allowed, unchanged skill folder; a short environment without secrets; the chat's project folder as working folder;
// a time limit that ends the whole process tree (cli-bin stopTree); output capped; refused when Lumen's data folder is
// inside a chat folder; the audit log.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-skill-scripts-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const trust = require('../lib/skill-trust');
const scripts = require('../lib/skill-scripts');
const { stopTree } = require('../lib/cli-bin');
const SKILLS = path.join(process.env.LUMEN_DATA, 'skills');
const project = path.join(temp, 'project');
fs.mkdirSync(project, { recursive: true });

test.before(() => trust.useKeyForTests(Buffer.alloc(32, 3)));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

function makeSkill(id, files) {
  const folder = path.join(SKILLS, id);
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [rel, text] of Object.entries({ 'SKILL.md': '---\ntitle: T\n---\n\nT.\n', ...files })) {
    const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
  }
  return folder;
}
// Release 2's plain run (sandbox: null); the sandbox is tested with a stand-in below and for real in e2e/skill-sandbox.spec.js.
const runIt = (o) => scripts.run({ workspace: project, folders: [project], timeoutMs: 20000, sandbox: null, ...o });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a .js script runs from a copy, in the project folder, with its inputs and Lumen\'s variables', async () => {
  makeSkill('my-tidy', { 'scripts/tidy.js': `const fs=require('fs');fs.writeFileSync('out.txt', process.argv.slice(2).join('|'));console.log(JSON.stringify({cwd:process.cwd(),dir:process.env.LUMEN_SKILL_DIR,ws:process.env.LUMEN_WORKSPACE,here:__dirname}));process.exit(3)` });
  const { hash } = await trust.allow('my-tidy');
  const r = await runIt({ skill: 'my-tidy', script: 'scripts/tidy.js', args: ['a b', 'c'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.exitCode, 3);
  assert.equal(r.hash, hash);
  assert.equal(fs.readFileSync(path.join(project, 'out.txt'), 'utf8'), 'a b|c');
  const seen = JSON.parse(r.output.trim());
  assert.equal(path.resolve(seen.cwd).toLowerCase(), path.resolve(project).toLowerCase());
  assert.equal(path.resolve(seen.ws).toLowerCase(), path.resolve(project).toLowerCase());
  assert.ok(!seen.here.toLowerCase().startsWith(SKILLS.toLowerCase()), 'runs from a copy, not from the skill folder');
  assert.equal(path.resolve(seen.dir, 'scripts').toLowerCase(), seen.here.toLowerCase());
  assert.equal(fs.existsSync(seen.dir), false, 'the copy is removed afterwards');
});

test('only .ps1, .js and .py run: .cmd, .bat, .sh and .exe are refused, and so is a path outside scripts/', async () => {
  makeSkill('my-kinds', { 'scripts/a.cmd': 'echo hi', 'scripts/a.bat': 'echo hi', 'scripts/a.sh': 'echo hi', 'scripts/a.exe': 'MZ', 'references/a.js': 'console.log(1)', 'scripts/ok.js': '' });
  await trust.allow('my-kinds');
  for (const script of ['scripts/a.cmd', 'scripts/a.bat', 'scripts/a.sh', 'scripts/a.exe', 'references/a.js', 'scripts/../references/a.js', 'scripts\\ok.js', '/scripts/ok.js']) {
    const r = await runIt({ skill: 'my-kinds', script });
    assert.equal(r.ok, false, script);
    assert.equal(r.reason, 'type', script);
  }
  const missing = await runIt({ skill: 'my-kinds', script: 'scripts/none.js' });
  assert.equal(missing.reason, 'missing');
});

test('a skill that is not allowed, changed since, or whose card showed another fingerprint does not run', async () => {
  const folder = makeSkill('my-guard', { 'scripts/x.js': 'require("fs").writeFileSync("guard.txt","ran")' });
  assert.equal((await runIt({ skill: 'my-guard', script: 'scripts/x.js' })).reason, 'not-allowed');
  const { hash } = await trust.allow('my-guard');
  assert.equal((await runIt({ skill: 'my-guard', script: 'scripts/x.js', expectHash: 'f'.repeat(64) })).reason, 'changed');
  fs.writeFileSync(path.join(folder, 'references.md'), 'new');
  const r = await runIt({ skill: 'my-guard', script: 'scripts/x.js', expectHash: hash });
  assert.equal(r.reason, 'changed');
  assert.match(r.message, /changed after you allowed it/i);
  assert.equal(fs.existsSync(path.join(project, 'guard.txt')), false);
  assert.equal((await runIt({ skill: 'excel', script: 'scripts/x.js' })).reason, 'not-allowed');
});

test('refused when Lumen\'s data folder is inside one of the chat\'s folders', async () => {
  makeSkill('my-inside', { 'scripts/x.js': '' });
  await trust.allow('my-inside');
  for (const folder of [temp, process.env.LUMEN_DATA, SKILLS]) {
    const r = await scripts.run({ skill: 'my-inside', script: 'scripts/x.js', workspace: project, folders: [project, folder] });
    assert.equal(r.reason, 'data-inside-folder', folder);
  }
});

test('no secrets reach the script: only a short list of variables, plus Lumen\'s own', async () => {
  makeSkill('my-env', { 'scripts/env.js': 'console.log(JSON.stringify(Object.keys(process.env)))' });
  await trust.allow('my-env');
  Object.assign(process.env, { ADO_PAT: 'secret', GITHUB_TOKEN: 'secret', OPENAI_API_KEY: 'secret', MY_PASSWORD: 'secret' });
  try {
    const r = await runIt({ skill: 'my-env', script: 'scripts/env.js' });
    const keys = JSON.parse(r.output.trim()).map((k) => k.toUpperCase());
    for (const k of ['ADO_PAT', 'GITHUB_TOKEN', 'OPENAI_API_KEY', 'MY_PASSWORD', 'LUMEN_DATA']) assert.ok(!keys.includes(k), k);
    assert.ok(keys.includes('PATH'));
    assert.ok(keys.includes('LUMEN_SKILL_DIR') && keys.includes('LUMEN_WORKSPACE'));
  } finally { for (const k of ['ADO_PAT', 'GITHUB_TOKEN', 'OPENAI_API_KEY', 'MY_PASSWORD']) delete process.env[k]; }
  const env = scripts.reducedEnv({ PATH: 'p', SystemRoot: 'r', AZURE_DEVOPS_EXT_PAT: 'x', psmodulepath: 'm' });
  assert.deepEqual(Object.keys(env).sort(), ['PATH', 'SystemRoot']);
  // Where Windows PowerShell keeps its list of commands. Without it, a computer that moved the list (GitHub's test
  // machines) builds it again on every run, which takes 20 seconds or more.
  assert.deepEqual(scripts.reducedEnv({ PSModuleAnalysisCachePath: 'C:\\cache\\list' }), { PSModuleAnalysisCachePath: 'C:\\cache\\list' });
});

test('the time limit ends the script and the program it started', async () => {
  const beat = path.join(temp, 'beat.txt');
  const child = `setInterval(()=>require('fs').appendFileSync(${JSON.stringify(beat)},'.'),50)`;
  makeSkill('my-slow', { 'scripts/slow.js': `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});setInterval(()=>{},1000)` });
  await trust.allow('my-slow');
  const r = await runIt({ skill: 'my-slow', script: 'scripts/slow.js', timeoutMs: 1500 });
  assert.equal(r.ok, true);
  assert.equal(r.timedOut, true);
  await sleep(400);
  const size = fs.statSync(beat).size;
  await sleep(600);
  assert.equal(fs.statSync(beat).size, size, 'the grandchild stopped too');
});

test('stopTree ends a process and its children', async () => {
  const beat = path.join(temp, 'beat2.txt');
  const child = `setInterval(()=>require('fs').appendFileSync(${JSON.stringify(beat)},'.'),50)`;
  const p = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});setInterval(()=>{},1000)`], { stdio: 'ignore' });
  try {
    // Under the full suite's load the grandchild can take a while to start: wait for its first beat.
    for (let i = 0; i < 100 && !fs.existsSync(beat); i++) await sleep(100);
    assert.ok(fs.existsSync(beat));
    await stopTree(p);
    await sleep(300);
    const size = fs.statSync(beat).size;
    await sleep(500);
    assert.equal(fs.statSync(beat).size, size);
  } finally { await stopTree(p); } // a failed check must not leave the process keeping the test file alive
});

test('output is capped at 200 KB', async () => {
  makeSkill('my-loud', { 'scripts/loud.js': 'process.stdout.write("x".repeat(300*1024));process.stderr.write("E")' });
  await trust.allow('my-loud');
  const r = await runIt({ skill: 'my-loud', script: 'scripts/loud.js' });
  assert.ok(Buffer.byteLength(r.output) <= scripts.OUTPUT_LIMIT + 100);
  assert.match(r.output, /output cut at 200 KB/);
});

test('a .ps1 script runs in Windows PowerShell', { skip: process.platform !== 'win32' }, async () => {
  makeSkill('my-ps', { 'scripts/hi.ps1': 'param($Name) Write-Output "Hello $Name"; exit 4' });
  await trust.allow('my-ps');
  const r = await runIt({ skill: 'my-ps', script: 'scripts/hi.ps1', args: ['Priya'] });
  assert.equal(r.exitCode, 4, r.output);
  assert.match(r.output, /Hello Priya/);
});

test('a .py script is refused in plain words when Python is not installed', async () => {
  makeSkill('my-py', { 'scripts/x.py': 'print(1)' });
  await trust.allow('my-py');
  const r = await runIt({ skill: 'my-py', script: 'scripts/x.py', env: { PATH: path.join(temp, 'empty') } });
  assert.equal(r.reason, 'python-missing');
  assert.match(r.message, /Python isn't installed/);
  // A Microsoft Store stand-in (WindowsApps\python.exe) doesn't count.
  const apps = path.join(temp, 'WindowsApps'); fs.mkdirSync(apps, { recursive: true }); fs.writeFileSync(path.join(apps, 'python.exe'), '');
  assert.equal(scripts.findPython({ PATH: apps }), null);
});

test('the audit log gets one line per event, without the output', async () => {
  scripts.audit({ event: 'run', conversationId: 'c1', skill: 'my-tidy', script: 'scripts/tidy.js', folderHash: 'h', args: ['a'], exitCode: 0, files: ['x'] });
  scripts.audit({ event: 'refused', reason: 'changed', conversationId: 'c1', skill: 'my-tidy', script: 'scripts/tidy.js' });
  const lines = fs.readFileSync(path.join(process.env.LUMEN_DATA, 'skill-script-audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].event, 'run');
  assert.ok(Number.isFinite(lines[0].at));
  assert.equal(lines[1].reason, 'changed');
  assert.equal(scripts.ranByHand('c1', 'my-tidy', 'scripts/tidy.js'), true);
  assert.equal(scripts.ranByHand('c2', 'my-tidy', 'scripts/tidy.js'), false);
});

// Release 3: a stand-in for lib/skill-sandbox.js, available or not.
function stubSandbox(available, answer = { ok: true, exitCode: 0, output: 'boxed', timedOut: false, ms: 5 }) {
  const calls = [];
  return { calls, status: async () => (available ? { sandbox: true, exec: 'C:\\mxc\\wxc-exec.exe' } : { sandbox: false, reason: 'not-installed' }),
    run: async (plan, opts) => { calls.push({ plan, opts, skillMd: fs.readFileSync(path.join(plan.copy, 'SKILL.md'), 'utf8') }); return answer; } };
}

test('with a sandbox, an approved program runs in it, from the checked copy, with the skill\'s network hosts; the result says mxc', async () => {
  makeSkill('my-boxed', { 'SKILL.md': '---\ntitle: Boxed\nnetwork: api.example.com, *.bad.com\n---\n\nB.\n', 'scripts/b.js': 'console.log(1)' });
  const { hash } = await trust.allow('my-boxed');
  const sb = stubSandbox(true);
  const r = await runIt({ skill: 'my-boxed', script: 'scripts/b.js', args: ['a', 2], sandbox: sb, expectHash: hash });
  assert.equal(r.ok, true);
  assert.equal(r.sandbox, 'mxc');
  assert.equal(r.hash, hash);
  assert.equal(r.output, 'boxed');
  const [{ plan, opts }] = sb.calls;
  assert.equal(opts.exec, 'C:\\mxc\\wxc-exec.exe');
  assert.equal(plan.ext, '.js');
  assert.deepEqual(plan.args, ['a', '2']);
  assert.deepEqual(plan.hosts, ['api.example.com']);
  assert.ok(plan.file.startsWith(plan.copy));
  assert.ok(!plan.copy.toLowerCase().startsWith(SKILLS.toLowerCase()), 'the copy runs, not the skill folder');
  assert.equal(plan.workspace.toLowerCase(), path.resolve(project).toLowerCase());
  assert.equal(plan.env.LUMEN_SKILL_DIR, plan.copy);
  assert.equal(plan.env.SECRET_TOKEN, undefined);
  assert.equal(fs.existsSync(plan.copy), false, 'the copy is removed afterwards');
});

test('with a sandbox, every Release 2 check still comes first: a skill not allowed or changed never reaches it', async () => {
  const folder = makeSkill('my-boxed-guard', { 'scripts/b.js': 'console.log(1)' });
  const sb = stubSandbox(true);
  assert.equal((await runIt({ skill: 'my-boxed-guard', script: 'scripts/b.js', sandbox: sb })).reason, 'not-allowed');
  await trust.allow('my-boxed-guard');
  fs.writeFileSync(path.join(folder, 'scripts', 'b.js'), 'console.log(2)');
  assert.equal((await runIt({ skill: 'my-boxed-guard', script: 'scripts/b.js', sandbox: sb })).reason, 'changed');
  assert.equal((await runIt({ skill: 'my-boxed-guard', script: 'scripts/x.cmd', sandbox: sb })).reason, 'type');
  assert.equal(sb.calls.length, 0);
});

test('without a sandbox on this computer, the program runs as in Release 2 and the result says none', async () => {
  makeSkill('my-plain', { 'scripts/p.js': 'console.log("plain")' });
  await trust.allow('my-plain');
  const sb = stubSandbox(false);
  const r = await runIt({ skill: 'my-plain', script: 'scripts/p.js', sandbox: sb });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sandbox, 'none');
  assert.match(r.output, /plain/);
  assert.equal(sb.calls.length, 0);
});

test('a sandbox refusal (Store Python) reaches the person in plain words', async () => {
  makeSkill('my-boxed-py', { 'scripts/x.py': 'print(1)' });
  await trust.allow('my-boxed-py');
  const sb = stubSandbox(true, { ok: false, reason: 'python-store' });
  const r = await runIt({ skill: 'my-boxed-py', script: 'scripts/x.py', sandbox: sb, env: { PATH: path.join(temp, 'empty') } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'python-store');
  assert.match(r.message, /Install Python from python\.org to run this skill's program safely/);
});
