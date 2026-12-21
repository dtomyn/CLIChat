// Lumen starts Windows PowerShell (powershell.exe) for a few jobs: keeping the Azure DevOps access key with DPAPI,
// recalculating Excel workbooks, converting Microsoft Project plans and opening the Work IQ sign-in window. When Lumen
// itself was started from PowerShell 7 (a pwsh terminal, or GitHub's Windows test machines), its environment holds
// PowerShell 7's module path, and Windows PowerShell then tries PowerShell 7's own copies of its built-in modules, which
// it can't load: ConvertTo-SecureString and other built-in commands fail. Windows PowerShell must get its own path.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { windowsPowerShellEnv } = require('../lib/windows-powershell');

test('windowsPowerShellEnv leaves out the module path however it is spelled, and keeps everything else', () => {
  const env = { PSModulePath: 'C:\\pwsh7\\Modules', psmodulepath: 'x', PSMODULEPATH: 'y', Path: 'C:\\Windows', LUMEN_DATA: 'D:\\data' };
  assert.deepEqual(windowsPowerShellEnv(env), { Path: 'C:\\Windows', LUMEN_DATA: 'D:\\data' });
  assert.equal(env.PSModulePath, 'C:\\pwsh7\\Modules'); // the environment it was given is left as it was
  assert.equal(windowsPowerShellEnv().PSModulePath, undefined); // Lumen's own environment by default
  assert.equal(windowsPowerShellEnv().Path ?? windowsPowerShellEnv().PATH, process.env.PATH);
});

test('the access key is still kept when Lumen was started from PowerShell 7', { skip: process.platform !== 'win32' }, async () => {
  // PowerShell 7's module path puts its own Microsoft.PowerShell.Security first. This stand-in has the same name and is
  // marked for PowerShell 7 only, so Windows PowerShell fails to load it just as it fails to load the real one.
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-pwsh7-modules-'));
  const security = path.join(modules, 'Microsoft.PowerShell.Security');
  fs.mkdirSync(security);
  fs.writeFileSync(path.join(security, 'Microsoft.PowerShell.Security.psd1'),
    "@{ ModuleVersion = '7.0.0.0'; GUID = 'a94c8c7e-9810-47c0-b8af-65089c13a35a'; PowerShellVersion = '7.0'; CompatiblePSEditions = @('Core'); CmdletsToExport = @('ConvertTo-SecureString', 'ConvertFrom-SecureString') }");
  const prev = { data: process.env.LUMEN_DATA, modules: process.env.PSModulePath };
  process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-secrets-'));
  process.env.PSModulePath = `${modules};${prev.modules || ''}`;
  const secrets = require('../lib/secrets');
  try {
    await secrets.save('t', 'pat-from-pwsh7');
    assert.equal(await secrets.load('t'), 'pat-from-pwsh7');
  } finally {
    fs.rmSync(process.env.LUMEN_DATA, { recursive: true, force: true });
    fs.rmSync(modules, { recursive: true, force: true });
    for (const [k, v] of [['LUMEN_DATA', prev.data], ['PSModulePath', prev.modules]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('every place Lumen starts Windows PowerShell gives it its own module path', () => {
  const root = path.join(__dirname, '..');
  const files = ['lib', 'lib/server', 'tools', 'tools/ado', 'tools/briefing', 'providers'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));
  let launches = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const started = (src.match(/\b(?:execFile|execFileSync|spawn|spawnSync)\(\s*'powershell\.exe'/g) || []).length;
    const cleaned = (src.match(/\benv: windowsPowerShellEnv\([^)]*\)/g) || []).length;
    assert.equal(cleaned, started, `${f}: ${started} launch(es) of powershell.exe, ${cleaned} with env: windowsPowerShellEnv(…)`);
    launches += started;
  }
  assert.ok(launches >= 4, `expected the known launches (secrets, Excel, Project, Work IQ), found ${launches}`);
});
