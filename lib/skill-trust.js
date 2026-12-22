// Which of the person's own skills may run programs (plan 32, Release 2; design note 32-user-skills-design-note.md § 2).
// What is approved is the whole skill folder: a script can load anything next to it. The fingerprint is the SHA-256 of
// the sorted lines "<path>\t<sha256 of the file>" for SKILL.md and every file lib/user-skills.js `filesOf` lists (links
// and dot files are left out, so .origin.json, which Lumen writes itself, never counts).
// Approval is kept in <data>/skill-trust.json as { folderHash, at, mac }, where mac is an HMAC-SHA256 of
// "v1|<skill>|<folderHash>|<at>" under a random key kept with lib/secrets.js (Windows DPAPI). An entry written by
// anything else, the AI included, doesn't verify. Without the key store (not Windows), nothing can be allowed.
// Trust never travels: lib/backup.js only takes the kinds it lists, and this file is not one of them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const userSkills = require('./user-skills');

const KEY_NAME = 'skill-trust-key';
const friendly = (msg, status = 400) => Object.assign(new Error(msg), { friendly: true, httpStatus: status });
const trustFile = () => path.join(userSkills.dataDir(), 'skill-trust.json');
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const short = (hash) => String(hash || '').slice(0, 12);

let secrets = require('./secrets');
let key = null; // Buffer once loaded; held in memory so a run costs no PowerShell call
let keyLoading = null;
let testKey; // undefined: use secrets; null: no key store; Buffer: this key

const supported = () => (testKey !== undefined ? !!testKey : secrets.supported());

async function theKey({ create = false } = {}) {
  if (testKey !== undefined) return testKey;
  if (!secrets.supported()) return null;
  if (key) return key;
  if (!keyLoading) {
    keyLoading = (async () => {
      const saved = await secrets.load(KEY_NAME).catch(() => null);
      if (saved && /^[0-9a-f]{64}$/i.test(saved)) return Buffer.from(saved, 'hex');
      return null;
    })().finally(() => { keyLoading = null; });
  }
  const loaded = await keyLoading;
  if (loaded) { key = loaded; return key; }
  if (!create) return null;
  const fresh = crypto.randomBytes(32);
  await secrets.save(KEY_NAME, fresh.toString('hex'));
  key = fresh;
  return key;
}

const macOf = (k, skill, folderHash, at) => crypto.createHmac('sha256', k).update(`v1|${skill}|${folderHash}|${at}`).digest('hex');

// ------------------------------------------------------------------ fingerprints
/** The files a fingerprint covers, as forward-slash paths: SKILL.md first, then the folder's files, sorted. */
function coveredFiles(folder) {
  const { files } = userSkills.filesOf(folder);
  return ['SKILL.md', ...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
const hashOf = (entries) => sha(entries.map((e) => `${e.rel}\t${e.sha}`).join('\n'));

/** { hash, files: [{ rel, sha, size }] } of a skill folder. */
async function fingerprint(folder) {
  const files = [];
  for (const rel of coveredFiles(folder)) {
    const data = await fs.promises.readFile(path.join(folder, ...rel.split('/')));
    files.push({ rel, sha: sha(data), size: data.length });
  }
  return { hash: hashOf(files), files };
}

/**
 * Copies a skill folder into `dest` (made fresh), fingerprinting the bytes it writes, so what runs is exactly what was
 * checked: nothing can change a file between the check and the run. Returns { hash, files }.
 */
async function copyTo(folder, dest) {
  await fs.promises.mkdir(dest, { recursive: true });
  const files = [];
  for (const rel of coveredFiles(folder)) {
    const data = await fs.promises.readFile(path.join(folder, ...rel.split('/')));
    const to = path.join(dest, ...rel.split('/'));
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    await fs.promises.writeFile(to, data, { flag: 'wx' });
    files.push({ rel, sha: sha(data), size: data.length });
  }
  return { hash: hashOf(files), files };
}

// ------------------------------------------------------------------ the trust file
function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(trustFile(), 'utf8'));
    return raw && typeof raw.entries === 'object' && raw.entries ? raw : { version: 1, entries: {} };
  } catch { return { version: 1, entries: {} }; }
}
function writeAll(all) { require('./store').writeText(trustFile(), JSON.stringify(all, null, 1)); }

function folderOf(skill) {
  if (!userSkills.ANY_ID_RE.test(String(skill || ''))) return null;
  const folder = userSkills.folderFor(skill);
  if (!folder) return null;
  try { if (!fs.lstatSync(folder).isDirectory() || !fs.existsSync(path.join(folder, 'SKILL.md'))) return null; } catch { return null; }
  return folder;
}

/** Allow a skill to run its programs, as its folder is now. Returns { hash }. */
async function allow(skill) {
  if (!userSkills.ANY_ID_RE.test(String(skill || ''))) throw friendly('Only skills of yours or your team\'s can be allowed to run programs.', 403);
  const folder = folderOf(skill);
  if (!folder) throw friendly('That skill could not be found.', 404);
  if (!supported()) throw friendly('Running programs from a skill is only available on Windows.', 409);
  const k = await theKey({ create: true });
  if (!k) throw friendly('Running programs from a skill is only available on Windows.', 409);
  const { hash } = await fingerprint(folder);
  const at = Date.now();
  const all = readAll();
  all.version = 1;
  all.entries[skill] = { folderHash: hash, at, mac: macOf(k, skill, hash, at) };
  writeAll(all);
  return { hash };
}

/** Stop allowing a skill to run programs. */
async function revoke(skill) {
  const all = readAll();
  if (!all.entries[skill]) return;
  delete all.entries[skill];
  writeAll(all);
}

/**
 * Whether a skill may run programs now: { state, hash } where state is
 * 'ok' (allowed, folder unchanged), 'changed' (allowed, but a file changed since), 'forged' (an entry that doesn't
 * verify) or 'none'. `hash` is the folder's fingerprint now (absent when there is no folder).
 */
async function check(skill) {
  const folder = folderOf(skill);
  if (!folder) return { state: 'none' };
  const { hash } = await fingerprint(folder);
  const entry = readAll().entries[skill];
  if (!entry || typeof entry !== 'object') return { state: 'none', hash };
  const k = await theKey();
  if (!k) return { state: 'none', hash };
  const mac = macOf(k, skill, String(entry.folderHash), entry.at);
  const ok = typeof entry.mac === 'string' && entry.mac.length === mac.length && crypto.timingSafeEqual(Buffer.from(entry.mac), Buffer.from(mac));
  if (!ok) return { state: 'forged', hash };
  return entry.folderHash === hash ? { state: 'ok', hash } : { state: 'changed', hash };
}

/**
 * The ids of `skills` (parsed skills) that have scripts and may run them now. A skill never allowed has no entry and is
 * skipped before its folder is fingerprinted (every chat turn asks, and the team's skills may be many).
 */
async function scriptSkills(skills) {
  const out = [];
  const entries = readAll().entries;
  for (const s of skills || []) {
    if (!userSkills.isFolderSkill(s) || !(s.scripts || []).length) continue;
    if (!Object.prototype.hasOwnProperty.call(entries, s.id)) continue;
    try { if ((await check(s.id)).state === 'ok') out.push(s.id); } catch {}
  }
  return out;
}

// For tests: a fixed key (or null for "no key store"), or a stand-in for lib/secrets.js.
function useKeyForTests(k) { testKey = k; key = null; }
function useSecretsForTests(s) { secrets = s; testKey = undefined; key = null; }

module.exports = { allow, revoke, check, fingerprint, copyTo, scriptSkills, short, supported, trustFile, useKeyForTests, useSecretsForTests };
