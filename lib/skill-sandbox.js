// Running an approved skill program inside a Microsoft eXecution Container (plan 32, Release 3; MXC, MIT,
// github.com/microsoft/mxc). The sandbox sits under the approvals, never instead of them: lib/skill-scripts.js makes every
// Release 2 check first (trust, fingerprint, the card, the audit) and only then asks this file to start the program.
//
// Lumen calls MXC's own `wxc-exec.exe` with a JSON request (contract 1.0.0), started with execFile-style spawn (never
// cmd.exe, never a shell), the request in the MXC_CONFIG_BASE64 variable (`--config-env`) so it stays off the command line.
// Lumen ships no MXC program: a person installs it and sets LUMEN_MXC_EXEC to its path (intent 101). MXC documents no
// install location of its own, so without the variable the sandbox counts as unavailable.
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

/** The wxc-exec.exe Lumen would use: LUMEN_MXC_EXEC when it names an existing file, else null. */
function execPath(env = process.env) {
  const p = String(env.LUMEN_MXC_EXEC || '').trim().replace(/^"(.*)"$/, '$1');
  if (!p || !path.isAbsolute(p)) return null;
  try { return fs.statSync(p).isFile() ? p : null; } catch { return null; }
}

// `wxc-exec --probe` answers with JSON; a `tier` means native ProcessContainer support is there.
function defaultProbe(exec) {
  return new Promise((resolve) => {
    execFile(exec, ['--probe'], { windowsHide: true, timeout: 10000, env: launcherEnv(process.env) }, (e, stdout) => {
      try { const j = JSON.parse(String(stdout || '')); resolve(!!j.tier); } catch { resolve(false); }
    });
  });
}
const probed = new Map(); // "<exec>|<mtime>" -> Promise<boolean>

/**
 * Whether approved programs run in the sandbox on this computer: { sandbox: true, exec } or { sandbox: false, reason }
 * (reason: not-windows, old-windows, not-installed, not-supported). The probe runs once per wxc-exec file.
 */
async function status({ env = process.env, platform = process.platform, release = os.release(), probe = defaultProbe } = {}) {
  if (platform !== 'win32') return { sandbox: false, reason: 'not-windows' };
  if (windowsBuild(release) < MIN_BUILD) return { sandbox: false, reason: 'old-windows' };
  const exec = execPath(env);
  if (!exec) return { sandbox: false, reason: 'not-installed' };
  let k = exec;
  try { k += `|${fs.statSync(exec).mtimeMs}`; } catch {}
  if (!probed.has(k)) probed.set(k, Promise.resolve().then(() => probe(exec)).catch(() => false));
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
/** The real python.exe behind the py.exe launcher (python.org installs it). */
function launcherTarget(py) {
  if (!pythonCache.has(py)) {
    pythonCache.set(py, new Promise((resolve) => {
      execFile(py, ['-3', '-I', '-c', 'import sys; print(sys.executable)'], { windowsHide: true, timeout: 15000 }, (e, out) => resolve(e ? null : String(out || '').trim() || null));
    }));
  }
  return pythonCache.get(py);
}
/** A Microsoft Store Python on PATH (WindowsApps), which the sandbox can't run. Its python.exe is an app execution
 * alias, which stat can't open, so lstat is used. */
function storePython(env) {
  const dirs = String(env.PATH || env.Path || env.path || '').split(path.delimiter).filter(Boolean);
  return dirs.some((d) => storeApp(d + path.sep) && ['python.exe', 'python3.exe'].some((n) => { try { fs.lstatSync(path.join(d, n)); return true; } catch { return false; } }));
}

/**
 * How to start the program in the sandbox: { command, args, readDir } or { refuse: reason }. `python`: Release 2's
 * findPython result (never WindowsApps), or null.
 */
async function interpreter(ext, file, args, env, python) {
  if (ext === '.js') return { command: process.execPath, args: ['--preserve-symlinks-main', file, ...args], readDir: path.dirname(process.execPath) };
  if (ext === '.ps1') {
    return { command: path.join(sys32(env), 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], readDir: null };
  }
  let exe = python?.command || null;
  if (exe && /^py(\.exe)?$/i.test(path.basename(exe))) exe = await launcherTarget(exe);
  if (!exe || storeApp(exe)) return { refuse: storePython(env) || storeApp(exe) ? 'python-store' : 'python-missing' };
  return { command: exe, args: ['-I', file, ...args], readDir: path.dirname(exe) };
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
 * The wxc-exec request for one run. `plan`: { command, args, readDir, copy, workspace, env, timeoutMs, allow (CIDRs) }.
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
    filesystem: { readonlyPaths: [plan.copy, plan.readDir].filter(Boolean).map((p) => path.resolve(p)), readwritePaths: [path.resolve(plan.workspace)] },
    network: { egress },
    ui: { disable: false, clipboard: 'none', injection: false },
    telemetry: { enabled: false }, // the optional events; the four "Required" ones are sent anyway
    process: {
      commandLine: commandLine([plan.command, ...plan.args]),
      cwd: path.resolve(plan.workspace),
      env: envList(env, cleanPath(plan.env, [plan.readDir])),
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
// wxc-exec reports its own failures as one JSON line on stderr: {"error":{"code":"…","message":"…"}}.
function mxcError(stderrTail) {
  const lines = String(stderrTail || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last || !last.startsWith('{"error"')) return null;
  try { const j = JSON.parse(last); return j?.error?.code ? { code: String(j.error.code), message: String(j.error.message || ''), line: last } : null; } catch { return null; }
}

/**
 * Run one approved program in the sandbox. `plan`: { ext, file, args, copy, workspace, env, timeoutMs, python, hosts }.
 * Returns what lib/skill-scripts.js returns for a plain run: { ok: true, exitCode, output, timedOut, ms } or
 * { ok: false, reason, message, detail }. `exec`: wxc-exec.exe; `spawnImpl` and `lookup` are for tests.
 */
async function run(plan, { exec, spawnImpl = spawn, lookup } = {}) {
  const how = await interpreter(plan.ext, plan.file, plan.args || [], plan.env, plan.python);
  if (how.refuse) return { ok: false, reason: how.refuse, message: MESSAGES[how.refuse] || null };
  // Node looks for a package.json above the script; one above the copy that the sandbox can't read would stop it.
  if (plan.ext === '.js') { try { fs.writeFileSync(path.join(plan.copy, 'package.json'), '{"type":"commonjs"}\n', { flag: 'wx' }); } catch {} }
  const { cidrs, missed } = await resolveHosts(plan.hosts || [], lookup);
  const request = buildRequest({ ...how, copy: plan.copy, workspace: plan.workspace, env: plan.env, timeoutMs: plan.timeoutMs, allow: cidrs });
  const started = Date.now();
  return new Promise((resolve) => {
    let child;
    try { child = spawnImpl(exec, ['--config-env'], { cwd: plan.workspace, env: launcherEnv(plan.env, request), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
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
    const guard = setTimeout(() => { guardFired = true; stopTree(child); }, plan.timeoutMs + GRACE_MS);
    child.on('error', (e) => { clearTimeout(guard); resolve({ ok: false, reason: 'sandbox-failed', message: MESSAGES['sandbox-failed'], detail: e.message }); });
    child.on('close', (code) => {
      clearTimeout(guard);
      let output = Buffer.concat(chunks).toString('utf8');
      const err = mxcError(errTail);
      const timedOut = guardFired || !!(err && /timed out/i.test(err.message));
      if (err) {
        const i = output.lastIndexOf(err.line);
        if (i >= 0) output = (output.slice(0, i) + output.slice(i + err.line.length)).replace(/\s+$/, '');
        // The sandbox itself refused or failed, before the program ran: nothing ran, so it isn't a result.
        if (!timedOut && err.code !== 'backend_error' && !output.trim()) {
          resolve({ ok: false, reason: 'sandbox-failed', message: `${MESSAGES['sandbox-failed']} ${err.message}`.trim(), detail: err.code });
          return;
        }
        if (!timedOut) output += `${output ? '\n' : ''}…the sandbox reported: ${err.message}`;
      }
      if (cut) output += '\n…output cut at 200 KB';
      if (missed.length) output += `\n…Lumen couldn't look up ${missed.join(', ')}, so the program couldn't reach ${missed.length === 1 ? 'it' : 'them'}.`;
      if (timedOut) output += `\n…stopped after ${Math.round(plan.timeoutMs / 1000)} seconds`;
      resolve({ ok: true, exitCode: typeof code === 'number' && code >= 0 && code < 0x80000000 ? code : null, output, timedOut, ms: Date.now() - started });
    });
  });
}

module.exports = { status, run, buildRequest, parseHosts, resolveHosts, interpreter, quoteArg, commandLine, cleanPath, windowsBuild, execPath, mxcError, clearCache, MESSAGES, CONTRACT, MIN_BUILD };
