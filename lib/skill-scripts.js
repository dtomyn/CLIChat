// Running a script from one of the person's own skills (plan 32, Release 2; design note § 3). Only Lumen's server calls
// this, after a person approved the run (or allowed it for the chat); the AI only ever asks (tools/lumen-mcp.js
// run_skill_script). Each run:
//   - refuses anything but scripts/<name>.ps1 / .js / .py, and .py when Python isn't installed;
//   - refuses when Lumen's data folder is inside one of the chat's folders (the AI could then change the skill);
//   - checks the skill is allowed and unchanged (lib/skill-trust.js), copies the folder into a fresh temp folder while
//     fingerprinting it, and runs the copy, so nothing can swap a file between the check and the run;
//   - starts the interpreter directly with an argument list (never a shell), in the chat's project folder, with a short
//     list of environment variables (hygiene, not containment: the script runs as the person);
//   - ends the whole process tree after the time limit, and keeps at most 200 KB of output.
// Release 3: when this computer has a Microsoft MXC sandbox (lib/skill-sandbox.js), the approved program runs inside it,
// after every check above: only the project folder is writable and the internet is blocked, except the hosts the
// skill's SKILL.md names (`network:`). Elsewhere it runs as above. Each result says which: sandbox 'mxc' or 'none'.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const trust = require('./skill-trust');
const userSkills = require('./user-skills');
const { stopTree } = require('./cli-bin');
const { windowsPowerShellEnv } = require('./windows-powershell');
const defaultSandbox = require('./skill-sandbox');

const TIME_LIMIT = 2 * 60 * 1000;
const OUTPUT_LIMIT = 200 * 1024;
const SCRIPT_RE = /^scripts\/[^/\\:*?"<>|]+\.(ps1|js|py)$/i;
// The variables a script gets from Lumen's own environment, besides LUMEN_SKILL_DIR / LUMEN_WORKSPACE.
const PASSED = ['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'HOME', 'TZ',
  'PSModuleAnalysisCachePath']; // where Windows PowerShell keeps its list of commands; without it the list may be rebuilt on every run
const PASSED_LOWER = new Map(PASSED.map((k) => [k.toLowerCase(), k]));

const MESSAGES = {
  type: 'Only PowerShell (.ps1), Node (.js) and Python (.py) programs in the skill\'s scripts folder can run.',
  missing: 'That program isn\'t in the skill\'s scripts folder.',
  'not-allowed': 'This skill isn\'t allowed to run programs. Allow it in the skill\'s Files first.',
  forged: 'Lumen couldn\'t confirm that you allowed this skill to run programs. Allow it again in the skill\'s Files.',
  changed: 'This skill changed after you allowed it to run programs. Look at it again and allow it in the skill\'s Files.',
  'data-inside-folder': 'Lumen\'s own data folder is inside one of this chat\'s folders, so the AI could change the skill. Use a project folder that doesn\'t contain Lumen\'s data folder.',
  'python-missing': 'Python isn\'t installed on this computer, so this program can\'t run.',
  'not-windows': 'Running programs from a skill is only available on Windows.',
  failed: 'The program couldn\'t be started.',
  ...defaultSandbox.MESSAGES,
};
const refuse = (reason, extra = {}) => ({ ok: false, reason, message: MESSAGES[reason] || MESSAGES.failed, ...extra });

const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const within = (child, parent) => { const c = key(child), p = key(parent); return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep); };
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** The variables of `env` a script may see (names matched without case, kept as `env` spells them). */
function reducedEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (PASSED_LOWER.has(k.toLowerCase()) && typeof v === 'string') out[k] = v;
  return out;
}

const pathDirs = (env) => String(env.PATH || env.Path || env.path || '').split(path.delimiter).filter(Boolean);
/** How to start Python here: { command, args } or null. The Microsoft Store stand-in (WindowsApps) doesn't count. */
function findPython(env = process.env) {
  const win = process.platform === 'win32';
  const names = win ? [['py.exe', ['-3', '-I']], ['python.exe', ['-I']]] : [['python3', ['-I']], ['python', ['-I']]];
  for (const [name, args] of names) {
    for (const dir of pathDirs(env)) {
      if (/[\\/]WindowsApps[\\/]?$/i.test(dir)) continue;
      const f = path.join(dir, name);
      try { if (fs.statSync(f).isFile()) return { command: f, args }; } catch {}
    }
  }
  return null;
}

/** The `network:` hosts named in a skill folder's SKILL.md (the copy that runs, so the fingerprint covers them). */
function networkHosts(folder) {
  try { return defaultSandbox.parseHosts(userSkills.splitSkillMd(fs.readFileSync(path.join(folder, 'SKILL.md'), 'utf8')).meta.network).hosts; }
  catch { return []; }
}

/** Whether Lumen's data folder (or its skills folder) is inside, or is, one of `folders`. */
function dataInside(folders) {
  const data = real(userSkills.dataDir());
  return (folders || []).filter(Boolean).some((f) => within(data, real(f)) || within(real(f), data));
}

function start(ext, file, args, cwd, env, python) {
  const opts = { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
  if (ext === '.ps1') {
    return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { ...opts, env: windowsPowerShellEnv(env) });
  }
  if (ext === '.js') return spawn(process.execPath, [file, ...args], opts);
  return spawn(python.command, [...python.args, file, ...args], opts);
}

/**
 * Run `script` (as "scripts/<name>.<ext>") of the user skill `skill` with `args` (strings) in `workspace`.
 * `folders`: all of the chat's folders (the project folder first). `expectHash`: the fingerprint on the card the person
 * approved, when there is one. `sandbox`: lib/skill-sandbox.js (null runs without it; tests pass a stand-in).
 * Returns { ok: true, exitCode, output, timedOut, ms, hash, sandbox: 'mxc' | 'none' } or { ok: false, reason, message }.
 */
async function run({ skill, script, args = [], workspace, folders = [], expectHash = null, timeoutMs = TIME_LIMIT, env = process.env, sandbox = defaultSandbox } = {}) {
  const rel = String(script || '');
  if (!SCRIPT_RE.test(rel) || rel.split('/').some((p) => p === '..' || p === '.')) return refuse('type');
  if (!userSkills.ANY_ID_RE.test(String(skill || ''))) return refuse('not-allowed');
  if (!trust.supported()) return refuse('not-windows');
  if (dataInside([workspace, ...folders])) return refuse('data-inside-folder');
  const checked = await trust.check(skill);
  if (checked.state === 'none') return refuse('not-allowed');
  if (checked.state === 'forged') return refuse('forged');
  if (checked.state !== 'ok' || (expectHash && expectHash !== checked.hash)) return refuse('changed', { hash: checked.hash });
  const ext = path.extname(rel).toLowerCase();
  const python = ext === '.py' ? findPython(env) : null;
  const box = sandbox ? await sandbox.status({ env }) : { sandbox: false };
  // Without the sandbox a missing Python is refused here; with it, lib/skill-sandbox.js also refuses Store Python.
  if (ext === '.py' && !python && !box.sandbox) return refuse('python-missing');

  const copy = path.join(os.tmpdir(), `lumen-skill-run-${crypto.randomUUID()}`);
  try {
    let copied;
    try { copied = await trust.copyTo(userSkills.folderFor(skill), copy); }
    catch { return refuse('changed', { hash: checked.hash }); }
    if (copied.hash !== checked.hash) return refuse('changed', { hash: copied.hash });
    if (!copied.files.some((f) => f.rel === rel)) return refuse('missing');
    const file = path.join(copy, ...rel.split('/'));
    const childEnv = { ...reducedEnv(env), LUMEN_SKILL_DIR: copy, LUMEN_WORKSPACE: path.resolve(workspace) };
    const cleanArgs = (Array.isArray(args) ? args : []).map(String);
    if (box.sandbox) {
      const r = await sandbox.run({ ext, file, args: cleanArgs, copy, workspace: path.resolve(workspace), env: childEnv, timeoutMs, python, hosts: networkHosts(copy) }, { exec: box.exec });
      return r.ok ? { ...r, hash: copied.hash, sandbox: 'mxc' } : { ...r, message: r.message || MESSAGES[r.reason] || MESSAGES.failed };
    }
    const started = Date.now();
    return await new Promise((resolve) => {
      let child;
      try { child = start(ext, file, cleanArgs, workspace, childEnv, python); }
      catch (e) { resolve(refuse('failed', { detail: e.message })); return; }
      const chunks = []; let size = 0, cut = false, timedOut = false;
      const take = (b) => {
        if (size >= OUTPUT_LIMIT) { cut = true; return; }
        const part = b.length > OUTPUT_LIMIT - size ? b.subarray(0, OUTPUT_LIMIT - size) : b;
        if (part.length < b.length) cut = true;
        chunks.push(part); size += part.length;
      };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const timer = setTimeout(() => { timedOut = true; stopTree(child); }, timeoutMs);
      child.on('error', (e) => { clearTimeout(timer); resolve(refuse('failed', { detail: e.message })); });
      child.on('close', async (code) => {
        clearTimeout(timer);
        if (timedOut) await stopTree(child); // anything it started that is still there
        let output = Buffer.concat(chunks).toString('utf8');
        if (cut) output += '\n…output cut at 200 KB';
        if (timedOut) output += `\n…stopped after ${Math.round(timeoutMs / 1000)} seconds`;
        resolve({ ok: true, exitCode: typeof code === 'number' ? code : null, output, timedOut, ms: Date.now() - started, hash: copied.hash, sandbox: 'none' });
      });
    });
  } finally {
    await fs.promises.rm(copy, { recursive: true, force: true }).catch(() => {});
  }
}

// ------------------------------------------------------------------ audit
const auditFile = () => path.join(userSkills.dataDir(), 'skill-script-audit.jsonl');
/**
 * One line in <data>/skill-script-audit.jsonl: { at, event (requested / asked / run / automatic / refused / stopped-
 * allowing / not-run), conversationId, replyId, skill, script, folderHash, args, reason, exitCode, ms, files, sandbox
 * ('mxc' or 'none', on run and automatic lines) }.
 */
function audit(entry) {
  const line = { at: Date.now(), ...entry };
  delete line.output;
  try { fs.mkdirSync(path.dirname(auditFile()), { recursive: true }); fs.appendFileSync(auditFile(), JSON.stringify(line) + '\n'); }
  catch (e) { console.error(`Lumen couldn't write to the skill program log: ${e.message}`); }
}
function auditLines() {
  try { return fs.readFileSync(auditFile(), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}
/** Whether a person has run this script of this skill by hand in this chat (D9: uploaded and team skills). */
const ranByHand = (conversationId, skill, script) => auditLines().some((l) => l.event === 'run' && l.conversationId === conversationId && l.skill === skill && l.script === script);

module.exports = { run, reducedEnv, findPython, dataInside, networkHosts, audit, auditLines, ranByHand, SCRIPT_RE, TIME_LIMIT, OUTPUT_LIMIT, MESSAGES };
