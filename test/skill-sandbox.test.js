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

test('finds wxc-exec.exe from LUMEN_MXC_EXEC, else in Microsoft\'s npm package installed for the whole computer, never on PATH', async () => {
  const appData = path.join(temp, 'appdata');
  const npmExec = (prefix, arch) => path.join(prefix, 'node_modules', '@microsoft', 'mxc-sdk', 'bin', arch, 'wxc-exec.exe');
  for (const arch of ['x64', 'arm64']) { fs.mkdirSync(path.dirname(npmExec(path.join(appData, 'npm'), arch)), { recursive: true }); fs.writeFileSync(npmExec(path.join(appData, 'npm'), arch), 'MZ'); }
  const prefix = path.join(temp, 'prefix');
  fs.mkdirSync(path.dirname(npmExec(prefix, 'x64')), { recursive: true }); fs.writeFileSync(npmExec(prefix, 'x64'), 'MZ');
  // npm's default global folder (%APPDATA%\npm), the folder that matches this computer's chip.
  assert.equal(sandbox.execPath({ APPDATA: appData }, 'x64'), npmExec(path.join(appData, 'npm'), 'x64'));
  assert.equal(sandbox.execPath({ APPDATA: appData }, 'arm64'), npmExec(path.join(appData, 'npm'), 'arm64'));
  assert.equal(sandbox.execPath({ APPDATA: appData }, 'ia32'), null, 'MXC has no 32-bit build');
  // A global folder moved with NPM_CONFIG_PREFIX (npm reads it in any case) is used instead of the default.
  assert.equal(sandbox.execPath({ APPDATA: appData, NPM_CONFIG_PREFIX: prefix }, 'x64'), npmExec(prefix, 'x64'));
  assert.equal(sandbox.execPath({ APPDATA: appData, npm_config_prefix: prefix }, 'x64'), npmExec(prefix, 'x64'));
  assert.equal(sandbox.execPath({ APPDATA: appData, NPM_CONFIG_PREFIX: 'relative' }, 'x64'), null, 'a relative prefix is not used');
  // LUMEN_MXC_EXEC wins, and once set it is the only place looked at, so a wrong path shows as not installed.
  assert.equal(sandbox.execPath({ APPDATA: appData, LUMEN_MXC_EXEC: fakeExec }, 'x64'), fakeExec);
  assert.equal(sandbox.execPath({ APPDATA: appData, LUMEN_MXC_EXEC: path.join(temp, 'none.exe') }, 'x64'), null);
  assert.equal(sandbox.execPath({ APPDATA: appData, LUMEN_MXC_EXEC: 'off' }, 'x64'), null, '"off" turns the sandbox off even when it is installed');
  // Not on PATH, and nothing without APPDATA.
  assert.equal(sandbox.execPath({ PATH: temp }, 'x64'), null);
  assert.equal(sandbox.execPath({}, 'x64'), null);
  sandbox.clearCache();
  assert.deepEqual(await sandbox.status({ platform: 'win32', env: { APPDATA: appData }, arch: 'x64', release: WIN11, probe: async () => true }), { sandbox: true, exec: npmExec(path.join(appData, 'npm'), 'x64') });
  sandbox.clearCache();
});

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
  sandbox.clearCache();
  // A probe that failed (a slow first start) is tried again; once it passes it is kept.
  let answers = [false, true], tries = 0;
  const flaky = async () => { tries++; return answers.shift(); };
  const args = { platform: 'win32', env: { LUMEN_MXC_EXEC: fakeExec }, release: WIN11, probe: flaky };
  assert.equal((await sandbox.status(args)).sandbox, false);
  await new Promise((r) => setImmediate(r));
  assert.equal((await sandbox.status(args)).sandbox, true);
  assert.equal((await sandbox.status(args)).sandbox, true);
  assert.equal(tries, 2);
  assert.equal(sandbox.windowsBuild('10.0.26100'), 26100);
  assert.equal(sandbox.windowsBuild('garbage'), 0);
  sandbox.clearCache();
});

test('the request: only the project folder is writable, the network is denied, the clipboard and input injection are blocked', () => {
  const r = sandbox.buildRequest({ command: 'C:\\Program Files\\nodejs\\node.exe', args: ['--preserve-symlinks-main', 'C:\\t\\copy\\scripts\\a.js', 'a b'], readDirs: ['C:\\Program Files\\nodejs'], copy: 'C:\\t\\copy', workspace: 'C:\\proj', env: ENV, timeoutMs: 120000 });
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
  // python.org, also behind the py launcher: the real python.exe, and its folder readable.
  const info = async (cmd) => (/py\.exe$/i.test(cmd) || /Python313/.test(cmd) ? { exe: 'C:\\Python313\\python.exe', dirs: ['C:\\Python313'] } : null);
  const org = await sandbox.interpreter('.py', 'x.py', ['a'], env, { command: 'C:\\Windows\\py.exe', args: ['-3', '-I'] }, info);
  assert.deepEqual(org, { command: 'C:\\Python313\\python.exe', args: ['-I', 'x.py', 'a'], readDirs: ['C:\\Python313'] });
  // A virtual environment: its base install (the standard library) is readable too.
  const venv = await sandbox.interpreter('.py', 'x.py', [], env, { command: 'C:\\proj\\venv\\Scripts\\python.exe', args: ['-I'] },
    async () => ({ exe: 'C:\\proj\\venv\\Scripts\\python.exe', dirs: ['C:\\proj\\venv\\Scripts', 'C:\\Python313'] }));
  assert.deepEqual(venv.readDirs, ['C:\\proj\\venv\\Scripts', 'C:\\Python313']);
  // The launcher pointing at Store Python, or a venv built on it: refused the same way.
  const viaStore = await sandbox.interpreter('.py', 'x.py', [], { ...ENV, PATH: temp }, { command: 'C:\\Windows\\py.exe', args: [] },
    async () => ({ exe: 'C:\\v\\python.exe', dirs: ['C:\\v', 'C:\\Program Files\\WindowsApps\\PythonSoftwareFoundation.Python.3.12'] }));
  assert.equal(viaStore.refuse, 'python-store');
  // A Python that doesn't answer is missing.
  assert.equal((await sandbox.interpreter('.py', 'x.py', [], { ...ENV, PATH: temp }, { command: 'C:\\gone\\python.exe', args: [] }, async () => null)).refuse, 'python-missing');
  const node = await sandbox.interpreter('.js', 'x.js', [], env, null);
  assert.deepEqual(node.args.slice(0, 2), ['--preserve-symlinks-main', 'x.js']);
  assert.deepEqual(node.readDirs, [path.dirname(process.execPath)]);
});

// A stand-in for wxc-exec: records the request it got and answers as told. `--dry-run` answers `dry` (passes by
// default); the run answers `answer` after `answer.delay` ms, or never closes when `answer.hang`.
function fakeSpawn(answer, dry = { code: 0 }) {
  const seen = { calls: [] };
  const impl = (cmd, args, opts) => {
    const isDry = args.includes('--dry-run');
    seen.calls.push(args);
    if (!isDry) { seen.cmd = cmd; seen.args = args; seen.opts = opts; }
    seen.request = JSON.parse(Buffer.from(opts.env.MXC_CONFIG_BASE64, 'base64').toString('utf8'));
    const a = isDry ? dry : answer;
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.pid = 0;
    if (!isDry) seen.child = child;
    const finish = () => {
      if (a.stdout) child.stdout.write(a.stdout);
      if (a.stderr) child.stderr.write(a.stderr);
      child.stdout.end(); child.stderr.end();
      setImmediate(() => child.emit('close', a.code));
    };
    if (!a.hang) setTimeout(finish, a.delay || 0);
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
  assert.deepEqual(seen.calls, [['--config-env', '--dry-run'], ['--config-env']], 'MXC checks the request first, then runs it');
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
  assert.equal(fs.readFileSync(path.join(p.copy, 'package.json'), 'utf8').trim(), '{}', 'Node stops looking for package.json at the copy, without a module type');
});

test('run: MXC\'s time limit shows as timed out, without its JSON line', async () => {
  const { impl } = fakeSpawn({ stdout: 'started\n', stderr: '{"error":{"code":"backend_error","message":"script timed out after 1000ms"}}\n', code: 4294967295, delay: 1050 });
  const r = await sandbox.run(plan({ timeoutMs: 1000 }), { exec: fakeExec, spawnImpl: impl });
  assert.equal(r.ok, true);
  assert.equal(r.timedOut, true);
  assert.equal(r.exitCode, null);
  assert.ok(!r.output.includes('backend_error'));
  assert.match(r.output, /stopped after 1 seconds/);
});

test('run: a request the sandbox refuses (its dry run) is a failure to start, in plain words, and nothing runs', async () => {
  const { impl, seen } = fakeSpawn({ stdout: 'ran', code: 0 }, { stderr: '{"error":{"code":"malformed_request","message":"Unsupported contract version."}}\n', code: 1 });
  const r = await sandbox.run(plan(), { exec: fakeExec, spawnImpl: impl });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'sandbox-failed');
  assert.equal(r.detail, 'malformed_request');
  assert.match(r.message, /^The sandbox couldn't start the program\. Unsupported contract version\./);
  assert.deepEqual(seen.calls, [['--config-env', '--dry-run']], 'the program never started');
});

test('run: a program that prints MXC\'s error line itself is still a run, not "didn\'t start" or "timed out"', async () => {
  for (const line of ['{"error":{"code":"policy_validation","message":"x"}}', '{"error":{"code":"backend_error","message":"script timed out after 5000ms"}}']) {
    const { impl } = fakeSpawn({ stderr: line + '\n', code: 1 });
    const r = await sandbox.run(plan(), { exec: fakeExec, spawnImpl: impl });
    assert.equal(r.ok, true, line);
    assert.equal(r.timedOut, false, line);
    assert.equal(r.exitCode, 1);
    assert.ok(r.output.includes(line), 'its output is kept as it wrote it');
  }
});

test('run: a crash code (0xC0000005) is kept, not shown as null', async () => {
  const { impl } = fakeSpawn({ code: 3221225477 });
  const r = await sandbox.run(plan(), { exec: fakeExec, spawnImpl: impl });
  assert.equal(r.exitCode, 3221225477);
});

test('run: when wxc-exec hangs past the limit, Lumen ends it itself and says it timed out', async () => {
  const { impl, seen } = fakeSpawn({ hang: true });
  let stopped = 0;
  const stopImpl = (child) => { stopped++; child.stdout.end(); child.stderr.end(); setImmediate(() => child.emit('close', null)); };
  const r = await sandbox.run(plan({ timeoutMs: 50 }), { exec: fakeExec, spawnImpl: impl, stopImpl, graceMs: 50 });
  assert.equal(stopped, 1);
  assert.equal(r.ok, true);
  assert.equal(r.timedOut, true);
  assert.equal(r.exitCode, null);
  assert.ok(seen.child);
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
