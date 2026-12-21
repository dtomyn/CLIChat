// Running an approved skill program inside a Microsoft eXecution Container (plan 32, Release 3; MXC, MIT,
// github.com/microsoft/mxc). The sandbox sits under the approvals, never instead of them: lib/skill-scripts.js makes every
// Release 2 check first (trust, fingerprint, the card, the audit) and only then asks this file to start the program.
//
// Lumen calls MXC's own `wxc-exec.exe` with a JSON request (contract 1.0.0), started with execFile-style spawn (never
// cmd.exe, never a shell), the request in the MXC_CONFIG_BASE64 variable (`--config-env`) so it stays off the command line.
// Lumen ships no MXC program. MXC has no installer of its own, so Lumen finds wxc-exec.exe in Microsoft's npm package
// installed for the whole computer, or where LUMEN_MXC_EXEC says (intent 101, execPath below).
//
// What the program gets in the sandbox:
//   - read-only: the skill's temp copy and the interpreter's own folder (System32 is readable already);
//   - read and write: the chat's project folder only (TEMP is the container's own private folder);
//   - no internet, except the hosts the skill's SKILL.md names (`network:`), looked up when the program starts: MXC's
//     egress rules take addresses (CIDR), not names, so Lumen resolves each name and allows those addresses on ports 80
//     and 443. With an allow rule in place, name lookups work for any name; connections go only to allowed addresses;
//   - no clipboard and no keyboard or mouse injection (the UI itself stays on: without it Node and PowerShell exit
//     0xC0000142);
//   - Release 2's short environment, with a clean PATH that puts System32 first;
//   - MXC's own time limit, which also ends the programs it started.
// On Windows, MXC sends four "Required" diagnostic events to Microsoft that the caller can't turn off (intent 101).
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');
const { spawn, execFile } = require('child_process');
const { stopTree } = require('./cli-bin');
const { windowsPowerShellEnv } = require('./windows-powershell');

const CONTRACT = '1.0.0';
const MIN_BUILD = 26100; // Windows 11 24H2
const OUTPUT_LIMIT = 200 * 1024;
const GRACE_MS = 20 * 1000; // after MXC's own limit, Lumen ends wxc-exec itself
const MAX_HOSTS = 10;
const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/i;

const MESSAGES = {
  'python-store': 'Install Python from python.org to run this skill\'s program safely. The Microsoft Store version of Python can\'t run in the sandbox.',
  'sandbox-failed': 'The sandbox couldn\'t start the program.',
};

// ------------------------------------------------------------------ is it here?
/** The Windows build number in `release` ("10.0.26300" -> 26300), or 0. */
function windowsBuild(release = os.release()) {
  const m = /^\d+\.\d+\.(\d+)/.exec(String(release || ''));
  return m ? Number(m[1]) : 0;
}

/** An environment variable by name in any case (npm reads NPM_CONFIG_PREFIX that way; tests pass plain objects). */
function envValue(env, name) {
  const key = Object.keys(env || {}).find((k) => k.toUpperCase() === name);
  return key ? String(env[key] || '').trim().replace(/^"(.*)"$/, '$1') : '';
}
function isFile(p) {
  if (!p || !path.isAbsolute(p)) return null;
  try { return fs.statSync(p).isFile() ? p : null; } catch { return null; }
}
const ARCH = { x64: 'x64', arm64: 'arm64' }; // MXC's bin/<arch> folders

/**
 * The wxc-exec.exe Lumen would use, or null. LUMEN_MXC_EXEC when it is set (then the only place looked at). Otherwise
 * Microsoft's npm package installed for the whole computer (`npm install -g @microsoft/mxc-sdk`): npm's global folder is
 * NPM_CONFIG_PREFIX, else %APPDATA%\npm, and the file is node_modules\@microsoft\mxc-sdk\bin\<arch>\wxc-exec.exe. Never
 * PATH or a project folder: Lumen runs this file and believes what it says about the sandbox.
 */
function execPath(env = process.env, arch = process.arch) {
  const set = envValue(env, 'LUMEN_MXC_EXEC');
  if (set) return isFile(set);
  if (!ARCH[arch]) return null;
  const appData = envValue(env, 'APPDATA');
  const prefix = envValue(env, 'NPM_CONFIG_PREFIX') || (appData && path.isAbsolute(appData) ? path.join(appData, 'npm') : '');
  if (!prefix || !path.isAbsolute(prefix)) return null;
  return isFile(path.join(prefix, 'node_modules', '@microsoft', 'mxc-sdk', 'bin', ARCH[arch], 'wxc-exec.exe'));
}

// `wxc-exec --probe` answers with JSON; a `tier` means native ProcessContainer support is there.
function defaultProbe(exec) {
  return new Promise((resolve) => {
    execFile(exec, ['--probe'], { windowsHide: true, timeout: 10000, env: launcherEnv(process.env) }, (e, stdout) => {
      try { const j = JSON.parse(String(stdout || '')); resolve(!!j.tier); } catch { resolve(false); }
    });
  });
}
const probed = new Map(); // "<exec>|<mtime>" -> Promise<boolean>; only a probe that passed stays (a slow first one is retried)

/**
 * Whether approved programs run in the sandbox on this computer: { sandbox: true, exec } or { sandbox: false, reason }
 * (reason: not-windows, old-windows, not-installed, not-supported). A probe that passed is kept per wxc-exec file; one
 * that failed is tried again next time.
 */
async function status({ env = process.env, platform = process.platform, release = os.release(), arch = process.arch, probe = defaultProbe } = {}) {
  if (platform !== 'win32') return { sandbox: false, reason: 'not-windows' };
  if (windowsBuild(release) < MIN_BUILD) return { sandbox: false, reason: 'old-windows' };
  const exec = execPath(env, arch);
  if (!exec) return { sandbox: false, reason: 'not-installed' };
  let k = exec;
  try { k += `|${fs.statSync(exec).mtimeMs}`; } catch {}
  if (!probed.has(k)) {
    const p = Promise.resolve().then(() => probe(exec)).then((ok) => !!ok, () => false);
    probed.set(k, p);
    p.then((ok) => { if (!ok && probed.get(k) === p) probed.delete(k); });
  }
  return (await probed.get(k)) ? { sandbox: true, exec } : { sandbox: false, reason: 'not-supported' };
}
function clearCache() { probed.clear(); pythonCache.clear(); }

// ------------------------------------------------------------------ the skill's hosts
/** The `network:` hosts of a SKILL.md front matter value: { hosts, dropped }. Names only (or IPv4), no wildcards. */
function parseHosts(value) {
  const hosts = [], dropped = [];
  for (const raw of String(value || '').split(',')) {
    const h = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
    if (!h) continue;
    if (!HOST_RE.test(h) || hosts.length >= MAX_HOSTS) { dropped.push(raw.trim()); continue; }
    if (!hosts.includes(h)) hosts.push(h);
  }
  return { hosts, dropped };
}

/** The addresses of `hosts` now, as CIDRs: { cidrs, missed } (a host that can't be looked up is in `missed`). */
async function resolveHosts(hosts, lookup = (h) => dns.promises.lookup(h, { all: true, verbatim: true })) {
  const cidrs = [], missed = [];
  for (const h of hosts || []) {
    let found = [];
    try { found = await lookup(h); } catch {}
    if (!found.length) { missed.push(h); continue; }
    for (const a of found) { const c = `${a.address}/${a.family === 6 ? 128 : 32}`; if (!cidrs.includes(c)) cidrs.push(c); }
  }
  return { cidrs, missed };
}

// ------------------------------------------------------------------ the interpreter
const sys32 = (env) => path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
const storeApp = (p) => /[\\/]WindowsApps[\\/]/i.test(String(p || ''));
const pythonCache = new Map();
/**
 * What a Python needs in the sandbox: { exe, dirs } — the real python.exe (behind the py.exe launcher too) and the folders
 * it reads: its own and its base install's (a virtual environment's standard library is in the base). Asked of the
 * interpreter itself (outside the sandbox, with -I, only Lumen's own one-line program). Only answers are kept: a slow
 * first start, or Python installed while Lumen runs, is tried again next time.
 */
function pythonInfo(command, args = []) {
  const key = command;
  if (!pythonCache.has(key)) {
    const p = new Promise((resolve) => {
      execFile(command, [...args.filter((a) => a !== '-I'), '-I', '-c', 'import sys; print(sys.executable); print(sys.base_prefix)'], { windowsHide: true, timeout: 15000 }, (e, out) => {
        const [exe, base] = String(out || '').split(/\r?\n/).map((l) => l.trim());
        resolve(e || !exe ? null : { exe, dirs: [...new Set([path.dirname(exe), base].filter(Boolean))] });
      });
    });
    pythonCache.set(key, p);
    p.then((r) => { if (!r && pythonCache.get(key) === p) pythonCache.delete(key); });
  }
  return pythonCache.get(key);
}
/** A Microsoft Store Python on PATH (WindowsApps), which the sandbox can't run. Its python.exe is an app execution
 * alias, which stat can't open, so lstat is used. */
function storePython(env) {
  const dirs = String(env.PATH || env.Path || env.path || '').split(path.delimiter).filter(Boolean);
  return dirs.some((d) => storeApp(d + path.sep) && ['python.exe', 'python3.exe'].some((n) => { try { fs.lstatSync(path.join(d, n)); return true; } catch { return false; } }));
}

/**
 * How to start the program in the sandbox: { command, args, readDirs } or { refuse: reason }. `python`: Release 2's
 * findPython result (never WindowsApps), or null. `info`: how to ask a Python where it lives (tests pass a stand-in).
 */
async function interpreter(ext, file, args, env, python, info = pythonInfo) {
  if (ext === '.js') return { command: process.execPath, args: ['--preserve-symlinks-main', file, ...args], readDirs: [path.dirname(process.execPath)] };
  if (ext === '.ps1') {
    return { command: path.join(sys32(env), 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], readDirs: [] };
  }
  const found = python?.command && !storeApp(python.command) ? await info(python.command, python.args || []) : null;
  if (!found || storeApp(found.exe) || found.dirs.some(storeApp)) {
    const store = storePython(env) || storeApp(python?.command) || (found && (storeApp(found.exe) || found.dirs.some(storeApp)));
    return { refuse: store ? 'python-store' : 'python-missing' };
  }
  return { command: found.exe, args: ['-I', file, ...args], readDirs: found.dirs };
}

// ------------------------------------------------------------------ the request
/** One argument for a Windows command line, quoted as CommandLineToArgvW reads it back. */
function quoteArg(a) {
  const s = String(a);
  if (s === '') return '""';
  if (!/[\s"]/.test(s)) return s;
  let out = '"', bs = 0;
  for (const ch of s) {
    if (ch === '\\') { bs++; continue; }
    if (ch === '"') { out += '\\'.repeat(bs * 2 + 1) + '"'; bs = 0; continue; }
    out += '\\'.repeat(bs) + ch; bs = 0;
  }
  return out + '\\'.repeat(bs * 2) + '"';
}
const commandLine = (argv) => argv.map(quoteArg).join(' ');

/** PATH for the program and wxc-exec: System32 first (a Git `whoami` earlier on PATH breaks MXC), then `extra`. */
function cleanPath(env, extra = []) {
  const s = sys32(env), root = path.dirname(s);
  return [s, root, path.join(s, 'Wbem'), path.join(s, 'WindowsPowerShell', 'v1.0'), ...extra.filter(Boolean)]
    .filter((d, i, all) => all.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i).join(path.delimiter);
}
/** `env` with PATH replaced (however it is spelled), as KEY=VALUE strings; MXC needs LOCALAPPDATA to be there. */
function envList(env, pathValue) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() !== 'path' && typeof v === 'string' && !k.includes('=')) out[k] = v;
  out.PATH = pathValue;
  if (!Object.keys(out).some((k) => k.toLowerCase() === 'localappdata')) out.LOCALAPPDATA = path.join(os.homedir(), 'AppData', 'Local');
  return Object.entries(out).map(([k, v]) => `${k}=${v}`);
}

/**
 * The wxc-exec request for one run. `plan`: { command, args, readDirs, copy, workspace, env, timeoutMs, allow (CIDRs) }.
 * Only the project folder is writable; the network is denied except `allow`; clipboard and input injection are off.
 */
function buildRequest(plan) {
  const ps = /powershell\.exe$/i.test(plan.command);
  const env = ps ? windowsPowerShellEnv(plan.env) : plan.env;
  const egress = { default: 'deny' };
  if ((plan.allow || []).length) egress.allow = [{ to: plan.allow.map((cidr) => ({ cidr })), ports: [{ port: 443, protocol: 'tcp' }, { port: 80, protocol: 'tcp' }] }];
  return {
    version: CONTRACT,
    containment: 'processcontainer',
    filesystem: { readonlyPaths: [plan.copy, ...(plan.readDirs || [])].filter(Boolean).map((p) => path.resolve(p)), readwritePaths: [path.resolve(plan.workspace)] },
    network: { egress },
    ui: { disable: false, clipboard: 'none', injection: false },
    telemetry: { enabled: false }, // the optional events; the four "Required" ones are sent anyway
    process: {
      commandLine: commandLine([plan.command, ...plan.args]),
      cwd: path.resolve(plan.workspace),
      env: envList(env, cleanPath(plan.env, plan.readDirs || [])),
      timeout: plan.timeoutMs,
    },
  };
}
/** wxc-exec's own environment: the short list, a clean PATH, and the request. */
function launcherEnv(env, request) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (/^(SystemRoot|windir|SystemDrive|USERPROFILE|USERNAME|LOCALAPPDATA|APPDATA|ProgramData|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|TEMP|TMP|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|OS|ComSpec)$/i.test(k)) out[k] = v;
  out.PATH = cleanPath(env);
  if (request) out.MXC_CONFIG_BASE64 = Buffer.from(JSON.stringify(request), 'utf8').toString('base64');
  return out;
}

// ------------------------------------------------------------------ running
// wxc-exec reports its own failures as one JSON line on stderr: {"error":{"code":"…","message":"…"}}. While the program
// runs, its own stderr shares that pipe, so such a line after the start proves nothing: only the dry run, before the
// program exists, decides "the sandbox couldn't start it".
function mxcError(stderrTail) {
  const lines = String(stderrTail || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last || !last.startsWith('{"error"')) return null;
  try { const j = JSON.parse(last); return j?.error?.code ? { code: String(j.error.code), message: String(j.error.message || ''), line: last } : null; } catch { return null; }
}

/**
 * Run one approved program in the sandbox. `plan`: { ext, file, args, copy, workspace, env, timeoutMs, python, hosts }.
 * Returns what lib/skill-scripts.js returns for a plain run: { ok: true, exitCode, output, timedOut, ms } or
 * { ok: false, reason, message, detail }. `exec`: wxc-exec.exe; `spawnImpl`, `lookup`, `info`, `stopImpl` and `graceMs`
 * are for tests.
 */
/** wxc-exec `--dry-run`: MXC parses and checks the request without starting anything. Resolves null or { code, message }. */
function dryRun(spawnImpl, exec, env, cwd) {
  return new Promise((resolve) => {
    let child, err = '';
    try { child = spawnImpl(exec, ['--config-env', '--dry-run'], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ code: 'spawn', message: e.message }); return; }
    const timer = setTimeout(() => { stopTree(child); }, 15000);
    child.stdout.on('data', () => {});
    child.stderr.on('data', (b) => { err = (err + b.toString('utf8')).slice(-8192); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 'spawn', message: e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) { resolve(null); return; }
      const e = mxcError(err);
      resolve({ code: e?.code || `exit-${code}`, message: e?.message || '' });
    });
  });
}

async function run(plan, { exec, spawnImpl = spawn, lookup, info, stopImpl = stopTree, graceMs = GRACE_MS } = {}) {
  const how = await interpreter(plan.ext, plan.file, plan.args || [], plan.env, plan.python, info);
  if (how.refuse) return { ok: false, reason: how.refuse, message: MESSAGES[how.refuse] || null };
  // Node looks for a package.json above the script; one above the copy that the sandbox can't read would stop it. An
  // empty one ends the search without choosing a module type, so Node still tells CommonJS from `import` by itself.
  if (plan.ext === '.js') { try { fs.writeFileSync(path.join(plan.copy, 'package.json'), '{}\n', { flag: 'wx' }); } catch {} }
  const { cidrs, missed } = await resolveHosts(plan.hosts || [], lookup);
  const request = buildRequest({ ...how, copy: plan.copy, workspace: plan.workspace, env: plan.env, timeoutMs: plan.timeoutMs, allow: cidrs });
  const launchEnv = launcherEnv(plan.env, request);
  // Refused before anything starts (a missing variable, another contract version…): nothing ran.
  const refused = await dryRun(spawnImpl, exec, launchEnv, plan.workspace);
  if (refused) return { ok: false, reason: 'sandbox-failed', message: `${MESSAGES['sandbox-failed']} ${refused.message}`.trim(), detail: refused.code };
  const started = Date.now();
  return new Promise((resolve) => {
    let child;
    try { child = spawnImpl(exec, ['--config-env'], { cwd: plan.workspace, env: launchEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ ok: false, reason: 'sandbox-failed', message: MESSAGES['sandbox-failed'], detail: e.message }); return; }
    const chunks = []; let size = 0, cut = false, guardFired = false, errTail = '';
    const take = (b) => {
      if (size >= OUTPUT_LIMIT) { cut = true; return; }
      const part = b.length > OUTPUT_LIMIT - size ? b.subarray(0, OUTPUT_LIMIT - size) : b;
      if (part.length < b.length) cut = true;
      chunks.push(part); size += part.length;
    };
    child.stdout.on('data', take);
    child.stderr.on('data', (b) => { take(b); errTail = (errTail + b.toString('utf8')).slice(-8192); });
    const guard = setTimeout(() => { guardFired = true; stopImpl(child); }, plan.timeoutMs + graceMs);
    child.on('error', (e) => { clearTimeout(guard); resolve({ ok: false, reason: 'sandbox-failed', message: MESSAGES['sandbox-failed'], detail: e.message }); });
    child.on('close', (code) => {
      clearTimeout(guard);
      let output = Buffer.concat(chunks).toString('utf8');
      const ms = Date.now() - started;
      // Once it started, this is a run whatever the output says. MXC's "timed out" line counts only when the time
      // limit has really passed (the program could print the line itself).
      const err = mxcError(errTail);
      const timedOut = guardFired || !!(err && /timed out/i.test(err.message) && ms >= plan.timeoutMs);
      if (timedOut && err) {
        const i = output.lastIndexOf(err.line);
        if (i >= 0) output = (output.slice(0, i) + output.slice(i + err.line.length)).replace(/\s+$/, '');
      }
      if (cut) output += '\n…output cut at 200 KB';
      if (missed.length) output += `\n…Lumen couldn't look up ${missed.join(', ')}, so the program couldn't reach ${missed.length === 1 ? 'it' : 'them'}.`;
      if (timedOut) output += `\n…stopped after ${Math.round(plan.timeoutMs / 1000)} seconds`;
      resolve({ ok: true, exitCode: timedOut || typeof code !== 'number' ? null : code, output, timedOut, ms });
    });
  });
}

module.exports = { status, run, buildRequest, parseHosts, resolveHosts, interpreter, pythonInfo, quoteArg, commandLine, cleanPath, windowsBuild, execPath, mxcError, clearCache, MESSAGES, CONTRACT, MIN_BUILD };
