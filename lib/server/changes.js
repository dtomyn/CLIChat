// Lumen server: what a reply changed in the chat's files, and taking it back (intent 85).
//
// For every reply in a chat that can edit files, Lumen keeps <project folder>/.lumen/snapshots/<reply id>/ with the
// files as they were before the reply ("before" copies) and a manifest (MANIFEST_NAME): for each file the reply
// changed or created, whether it existed before, where its "before" copy is, and the file as the reply left it (size and
// SHA-256). The copies come from two places:
//   - Lumen's own tools copy a file just before they write it, and log it (tools/snapshot.js).
//   - At the start of the turn Lumen copies the files the chat already points at (attached, pinned, saved by earlier
//     replies), so a file the engine's own file tools change has a copy too, and lists the names of the files in the
//     chat's folders, so a file the engine reports that wasn't there is known to be new (startTurn).
// When the reply ends, finishTurn writes the manifest. Undo moves the current file to .lumen/undone/<reply id>/ and puts
// the "before" copy in its place (a created file is only moved); Redo moves the reply's version back. Every path is
// checked against the chat's folders, as written and on disk, and the "before" copy must be in the reply's own snapshot
// folder: a manifest that points anywhere else is never followed. Nothing is ever deleted: what is replaced is moved
// under .lumen/undone/. cleanUp removes snapshots and undone files older than 30 days.

const fs = require('fs');
const path = require('path');
const store = require('../store');
const snapshot = require('../../tools/snapshot');
const { outsideRoot } = require('../../tools/confine');
const { foundFolders, inside, isDriveRoot, namedFolders, samePath, workspaceFile } = require('./workspace');

const COPY_LIMIT = 20 * 1024 * 1024; // start-of-turn copies: files over 20 MB are not copied
const NAME_LIMIT = 50000; // file names listed at the start of a turn, across the chat's folders
// Budgets for the start of a turn (tests set them lower): all copies together (bytes and time), the time the list of
// file names may take, and how long the engine waits for that list before it starts.
const options = { copyBytes: 100 * 1024 * 1024, copyMs: 2000, listMs: 10000, headStartMs: 1000 };
const KEEP_MS = 30 * 86400000;
const MID = /^[a-zA-Z0-9-]+$/;

const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const snapDir = (root, mid) => path.join(root, '.lumen', 'snapshots', mid);
const undoneDir = (root, mid) => path.join(root, '.lumen', 'undone', mid);
// The chat folder that holds `file`, as written and on disk; null when none does.
const holder = (folders, file) => folders.map((f) => path.resolve(f)).find((f) => !outsideRoot(f, file)) || null;
// A file in a hidden folder (.git, .lumen, …) or node_modules: the start-of-turn name list leaves those out.
const hidden = (root, file) => path.relative(root, file).split(path.sep).slice(0, -1).some((p) => p.startsWith('.') || p === 'node_modules');
const sameFp = (a, b) => (!a && !b) || (!!a && !!b && a.size === b.size && a.hash === b.hash);
const failure = (e) => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? 'it is open in another program, or Lumen may not change it' : e.message);
const UNREADABLE = Symbol('unreadable');
const CLEANED = 'Lumen no longer has the earlier versions from this reply (they are kept for 30 days), so its file changes can\'t be undone or redone.';
const refuse = (status, message) => Object.assign(new Error(message), { status });

// A promise that resolves with `value` after `ms` (and the function that cancels it).
const after = (ms, value) => { let timer; const p = new Promise((r) => { timer = setTimeout(r, Math.max(0, ms), value); }); return [p, () => clearTimeout(timer)]; };
const TIMED_OUT = Symbol('timed out');

/**
 * Start of a turn in a chat that can edit (runTurn). Copies `files` (absolute paths the chat points at, most important
 * first: attached, pinned, then the files of the most recent replies) into the reply's snapshot folders, each a file in
 * the chat's folders of at most 20 MB, until the copies reach options.copyBytes (100 MB) or options.copyMs (2 s);
 * the files left over have no earlier version. Then lists the names of the files in `folders`.
 * Never throws: a file that can't be copied is left without a copy.
 * @returns {Promise<object>} the turn's record, for finishTurn
 */
async function startTurn({ folders, mid, files = [] }) {
  const turn = { folders: folders.map((f) => path.resolve(f)), mid, copies: new Map(), late: new Set(), names: new Set(), complete: true, startedAt: Date.now(), skipped: 0 };
  turn.listUntil = turn.startedAt + options.listMs;
  if (!MID.test(String(mid))) { turn.complete = false; return turn; }
  const seen = new Set(), copyUntil = Date.now() + options.copyMs;
  let bytes = 0, out = false;
  for (const f of files) {
    if (typeof f !== 'string' || !path.isAbsolute(f) || seen.has(key(f))) continue;
    seen.add(key(f));
    if (out) { turn.skipped += 1; continue; }
    const root = holder(turn.folders, f);
    if (!root || !workspaceFile(f, root)) continue;
    try {
      const st = await fs.promises.stat(f);
      if (!st.isFile() || st.size > COPY_LIMIT) continue;
      if (bytes + st.size > options.copyBytes || Date.now() >= copyUntil) { out = true; turn.skipped += 1; continue; }
      const rel = path.relative(root, f);
      if (rel.split(path.sep)[0].toLowerCase() === '.lumen' || snapshot.RESERVED.has(rel.toLowerCase())) continue;
      const copy = path.join(snapDir(root, mid), rel);
      snapshot.safeDir(root, path.relative(root, path.dirname(copy)));
      // A copy that takes longer than the time left (a slow share) is not waited for: when it ends it is removed, and
      // the file has no earlier version (finishTurn never uses it).
      const copying = fs.promises.copyFile(f, copy, fs.constants.COPYFILE_EXCL);
      const [late, cancel] = after(copyUntil - Date.now(), TIMED_OUT);
      const done = await Promise.race([copying, late]); cancel();
      if (done === TIMED_OUT) {
        out = true; turn.late.add(key(copy));
        copying.then(() => fs.promises.rm(copy, { force: true }), () => {}).catch(() => {});
        continue;
      }
      bytes += st.size;
      turn.copies.set(key(f), copy);
    } catch (e) { if (e.code !== 'EEXIST') console.error(`Lumen couldn't keep an earlier version of "${path.basename(f)}": ${e.message}`); }
  }
  // The names of the files in the chat's folders now (hidden folders and links to folders are not looked into). The
  // engine waits at most options.headStartMs (1 s) for the list; a list still being made goes on beside it, and
  // finishTurn waits for it until options.listMs (10 s) after the turn started, then counts it as incomplete. A file the
  // engine makes meanwhile may then be listed too, and counts as having no earlier version: never the other way round,
  // so a file that was there is never taken for one the reply created.
  const walk = async (dir) => {
    let entries; try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (turn.names.size >= NAME_LIMIT || Date.now() > turn.listUntil) { turn.complete = false; return; }
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) { if (!e.name.startsWith('.') && e.name !== 'node_modules') await walk(p); }
      else turn.names.add(key(p));
    }
  };
  turn.listing = (async () => { for (const f of turn.folders) { if (!turn.complete) break; await walk(f); } })().catch(() => { turn.complete = false; });
  const [head, cancel] = after(options.headStartMs);
  await Promise.race([turn.listing, head]); cancel();
  return turn;
}

// Removes `file`, then each folder above it up to `stop` that is left empty.
function removeCopy(file, stop) {
  try { fs.rmSync(file, { force: true }); } catch { return; }
  for (let d = path.dirname(file); inside(d, stop) || samePath(d, stop); d = path.dirname(d)) {
    try { fs.rmdirSync(d); } catch { break; }
    if (samePath(d, stop)) break;
  }
}

/**
 * End of a turn (runTurn): the files Lumen's tools logged, then the files the reply reported (`files`, absolute), each
 * matched to a start-of-turn copy, or known to be new, or with no earlier version kept. Files the reply left as they
 * were are dropped. Writes the manifest when there is anything in it and removes the copies nothing needs.
 * @returns {Promise<{changed: string[], created: string[], noCopy: string[]}|null>} null when the reply changed nothing
 */
async function finishTurn(turn, { files = [] } = {}) {
  if (!turn || !MID.test(String(turn.mid))) return null;
  const { folders, mid } = turn;
  // The list, bounded in time even when a folder never answers: then it is incomplete.
  if (turn.listing) {
    const [late, cancel] = after(turn.listUntil - Date.now(), TIMED_OUT);
    if ((await Promise.race([turn.listing, late])) === TIMED_OUT) turn.complete = false;
    cancel();
  }
  const entries = new Map();
  for (const root of folders) {
    for (const e of snapshot.readLog(snapDir(root, mid))) {
      if (!path.isAbsolute(e.path) || entries.has(key(e.path)) || !samePath(holder(folders, e.path) || '', root)) continue;
      const before = e.existed && typeof e.before === 'string' && !turn.late?.has(key(e.before)) && inside(path.resolve(e.before), snapDir(root, mid)) && workspaceFile(e.before, root) ? path.resolve(e.before) : null;
      entries.set(key(e.path), { path: path.resolve(e.path), existed: !!e.existed, before });
    }
  }
  for (const f of files) {
    if (typeof f !== 'string' || !path.isAbsolute(f) || entries.has(key(f))) continue;
    const root = holder(folders, f); if (!root) continue;
    const copy = turn.copies.get(key(f));
    if (copy) entries.set(key(f), { path: path.resolve(f), existed: true, before: copy });
    else if (turn.complete && !hidden(root, f) && !turn.names.has(key(f))) entries.set(key(f), { path: path.resolve(f), existed: false, before: null });
    else {
      // No earlier version: a file not written since the turn started was only named by the reply, not changed. (Two
      // seconds' leeway: a file's time is kept less precisely than the clock's.)
      let st = null; try { st = await fs.promises.stat(f); } catch {}
      if (st && turn.startedAt && st.mtimeMs < turn.startedAt - 2000) continue;
      entries.set(key(f), { path: path.resolve(f), existed: true, before: null });
    }
  }
  const kept = [];
  for (const e of entries.values()) {
    const after = await snapshot.fingerprint(e.path).catch(() => null);
    if (!e.existed && !after) continue; // made and removed again by the reply
    if (e.existed && e.before && sameFp(after, await snapshot.fingerprint(e.before).catch(() => null))) continue; // unchanged
    kept.push({ ...e, after });
  }
  const used = new Set(kept.filter((e) => e.before).map((e) => key(e.before)));
  for (const copy of turn.copies.values()) {
    if (used.has(key(copy))) continue;
    const root = holder(folders, copy); if (root) removeCopy(copy, snapDir(root, mid));
  }
  if (!kept.length) return null;
  const dir = snapDir(folders[0], mid);
  try {
    snapshot.safeDir(folders[0], path.relative(folders[0], dir));
    store.writeText(path.join(dir, snapshot.MANIFEST_NAME), JSON.stringify({ version: 1, reply: mid, createdAt: Date.now(), files: kept }, null, 1));
  } catch (e) { console.error(`Lumen couldn't record the file changes of a reply: ${e.message}`); return null; }
  return {
    changed: kept.filter((e) => e.existed && e.before).map((e) => e.path),
    created: kept.filter((e) => !e.existed).map((e) => e.path),
    noCopy: kept.filter((e) => e.existed && !e.before).map((e) => e.path),
  };
}

/**
 * The reply's manifest, every entry checked: its file must be in one of the chat's folders (as written and on disk),
 * and its "before" copy a file in that folder's snapshot folder for this reply, else the entry has no copy. Entries
 * with a file outside the chat's folders are left out. Null when the reply has no manifest.
 */
function loadManifest(workspace, mid, folders) {
  if (!MID.test(String(mid)) || !folders.length) return null;
  const file = path.join(snapDir(path.resolve(workspace), mid), snapshot.MANIFEST_NAME);
  if (!workspaceFile(file, workspace)) return null;
  let data; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!data || !Array.isArray(data.files)) return null;
  const out = []; // `total`: entries in the record, also those left out here (a folder that can't be reached now)
  for (const e of data.files) {
    if (!e || typeof e.path !== 'string' || !path.isAbsolute(e.path)) continue;
    const p = path.resolve(e.path), root = holder(folders, p);
    if (!root || path.relative(root, p).split(path.sep)[0].toLowerCase() === '.lumen') continue;
    const before = e.existed && typeof e.before === 'string' && path.isAbsolute(e.before) && inside(path.resolve(e.before), snapDir(root, mid)) && workspaceFile(e.before, root) ? path.resolve(e.before) : null;
    const after = e.after && typeof e.after.hash === 'string' && Number.isFinite(e.after.size) ? { size: e.after.size, hash: e.after.hash } : null;
    out.push({ path: p, root, existed: !!e.existed, before, after, kind: !e.existed ? 'created' : before ? 'changed' : 'no-copy' });
  }
  return { createdAt: data.createdAt, files: out, total: data.files.length };
}

// Where Undo puts the current version of an entry.
const undonePath = (e, mid) => path.join(undoneDir(e.root, mid), path.relative(e.root, e.path));
const undoneOf = (msg) => (Array.isArray(msg?.undoneFiles) ? msg.undoneFiles.filter((p) => typeof p === 'string') : []);
const isUndone = (msg, p) => undoneOf(msg).some((u) => samePath(u, p));
// A file at `p` Lumen may replace: nothing there, or a file in the chat folder `root` (not a link leading out of it).
const replaceable = (p, root) => { try { fs.lstatSync(p); } catch (e) { return e.code === 'ENOENT'; } return workspaceFile(p, root); };

/** Each file of the reply with what can be done with it now. Null when the reply has no manifest (from before intent 85). */
async function status(workspace, msg, folders) {
  const m = loadManifest(workspace, msg.id, folders); if (!m) return null;
  const files = [];
  for (const e of m.files) {
    const undone = isUndone(msg, e.path);
    const now = await snapshot.fingerprint(e.path).catch(() => UNREADABLE);
    files.push({
      path: e.path, name: path.basename(e.path), kind: e.kind, undone,
      changedSince: !undone && now !== UNREADABLE && !sameFp(now, e.after),
      canUndo: !undone && e.kind !== 'no-copy',
      canRedo: undone && fs.existsSync(undonePath(e, msg.id)),
    });
  }
  return { files, undone: !!msg.undone };
}

// The entries a request names (all that apply when it names none). A name that isn't one of the reply's files is refused.
function pick(entries, files) {
  if (files == null) return entries;
  if (!Array.isArray(files) || files.some((f) => typeof f !== 'string')) throw refuse(400, 'Choose files this reply changed.');
  return files.map((f) => {
    const e = entries.find((x) => samePath(x.path, f));
    if (!e) throw refuse(400, `"${path.basename(f)}" isn't a file this reply changed in this chat's folders.`);
    return e;
  });
}

/**
 * Undo: puts the reply's files back as they were. A file changed since the reply is not touched unless `force`; when
 * any is, nothing is done and `conflicts` names them. Returns what was undone and what couldn't be (by name).
 */
async function undo(workspace, msg, folders, { files, force = false } = {}) {
  const m = loadManifest(workspace, msg.id, folders);
  if (!m) throw refuse(404, msg.changes ? CLEANED : "Lumen didn't keep a record of this reply's file changes, so they can't be undone.");
  const can = m.files.filter((e) => e.kind !== 'no-copy' && !isUndone(msg, e.path));
  const targets = pick(m.files, files).filter((e) => can.includes(e));
  const conflicts = [];
  // A file that can't be read just now (open in another program) is not taken as changed: moving it fails below, by name.
  for (const e of targets) { const now = await snapshot.fingerprint(e.path).catch(() => UNREADABLE); if (now !== UNREADABLE && !sameFp(now, e.after)) conflicts.push(e); }
  if (conflicts.length && !force) return { done: [], failed: [], conflicts: conflicts.map((e) => ({ path: e.path, name: path.basename(e.path) })) };
  const done = [], failed = [];
  for (const e of targets) {
    const dest = undonePath(e, msg.id);
    try {
      if (!replaceable(e.path, e.root) || outsideRoot(e.root, e.path)) throw new Error('it is no longer a file in this chat\'s folders');
      snapshot.safeDir(e.root, path.relative(e.root, path.dirname(dest)));
      if (fs.existsSync(dest)) fs.renameSync(dest, `${dest}.${Date.now()}.old`); // left from before: kept, never replaced
      const there = fs.existsSync(e.path);
      if (there) fs.renameSync(e.path, dest);
      if (e.kind === 'changed') {
        try {
          snapshot.safeDir(e.root, path.relative(e.root, path.dirname(e.path)));
          fs.copyFileSync(e.before, e.path);
        } catch (err) { if (there) { try { fs.renameSync(dest, e.path); } catch {} } throw err; }
      }
      done.push(e.path);
    } catch (err) { failed.push({ path: e.path, name: path.basename(e.path), reason: failure(err) }); }
  }
  return { done, failed, conflicts: [] };
}

/**
 * Redo: moves the reply's versions back from .lumen/undone/<reply id>/. A file changed since the undo is not touched
 * unless `force`; then its current version is kept under .lumen/undone/<reply id>-replaced-<time>/.
 */
async function redo(workspace, msg, folders, { files, force = false } = {}) {
  const m = loadManifest(workspace, msg.id, folders);
  if (!m) throw refuse(404, msg.changes ? CLEANED : "Lumen didn't keep a record of this reply's file changes.");
  const chosen = pick(m.files, files).filter((e) => isUndone(msg, e.path));
  const targets = chosen.filter((e) => e.kind !== 'no-copy');
  // An undone file whose "before" copy is gone (cleaned up) can't be checked or put back: said by name, never skipped.
  const gone = chosen.filter((e) => e.kind === 'no-copy').map((e) => ({ path: e.path, name: path.basename(e.path), reason: 'the version from the reply was cleaned up', gone: true }));
  const conflicts = [];
  for (const e of targets) {
    const now = await snapshot.fingerprint(e.path).catch(() => UNREADABLE);
    const expected = e.kind === 'changed' ? await snapshot.fingerprint(e.before).catch(() => null) : null;
    if (now !== UNREADABLE && !sameFp(now, expected)) conflicts.push(e);
  }
  if (conflicts.length && !force) return { done: [], failed: gone, conflicts: conflicts.map((e) => ({ path: e.path, name: path.basename(e.path) })) };
  const done = [], failed = [...gone], stamp = Date.now();
  for (const e of targets) {
    const src = undonePath(e, msg.id);
    try {
      if (!workspaceFile(src, e.root)) { failed.push({ path: e.path, name: path.basename(e.path), reason: 'the version from the reply was cleaned up', gone: true }); continue; }
      if (!replaceable(e.path, e.root) || outsideRoot(e.root, e.path)) throw new Error('it is no longer a file in this chat\'s folders');
      if (conflicts.includes(e) && fs.existsSync(e.path)) {
        const aside = path.join(e.root, '.lumen', 'undone', `${msg.id}-replaced-${stamp}`, path.relative(e.root, e.path));
        snapshot.safeDir(e.root, path.relative(e.root, path.dirname(aside)));
        fs.renameSync(e.path, aside);
      }
      snapshot.safeDir(e.root, path.relative(e.root, path.dirname(e.path)));
      fs.renameSync(src, e.path);
      done.push(e.path);
    } catch (err) { failed.push({ path: e.path, name: path.basename(e.path), reason: failure(err) }); }
  }
  return { done, failed, conflicts: [] };
}

// How a file is named to the AI: relative to the project folder, in full elsewhere.
const named = (workspace, p) => { const r = path.relative(workspace, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p; };

/**
 * After Undo or Redo: records on the reply which files are undone (`undoneFiles`, and `undone: true` when every file
 * that can be undone is), and leaves a note for the AI's next turn. Saved without moving the chat in the list.
 */
function record(convId, mid, folders, { undone = [], redone = [] }) {
  const conv = store.conversations.get(convId); if (!conv) return null;
  const msg = conv.messages.find((x) => x.id === mid); if (!msg) return null;
  let list = undoneOf(msg).filter((p) => !redone.some((r) => samePath(r, p)));
  for (const p of undone) if (!list.some((u) => samePath(u, p))) list.push(p);
  if (list.length) msg.undoneFiles = list; else delete msg.undoneFiles;
  const m = loadManifest(conv.workspace, mid, folders);
  const undoable = (m?.files || []).filter((e) => e.kind !== 'no-copy');
  // Fully undone only when every entry of the record was looked at (none left out because its folder can't be reached).
  const whole = !!m && m.files.length === m.total;
  if (whole && undoable.length && undoable.every((e) => list.some((u) => samePath(u, e.path)))) msg.undone = true; else delete msg.undone;
  const names = (ps) => ps.map((p) => `"${named(conv.workspace, p)}"`).join(', ');
  const text = list.length
    ? `The user undid the file changes from an earlier reply: ${names(list)}. Those files are back to how they were before that reply (files it created were removed).`
    : `The user put back the file changes from an earlier reply: ${names(redone.length ? redone : undoable.map((e) => e.path))}.`;
  conv.adoNotes = [...(conv.adoNotes || []).filter((n) => n.id !== `files-${mid}`), { id: `files-${mid}`, text }];
  store.conversations.save(conv, { touch: false });
  return msg;
}

/**
 * Removes snapshot and undone folders older than 30 days in `folders` (at start, server.js). A folder's age is its
 * manifest's date, else when the folder was made. Links are never followed. Returns how many were removed.
 */
function cleanUp(folders, { now = Date.now(), keepMs = KEEP_MS } = {}) {
  let removed = 0;
  for (const folder of folders) {
    let realFolder; try { realFolder = fs.realpathSync(folder); } catch { continue; }
    for (const sub of ['snapshots', 'undone']) {
      const base = path.join(folder, '.lumen', sub);
      try {
        if (fs.lstatSync(path.join(folder, '.lumen')).isSymbolicLink() || fs.lstatSync(base).isSymbolicLink()) continue;
        if (!inside(fs.realpathSync(base), realFolder)) continue;
      } catch { continue; }
      for (const e of fs.readdirSync(base, { withFileTypes: true })) {
        if (!e.isDirectory() || e.isSymbolicLink()) continue;
        const dir = path.join(base, e.name);
        let at = null;
        if (sub === 'snapshots') { try { at = Number(JSON.parse(fs.readFileSync(path.join(dir, snapshot.MANIFEST_NAME), 'utf8')).createdAt) || null; } catch {} }
        if (!at) { try { at = fs.statSync(dir).mtimeMs; } catch { continue; } }
        if (now - at <= keepMs) continue;
        try { fs.rmSync(dir, { recursive: true, force: true }); removed += 1; } catch (err) { console.error(`Lumen couldn't remove old file copies in "${dir}": ${err.message}`); }
      }
    }
  }
  return removed;
}

/** cleanUp in every folder a saved chat (or one in the trash) uses, each looked at first, so a share that doesn't answer is skipped. */
async function cleanUpAll() {
  const settings = store.settings.get(), all = [];
  const add = (f) => { if (typeof f === 'string' && path.isAbsolute(f) && !isDriveRoot(f) && !all.some((g) => samePath(g, f))) all.push(f); };
  add(settings.workspace);
  const chats = [...store.conversations.ids().map((id) => () => store.conversations.get(id)), ...store.conversations.trashedIds().map((id) => () => store.conversations.getTrashed(id))];
  for (const read of chats) {
    let c = null; try { c = read(); } catch {}
    if (!c) continue;
    add(c.workspace); for (const f of namedFolders(c, settings)) add(f);
  }
  const found = await foundFolders(all);
  return cleanUp(all.filter(found));
}

// Undo and Redo in one chat run one at a time (two clicks, or two tabs, never interleave their file moves).
const chains = new Map();
function serial(convId, fn) {
  const next = (chains.get(convId) || Promise.resolve()).then(fn);
  const tail = next.catch(() => {});
  chains.set(convId, tail);
  tail.then(() => { if (chains.get(convId) === tail) chains.delete(convId); });
  return next;
}

module.exports = { options, serial, cleanUpAll, startTurn, finishTurn, loadManifest, status, undo, redo, record, cleanUp, COPY_LIMIT, KEEP_MS };
