// "Before" copies for Undo (intent 85). In a chat that can edit files, every Lumen tool calls beforeWrite(file) just
// before it writes a file the person will see. The first time a reply writes a file, the file as it was is copied to
// <folder>/.lumen/snapshots/<reply id>/<same relative path> (the folder is the chat's folder that holds the file), and
// the write is noted in that snapshot folder's log (LOG_NAME): whether the file existed, and where its copy is. A file
// that wasn't there is noted as created by the reply. Lumen reads the logs when the reply ends and writes the reply's
// manifest (lib/server/changes.js), used by "See changes", Undo and Redo.
//
// The reply's snapshot folder in the project folder is LUMEN_SNAPSHOT_DIR, set by runTurn only when the chat can edit;
// without it nothing is copied. Copies never leave the chat's folders: each folder on the way is checked on disk, so a
// link or junction leading elsewhere is refused.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { otherFolders } = require('./confine');

const LOG_NAME = '.written.lumen.jsonl';
const MANIFEST_NAME = '.manifest.lumen.json';
const RESERVED = new Set([LOG_NAME, MANIFEST_NAME].map((n) => n.toLowerCase()));

const within = (dir, file) => { const r = path.relative(dir, file); return !!r && r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r); };
const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/**
 * Makes the folder `rel` (relative to `root`) one step at a time, checking each step on disk stays inside `root`.
 * Returns the folder's path. Throws when a step leads outside (a link or junction).
 */
function safeDir(root, rel) {
  const realRoot = fs.realpathSync(root);
  let made = root;
  for (const part of String(rel).split(path.sep).filter((p) => p && p !== '.')) {
    if (part === '..') throw new Error('Snapshot folder must stay inside the project folder.');
    made = path.join(made, part);
    fs.mkdirSync(made, { recursive: true });
    const actual = path.relative(realRoot, fs.realpathSync(made));
    if (!actual || actual.startsWith('..') || path.isAbsolute(actual)) throw new Error('Snapshot folder must stay inside the project folder.');
  }
  return made;
}

// The chat's folders as the tool server has them: the project folder first.
function roots() {
  const project = path.resolve(process.env.OFFICE_MCP_ROOT);
  return [project, ...otherFolders().filter((f) => key(f) !== key(project))];
}

/** The reply's snapshot folder in `root`: LUMEN_SNAPSHOT_DIR for the project folder, the same reply's folder elsewhere. */
function snapshotDirFor(root, project = path.resolve(process.env.OFFICE_MCP_ROOT || root)) {
  return key(root) === key(project) ? path.resolve(process.env.LUMEN_SNAPSHOT_DIR) : path.join(root, '.lumen', 'snapshots', path.basename(process.env.LUMEN_SNAPSHOT_DIR));
}

/** The log entries in a snapshot folder ([] when none, or unreadable lines skipped). */
function readLog(dir) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, LOG_NAME), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { const e = JSON.parse(line); if (e && typeof e.path === 'string') out.push(e); } catch {} }
  return out;
}

/**
 * Call just before a tool writes `target`. Copies the file as it is (once per reply) and notes the write; notes a file
 * that isn't there yet as created. Does nothing outside an editing chat, for a folder, or for Lumen's own `.lumen` files.
 */
function beforeWrite(target) {
  if (!process.env.LUMEN_SNAPSHOT_DIR || !process.env.OFFICE_MCP_ROOT || !target) return;
  const full = path.resolve(target);
  const all = roots();
  const root = all.find((r) => within(r, full)) || all[0];
  const rel = path.relative(root, full);
  const dir = snapshotDirFor(root, all[0]);
  const dirRel = path.relative(root, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !dirRel || dirRel.startsWith('..') || path.isAbsolute(dirRel)) {
    if (!fs.existsSync(full)) return; // a new file: its write is never refused here (the tool's own checks decide)
    throw new Error('Cannot snapshot a file outside the project folder.');
  }
  if (rel.split(path.sep)[0].toLowerCase() === '.lumen') return; // Lumen's own history and copies
  let st = null; try { st = fs.statSync(full); } catch {}
  if (st && !st.isFile()) return;
  if (!st) {
    // A new file: noted as created when that can be done. A write is never refused for it: with no note, Lumen decides
    // when the reply ends (from the list of files taken at the start), or the file has no earlier version.
    try {
      safeDir(root, dirRel);
      if (!readLog(dir).some((e) => key(e.path) === key(full))) fs.appendFileSync(path.join(dir, LOG_NAME), `${JSON.stringify({ path: full, existed: false })}\n`);
    } catch {}
    return;
  }
  // An existing file is only replaced once its copy is kept: when that fails, the write fails too.
  safeDir(root, dirRel);
  if (readLog(dir).some((e) => key(e.path) === key(full))) return; // the first write of this reply decides
  const entry = { path: full, existed: true };
  if (!RESERVED.has(rel.toLowerCase())) {
    const copy = path.join(dir, rel);
    safeDir(root, path.relative(root, path.dirname(copy)));
    // A copy already there was taken at the start of the reply (the engine may have changed the file since).
    if (!fs.existsSync(copy)) fs.copyFileSync(full, copy, fs.constants.COPYFILE_EXCL);
    entry.before = copy;
  }
  fs.appendFileSync(path.join(dir, LOG_NAME), `${JSON.stringify(entry)}\n`);
}

// Files larger than this are told apart by size and last-changed time instead of being read in full.
const HASH_LIMIT = 50 * 1024 * 1024;

/** Size and SHA-256 of a file (size and last-changed time over `limit`, 50 MB), or null when it isn't there. */
async function fingerprint(file, { limit = HASH_LIMIT } = {}) {
  let st; try { st = await fs.promises.stat(file); } catch { return null; }
  if (!st.isFile()) return null;
  if (st.size > limit) return { size: st.size, hash: `modified:${Math.round(st.mtimeMs)}` };
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => { fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', resolve).on('error', reject); });
  return { size: st.size, hash: hash.digest('hex') };
}

module.exports = { HASH_LIMIT, beforeWrite, fingerprint, readLog, safeDir, snapshotDirFor, LOG_NAME, MANIFEST_NAME, RESERVED };
