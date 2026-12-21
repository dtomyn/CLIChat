// Plan 32, Release 3: approved skill programs run in a Microsoft MXC sandbox when the computer has one
// (lib/skill-sandbox.js). These tests need no MXC: they check the request Lumen builds, when the sandbox counts as
// available, how wxc-exec's results are read, and that Store Python is refused. e2e/skill-sandbox.spec.js does a real run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const sandbox = require('../lib/skill-sandbox');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-skill-sandbox-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
const fakeExec = path.join(temp, 'wxc-exec.exe');
fs.writeFileSync(fakeExec, 'MZ');
const WIN11 = '10.0.26300';
const ENV = { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local', USERPROFILE: 'C:\\Users\\p', PATH: 'C:\\Program Files\\Git\\usr\\bin;C:\\Windows\\System32', LUMEN_SKILL_DIR: 'C:\\t\\copy', LUMEN_WORKSPACE: 'C:\\proj' };

test('available only on Windows 11 24H2 or later, with LUMEN_MXC_EXEC naming wxc-exec.exe and its probe passing', async () => {
  sandbox.clearCache();
  const yes = async () => true;
  assert.deepEqual(await sandbox.status({ platform: 'linux', env: { LUMEN_MXC_EXEC: fakeExec }, release: WIN11, probe: yes }), { sandbox: false, reason: 'not-windows' });
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: fakeExec }, release: '10.0.19045', probe: yes }), { sandbox: false, reason: 'old-windows' });
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: {}, release: WIN11, probe: yes }), { sandbox: false, reason: 'not-installed' });
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: path.join(temp, 'none.exe') }, release: WIN11, probe: yes }), { sandbox: false, reason: 'not-installed' });
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: 'wxc-exec.exe' }, release: WIN11, probe: yes }), { sandbox: false, reason: 'not-installed' }, 'a bare name is not looked up on PATH');
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: `"${fakeExec}"` }, release: WIN11, probe: yes }), { sandbox: true, exec: fakeExec });
  sandbox.clearCache();
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: fakeExec }, release: WIN11, probe: async () => false }), { sandbox: false, reason: 'not-supported' });
  sandbox.clearCache();
  let probes = 0;
  const counted = async () => { probes++; return true; };
  await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: fakeExec }, release: WIN11, probe: counted });
  await sandbox.status({ platform: 'win32', env: { LUMEN_MXC_EXEC: fakeExec }, release: WIN11, probe: counted });
  assert.equal(probes, 1, 'the probe runs once per wxc-exec file');
  assert.equal(sandbox.windowsBuild('10.0.26100'), 26100);
  assert.equal(sandbox.windowsBuild('garbage'), 0);
  sandbox.clearCache();
});

test('the request: only the project folder is writable, the network is denied, the clipboard and input injection are blocked', () => {
  const r = sandbox.buildRequest({ command: 'C:\\Program Files\\nodejs\\node.exe', args: ['--preserve-symlinks-main', 'C:\\t\\copy\\scripts\\a.js', 'a b'], readDir: 'C:\\Program Files\\nodejs', copy: 'C:\\t\\copy', workspace: 'C:\\proj', env: ENV, timeoutMs: 120000 });
  assert.equal(r.version, '1.0.0');
  assert.equal(r.containment, 'processcontainer');
  assert.deepEqual(r.filesystem.readwritePaths, ['C:\\proj']);
  assert.deepEqual(r.filesystem.readonlyPaths, ['C:\\t\\copy', 'C:\\Program Files\\nodejs']);
  assert.deepEqual(r.network, { egress: { default: 'deny' } });
  assert.deepEqual(r.ui, { disable: false, clipboard: 'none', injection: false });
  assert.equal(r.process.timeout, 120000);
  assert.equal(r.process.cwd, 'C:\\proj');
  assert.equal(r.process.commandLine, '"C:\\Program Files\\nodejs\\node.exe" --preserve-symlinks-main C:\\t\\copy\\scripts\\a.js "a b"');
  const env = Object.fromEntries(r.process.env.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  assert.equal(env.PATH.split(';')[0], 'C:\\Windows\\System32', 'System32 comes first on PATH');
  assert.ok(!env.PATH.includes('Git'), 'Lumen\'s own PATH is not passed on');
  assert.ok(env.PATH.split(';').includes('C:\\Program Files\\nodejs'));
  assert.equal(env.LUMEN_WORKSPACE, 'C:\\proj');
  assert.equal(env.LOCALAPPDATA, ENV.LOCALAPPDATA);
  assert.equal(Object.keys(env).filter((k) => k.toLowerCase() === 'path').length, 1);
});

test('the request: a skill\'s hosts become allow rules for their addresses on ports 80 and 443', () => {
  const r = sandbox.buildRequest({ command: 'node.exe', args: [], copy: 'C:\\c', workspace: 'C:\\proj', env: ENV, timeoutMs: 1000, allow: ['93.184.215.14/32', '2606:2800:21f:cb07:6820:80da:af6b:8b2c/128'] });
  assert.equal(r.network.egress.default, 'deny');
  assert.deepEqual(r.network.egress.allow, [{ to: [{ cidr: '93.184.215.14/32' }, { cidr: '2606:2800:21f:cb07:6820:80da:af6b:8b2c/128' }], ports: [{ port: 443, protocol: 'tcp' }, { port: 80, protocol: 'tcp' }] }]);
});

test('the request: PowerShell gets Windows PowerShell\'s own module path', () => {
  const r = sandbox.buildRequest({ command: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', args: ['-File', 'x.ps1'], copy: 'C:\\c', workspace: 'C:\\proj', env: { ...ENV, PSModulePath: 'C:\\pwsh7' }, timeoutMs: 1000 });
  assert.ok(!r.process.env.some((l) => /^psmodulepath=/i.test(l)));
});

test('arguments are quoted the way Windows reads them back, and nothing is expanded', () => {
  assert.equal(sandbox.quoteArg('plain'), 'plain');
  assert.equal(sandbox.quoteArg(''), '""');
  assert.equal(sandbox.quoteArg('a b'), '"a b"');
  assert.equal(sandbox.quoteArg('say "hi"'), '"say \\"hi\\""');
  assert.equal(sandbox.quoteArg('C:\\dir with space\\'), '"C:\\dir with space\\\\"');
  assert.equal(sandbox.quoteArg('%USERPROFILE%&|'), '%USERPROFILE%&|');
});

test('network hosts: names only, no wildcards, at most ten', () => {
  assert.deepEqual(sandbox.parseHosts('api.example.com, https://Example.org/x, *.evil.com, bad host, example.org'), { hosts: ['api.example.com', 'example.org'], dropped: ['*.evil.com', 'bad host'] });
  assert.equal(sandbox.parseHosts(Array.from({ length: 12 }, (_, i) => `h${i}.example.com`).join(',')).hosts.length, 10);
  assert.deepEqual(sandbox.parseHosts(''), { hosts: [], dropped: [] });
});

test('hosts are looked up when the program starts; one that can\'t be found is named', async () => {
  const lookup = async (h) => { if (h === 'gone.example') throw new Error('ENOTFOUND'); return [{ address: '1.2.3.4', family: 4 }, { address: '::1', family: 6 }]; };
  assert.deepEqual(await sandbox.resolveHosts(['a.example', 'gone.example'], lookup), { cidrs: ['1.2.3.4/32', '::1/128'], missed: ['gone.example'] });
});

test('Python: the Microsoft Store version is refused with a plain message; a python.org install runs', async () => {
  const apps = path.join(temp, 'Microsoft', 'WindowsApps');
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(path.join(apps, 'python.exe'), '');
  const env = { ...ENV, PATH: apps };
  const store = await sandbox.interpreter('.py', 'x.py', [], env, null);
  assert.equal(store.refuse, 'python-store');
  assert.match(sandbox.MESSAGES['python-store'], /Install Python from python\.org to run this skill's program safely/);
  assert.equal((await sandbox.interpreter('.py', 'x.py', [], { ...ENV, PATH: temp }, null)).refuse, 'python-missing');
  const org = await sandbox.interpreter('.py', 'x.py', ['a'], env, { command: 'C:\\Python313\\python.exe', args: ['-I'] });
  assert.deepEqual(org, { command: 'C:\\Python313\\python.exe', args: ['-I', 'x.py', 'a'], readDir: 'C:\\Python313' });
  const node = await sandbox.interpreter('.js', 'x.js', [], env, null);
  assert.deepEqual(node.args.slice(0, 2), ['--preserve-symlinks-main', 'x.js']);
  assert.equal(node.readDir, path.dirname(process.execPath));
});

// A stand-in for wxc-exec: records the request it got and answers as told.
function fakeSpawn(answer) {
  const seen = {};
  const impl = (cmd, args, opts) => {
    seen.cmd = cmd; seen.args = args; seen.opts = opts;
    seen.request = JSON.parse(Buffer.from(opts.env.MXC_CONFIG_BASE64, 'base64').toString('utf8'));
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.pid = 0;
    setImmediate(() => {
      if (answer.stdout) child.stdout.write(answer.stdout);
      if (answer.stderr) child.stderr.write(answer.stderr);
      child.stdout.end(); child.stderr.end();
      setImmediate(() => child.emit('close', answer.code));
    });
    return child;
  };
  return { impl, seen };
}
const plan = (extra = {}) => {
  const copy = fs.mkdtempSync(path.join(temp, 'copy-'));
  return { ext: '.js', file: path.join(copy, 'scripts', 'a.js'), args: ['x'], copy, workspace: temp, env: ENV, timeoutMs: 5000, hosts: [], ...extra };
};

test('run: wxc-exec is started directly with --config-env, the request off the command line; the result keeps Release 2\'s shape', async () => {
  const { impl, seen } = fakeSpawn({ stdout: 'hello\n', stderr: 'warn\n', code: 3 });
  const p = plan();
  const r = await sandbox.run(p, { exec: fakeExec, spawnImpl: impl });
  assert.equal(seen.cmd, fakeExec);
  assert.deepEqual(seen.args, ['--config-env']);
  assert.ok(!JSON.stringify(seen.args).includes('readwritePaths'));
  assert.ok(!Object.keys(seen.opts.env).some((k) => /^path$/i.test(k) && seen.opts.env[k].includes('Git')), 'wxc-exec gets a clean PATH');
  assert.equal(seen.opts.shell, undefined);
  assert.equal(r.ok, true);
  assert.equal(r.exitCode, 3);
  assert.equal(r.timedOut, false);
  assert.match(r.output, /hello/);
  assert.match(r.output, /warn/);
  assert.equal(typeof r.ms, 'number');
  assert.equal(fs.readFileSync(path.join(p.copy, 'package.json'), 'utf8').trim(), '{"type":"commonjs"}', 'Node stops looking for package.json at the copy');
});

test('run: MXC\'s time limit shows as timed out, without its JSON line', async () => {
  const { impl } = fakeSpawn({ stdout: 'started\n', stderr: '{"error":{"code":"backend_error","message":"script timed out after 5000ms"}}\n', code: 4294967295 });
  const r = await sandbox.run(plan(), { exec: fakeExec, spawnImpl: impl });
  assert.equal(r.ok, true);
  assert.equal(r.timedOut, true);
  assert.equal(r.exitCode, null);
  assert.ok(!r.output.includes('backend_error'));
  assert.match(r.output, /stopped after 5 seconds/);
});

test('run: a request the sandbox refuses is a failure to start, in plain words', async () => {
  const { impl } = fakeSpawn({ stderr: '{"error":{"code":"policy_validation","message":"The supplied process.env is missing LOCALAPPDATA."}}\n', code: 1 });
  const r = await sandbox.run(plan(), { exec: fakeExec, spawnImpl: impl });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'sandbox-failed');
  assert.match(r.message, /^The sandbox couldn't start the program\./);
});

test('run: hosts are resolved into the request, and a host that can\'t be found is named in the output', async () => {
  const { impl, seen } = fakeSpawn({ stdout: 'ok', code: 0 });
  const lookup = async (h) => { if (h === 'gone.example') throw new Error('x'); return [{ address: '5.6.7.8', family: 4 }]; };
  const r = await sandbox.run(plan({ hosts: ['api.example', 'gone.example'] }), { exec: fakeExec, spawnImpl: impl, lookup });
  assert.deepEqual(seen.request.network.egress.allow[0].to, [{ cidr: '5.6.7.8/32' }]);
  assert.match(r.output, /couldn't look up gone\.example/);
});

test('run: Store Python is refused before anything starts', async () => {
  const apps = path.join(temp, 'Microsoft', 'WindowsApps');
  fs.mkdirSync(apps, { recursive: true });
  fs.writeFileSync(path.join(apps, 'python.exe'), '');
  let started = false;
  const r = await sandbox.run(plan({ ext: '.py', env: { ...ENV, PATH: apps }, python: null }), { exec: fakeExec, spawnImpl: () => { started = true; } });
  assert.equal(started, false);
  assert.equal(r.reason, 'python-store');
});
