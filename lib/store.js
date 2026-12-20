// Tiny JSON-file storage. Everything lives in one data folder so it is easy to back up or reset.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { migratePipelines } = require('./pipeline-migrate');
const builtinAgents = require('./builtin-agents');

// Under the Node test runner a test must point LUMEN_DATA at a throw-away folder before anything loads this file;
// otherwise the tests would read and overwrite the real data folder (settings, chats, workflows).
const UNDER_TEST = !!process.env.NODE_TEST_CONTEXT || process.execArgv.some((a) => a === '--test' || a.startsWith('--test-'));
if (UNDER_TEST && !process.env.LUMEN_DATA) throw new Error('lib/store.js was loaded by a test without LUMEN_DATA set: set it to a temporary folder before requiring the server or the store.');
const DATA = process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
const CONV_DIR = path.join(DATA, 'conversations');
const RUN_DIR = path.join(DATA, 'runs');
fs.mkdirSync(CONV_DIR, { recursive: true });
fs.mkdirSync(RUN_DIR, { recursive: true });

const DEFAULTS = path.join(__dirname, '..', 'defaults');

const id = () => crypto.randomUUID();

// For showing things, any file that can't be read gives `fallback`. `strict` is for a read that a write builds on: only a
// missing file gives `fallback`, and a file that is there but can't be read or parsed (locked, cut short, hand-edited)
// throws, so the write can't replace everything in it with just the new item (or settings with the defaults).
function readJson(file, fallback, { strict = false } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (!strict || e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text); } catch (e) { if (!strict) return fallback; throw unreadable(file, e); }
}
const unreadable = (file, cause) => Object.assign(new Error(`Lumen couldn't read ${path.basename(file)} in its data folder, so it left the file unchanged. Fix or remove that file, then try again.`), { cause, code: 'EUNREADABLE' });
// A saved file as Lumen starts, before it seeds or migrates it: { state: 'missing' }, { state: 'ok', value }, or
// 'corrupt' (not valid JSON, or not `valid`: a copy is kept as <file>.unreadable-<time>, then it is seeded again), or
// 'busy' (any other read error, such as a lock: the file is left alone and not migrated this time).
function startupRead(file, valid = () => true) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { state: 'missing' };
    console.error(`Lumen couldn't read ${file} just now (${e.code}), so it left it unchanged.`);
    return { state: 'busy' };
  }
  let value;
  try { value = JSON.parse(text); } catch { value = undefined; }
  if (value !== undefined && valid(value)) return { state: 'ok', value };
  const aside = `${file}.unreadable-${Date.now()}`;
  fs.copyFileSync(file, aside);
  console.error(`${file} could not be read. Lumen kept a copy as ${path.basename(aside)} and started it again from the defaults.`);
  return { state: 'corrupt' };
}
let tmpSeq = 0;
const writeJson = (file, value) => writeText(file, JSON.stringify(value, null, 2));
// Writes a whole file atomically (a temp file renamed over it), for JSON and the other text files in the data folder.
function writeText(file, text) {
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  fs.writeFileSync(tmp, text);
  // On Windows the rename fails with EPERM/EBUSY/EACCES while another handle (a concurrent read, antivirus, the
  // search indexer) has the target open. Those locks usually clear in milliseconds, so retry briefly; if the file
  // stays busy, write it in place instead (allowed while others are reading it), so a save never fails just
  // because something was looking at the file.
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      if (attempt >= 8) {
        try { fs.writeFileSync(file, text); } finally { fs.rmSync(tmp, { force: true }); }
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + attempt * 5);
    }
  }
}

// Collections seeded from defaults/ on first run (assistants, recipes = guided tasks, prompts = quick prompts, onboarding-paths =
// reading paths per role). A collection with no defaults file (schedules, onboarding progress) starts empty.
// migrate(items, defaults) -> { items, changed } updates saved built-ins in place when a newer version
// adds to them (used for lifecycle pipeline stages, see lib/pipeline-migrate.js).
function collection(name, { migrate } = {}) {
  const file = path.join(DATA, `${name}.json`);
  const removedFile = path.join(DATA, `${name}.removed.json`);
  const defaults = readJson(path.join(DEFAULTS, `${name}.json`), []);
  const migrated = (items) => { const r = migrate ? migrate(items, defaults) : null; return r && r.changed ? r.items : null; };
  // Strict reads for writes (see readJson); a file that isn't a list can't be added to either.
  const list = () => { const items = readJson(file, [], { strict: true }); if (!Array.isArray(items)) throw unreadable(file); return items; };
  const saved = startupRead(file, Array.isArray);
  if (saved.state === 'missing' || saved.state === 'corrupt') writeJson(file, migrated(defaults) || defaults);
  else if (saved.state === 'ok') { // pick up built-ins added in newer versions (unless the user deleted them)
    const items = saved.value;
    const removed = new Set(readJson(removedFile, []));
    const have = new Set(items.map((x) => x.id));
    const missing = defaults.filter((d) => !have.has(d.id) && !removed.has(d.id));
    const next = [...items, ...missing];
    const updated = migrated(next);
    if (missing.length || updated) writeJson(file, updated || next);
  }
  return {
    all: () => readJson(file, []),
    get: (itemId) => readJson(file, []).find((x) => x.id === itemId),
    upsert(item) {
      const items = list();
      if (!item.id) item.id = id();
      const i = items.findIndex((x) => x.id === item.id);
      if (i >= 0) items[i] = { ...items[i], ...item, updatedAt: Date.now() };
      else items.push({ ...item, createdAt: Date.now(), updatedAt: Date.now() });
      writeJson(file, items);
      return items.find((x) => x.id === item.id);
    },
    remove(itemId) {
      writeJson(file, list().filter((x) => x.id !== itemId));
      if (defaults.some((d) => d.id === itemId)) writeJson(removedFile, [...new Set([...readJson(removedFile, [], { strict: true }), itemId])]);
    },
    // Writes items exactly as given (no `updatedAt` stamp), replacing the saved one with the same id or adding it:
    // for putting a built-in back to how it ships (lib/builtin-updates.js).
    put(items) {
      const saved = list();
      for (const item of items) { const i = saved.findIndex((x) => x.id === item.id); if (i >= 0) saved[i] = item; else saved.push(item); }
      writeJson(file, saved);
    },
    shipped: () => defaults,
    // For a restore that replaces what is here (lib/backup.js): the list becomes exactly `items`, as given.
    replace(items) { writeJson(file, items); },
    setRemoved(ids) { writeJson(removedFile, ids); },
    // Built-ins go back to how they ship and deleted ones return. Items the user created are kept unless `removeMine`.
    reset({ removeMine = false } = {}) {
      const builtins = migrated(defaults) || defaults;
      const ids = new Set(defaults.map((d) => d.id));
      writeJson(file, removeMine ? builtins : [...builtins, ...list().filter((x) => x && !ids.has(x.id))]);
      writeJson(removedFile, []);
    },
  };
}

// One JSON file per item in data/<dir>/<id>.json (agents). Same API as collection(). Seeded from
// the built-in `defaults` (agents/ in the repo); an older single-file data/<legacyName>.json is split into the folder once
// and kept as <legacyName>.json.bak. Items come back in default order, then custom ones by creation time.
function folderCollection(dir, legacyName, defaults) {
  const folder = path.join(DATA, dir);
  const legacyFile = path.join(DATA, `${legacyName}.json`);
  const removedFile = path.join(DATA, `${legacyName}.removed.json`);
  const rank = new Map(defaults.map((d, i) => [d.id, i]));
  const fileOf = (itemId) => path.join(folder, `${safeId(itemId)}.json`);
  const load = () => {
    let names = [];
    try { names = fs.readdirSync(folder).filter((f) => f.endsWith('.json')); } catch { /* folder missing */ }
    return names.map((f) => readJson(path.join(folder, f), null)).filter((x) => x && x.id)
      .sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9) || (a.createdAt || 0) - (b.createdAt || 0));
  };
  if (!fs.existsSync(folder)) {
    // The older single file is split once. A locked one is left for the next start; a broken one is kept aside.
    const legacy = startupRead(legacyFile, Array.isArray);
    if (legacy.state !== 'busy') {
      fs.mkdirSync(folder, { recursive: true });
      for (const item of legacy.state === 'ok' ? legacy.value : defaults) if (item && item.id) writeJson(fileOf(item.id), item);
      if (legacy.state === 'ok') fs.renameSync(legacyFile, `${legacyFile}.bak`);
    }
  }
  if (fs.existsSync(folder)) { // pick up built-ins added in newer versions (unless the user deleted them)
    const have = new Set(load().map((x) => x.id));
    const removed = new Set(readJson(removedFile, []));
    // A built-in missing from the list because its file couldn't be read just now is left alone (it may be the user's
    // edited copy); a broken one is kept aside before the built-in is written again.
    for (const d of defaults) {
      if (have.has(d.id) || removed.has(d.id)) continue;
      if (['missing', 'corrupt'].includes(startupRead(fileOf(d.id), (x) => !!x && !!x.id).state)) writeJson(fileOf(d.id), d);
    }
  }
  return {
    all: load,
    get: (itemId) => readJson(fileOf(itemId), undefined),
    upsert(item) {
      if (!item.id) item.id = id();
      const prev = readJson(fileOf(item.id), null, { strict: true });
      const next = prev ? { ...prev, ...item, updatedAt: Date.now() } : { ...item, createdAt: Date.now(), updatedAt: Date.now() };
      writeJson(fileOf(item.id), next);
      return next;
    },
    remove(itemId) {
      fs.rmSync(fileOf(itemId), { force: true });
      if (defaults.some((d) => d.id === itemId)) writeJson(removedFile, [...new Set([...readJson(removedFile, [], { strict: true }), itemId])]);
    },
    // Removes an item and remembers it as removed even when it no longer ships, so it is never seeded back (a retired
    // built-in, lib/retired-agents.js).
    forget(itemId) {
      fs.rmSync(fileOf(itemId), { force: true });
      writeJson(removedFile, [...new Set([...readJson(removedFile, [], { strict: true }), itemId])]);
    },
    put(items) { for (const item of items) writeJson(fileOf(item.id), item); }, // as given, no `updatedAt` stamp
    shipped: () => defaults,
    setRemoved(ids) { writeJson(removedFile, ids); },
    // Built-ins go back to how they ship and deleted ones return. Items the user created are kept unless `removeMine`.
    reset({ removeMine = false } = {}) {
      if (removeMine) for (const x of load()) fs.rmSync(fileOf(x.id), { force: true });
      for (const d of defaults) writeJson(fileOf(d.id), d);
      writeJson(removedFile, []);
    },
  };
}

// Built-in reading paths are not edited (plan 31 D4), so a saved built-in that differs from how it ships now is replaced by
// the shipped one; paths the person added (no `builtin`) are left alone.
function refreshBuiltins(items, defaults) {
  const shipped = new Map(defaults.map((d) => [d.id, d]));
  let changed = false;
  const next = items.map((x) => {
    const d = x && x.builtin && shipped.get(x.id);
    if (!d || JSON.stringify(x) === JSON.stringify(d)) return x;
    changed = true;
    return d;
  });
  return { items: next, changed };
}

const settingsFile = path.join(DATA, 'settings.json');
const SETTINGS_DEFAULTS = { providerId: 'claude-cli', model: 'default', access: 'read', workspace: '', userName: '', theme: 'system' };
const settings = {
  get: () => ({ ...SETTINGS_DEFAULTS, ...readJson(settingsFile, {}) }),
  // Read strictly: a settings file that can't be read is left for the person to fix, not replaced by the defaults.
  set(patch) {
    const saved = readJson(settingsFile, {}, { strict: true });
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw unreadable(settingsFile);
    const next = { ...SETTINGS_DEFAULTS, ...saved, ...patch };
    writeJson(settingsFile, next);
    return next;
  },
  // For a restore that replaces what is here (lib/backup.js): the saved settings become exactly `value`.
  replace(value) { writeJson(settingsFile, value); },
};

// data/builtins.json (intent 81): per kind, the fingerprint of the shipped version each saved built-in came from,
// { agents: { <id>: <hash> }, recipes: {…}, prompts: {…} }. Absent on installs from before it existed.
const builtinsFile = path.join(DATA, 'builtins.json');
const builtins = {
  get() { const v = readJson(builtinsFile, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; },
  set(value) { writeJson(builtinsFile, value); },
};

const TRASH_DIR = path.join(DATA, 'trash', 'conversations');
const TRASH_KEEP_MS = 30 * 86400000;
const trashedAt = (c) => (Number.isFinite(c.deletedAt) ? c.deletedAt : Date.now()); // never the file's age: an unstamped file is not old
// Moves a file with a rename; on Windows a lock held for a moment by something else (antivirus, the search indexer)
// fails it with EPERM/EBUSY/EACCES, so retry briefly before giving up.
function moveFile(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || attempt >= 20) throw e;
      const until = Date.now() + 25 * (attempt + 1); while (Date.now() < until) { /* wait */ }
    }
  }
}
// Removes a file, with the same brief retry as moveFile.
function removeFile(file) {
  for (let attempt = 0; ; attempt++) {
    try { fs.rmSync(file, { force: true }); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || attempt >= 20) throw e;
      const until = Date.now() + 25 * (attempt + 1); while (Date.now() < until) { /* wait */ }
    }
  }
}
const safeId = (s) => String(s).replace(/[^a-zA-Z0-9-]/g, '');
const conversations = {
  list() {
    return fs.readdirSync(CONV_DIR).filter((f) => f.endsWith('.json')).map((f) => {
      const c = readJson(path.join(CONV_DIR, f), null);
      if (!c) return null;
      const last = c.messages[c.messages.length - 1];
      // attention: an unread chat whose last reply failed or waits for an approval (the page's notification says so; intent 83).
      const attention = !!c.unread && last?.role === 'assistant' && !!(last.error || (Array.isArray(last.approvals) && last.approvals.length));
      return { id: c.id, title: c.title, assistantId: c.assistantId, pinned: !!c.pinned, scheduled: c.scheduled || null, unread: !!c.unread, ...(attention ? { attention: true } : {}), updatedAt: c.updatedAt, preview: last ? String(last.content).slice(0, 120) : '' };
    }).filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get: (cid) => readJson(path.join(CONV_DIR, `${safeId(cid)}.json`), null),
  // `touch: false` keeps `updatedAt` (and so the chat's place in the sidebar and its agent's "last used"): for metadata
  // Lumen adds by itself, not a change the person made.
  save(c, { touch = true } = {}) { if (touch || !c.updatedAt) c.updatedAt = Date.now(); writeJson(path.join(CONV_DIR, `${safeId(c.id)}.json`), c); return c; },
  create(fields) { return conversations.save({ id: id(), title: 'New chat', messages: [], sessions: {}, createdAt: Date.now(), ...fields }); },
  remove(cid) { fs.rmSync(path.join(CONV_DIR, `${safeId(cid)}.json`), { force: true }); },
  // Whether a chat's file is there, for telling a deleted chat from one that couldn't be read just now (get() is null for both).
  exists: (cid) => fs.existsSync(path.join(CONV_DIR, `${safeId(cid)}.json`)),
  // The file names (ids) of every saved chat, including ones that can't be read just now (trashedIds: those in the trash).
  ids: () => fs.readdirSync(CONV_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)),
  // A chat in the trash as saved (null when it isn't there or can't be read).
  getTrashed: (cid) => readJson(path.join(TRASH_DIR, `${safeId(cid)}.json`), null),
  trashedIds() { try { return fs.readdirSync(TRASH_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; } },
  // Puts a deleted chat into the trash as given (a restore from a backup, lib/backup.js).
  putTrashed(c) { fs.mkdirSync(TRASH_DIR, { recursive: true }); writeJson(path.join(TRASH_DIR, `${safeId(c.id)}.json`), c); },
  // Trash (intent 78): a deleted chat's file is moved to data/trash/conversations with `deletedAt` stamped, so every
  // list that reads the chats folder stops seeing it. Restore moves it back and leaves `updatedAt` alone.
  trash(cid) {
    const from = path.join(CONV_DIR, `${safeId(cid)}.json`);
    const c = readJson(from, null, { strict: true });
    if (!c) return false;
    fs.mkdirSync(TRASH_DIR, { recursive: true });
    const to = path.join(TRASH_DIR, `${safeId(cid)}.json`);
    // An older copy with the same id is kept aside (not listed, removed with the trash), never overwritten.
    if (fs.existsSync(to)) { console.error(`Lumen kept an older deleted copy of chat ${safeId(cid)} aside.`); moveFile(to, `${to}.${Date.now()}.old`); }
    writeJson(to, { ...c, deletedAt: Date.now() }); // the stamped copy exists before the original goes
    removeFile(from);
    return true;
  },
  restore(cid) {
    const from = path.join(TRASH_DIR, `${safeId(cid)}.json`);
    const to = path.join(CONV_DIR, `${safeId(cid)}.json`);
    if (!fs.existsSync(from) || fs.existsSync(to)) return false;
    const c = readJson(from, null, { strict: true });
    if (!c) return false;
    delete c.deletedAt;
    // A reply saved along the way when the chat was deleted mid-reply (deleting stops it): it shows as stopped (intent 83).
    for (const m of Array.isArray(c.messages) ? c.messages : []) if (m && m.partial) { delete m.partial; m.stopped = true; }
    writeJson(to, c); // straight into the chats folder, then the trash copy goes
    removeFile(from);
    return true;
  },
  // The chats in the trash, newest deletion first, each with the time it will be removed.
  trashed() {
    let files = [];
    try { files = fs.readdirSync(TRASH_DIR).filter((f) => f.endsWith('.json')); } catch { return []; }
    return files.map((f) => {
      const c = readJson(path.join(TRASH_DIR, f), null);
      if (!c || !c.id) return null;
      const deletedAt = trashedAt(c);
      return { id: c.id, title: c.title, assistantId: c.assistantId, deletedAt, removesAt: deletedAt + TRASH_KEEP_MS };
    }).filter(Boolean).sort((a, b) => b.deletedAt - a.deletedAt);
  },
  // Removes one chat from the trash for good, or all of them. Returns how many went.
  purge(cid) {
    if (cid) {
      // Every copy of this chat: the current file and any older one kept aside (<id>.json.<time>.old).
      const name = `${safeId(cid)}.json`, f = path.join(TRASH_DIR, name);
      const had = fs.existsSync(f);
      let old = [];
      try { old = fs.readdirSync(TRASH_DIR).filter((x) => x.startsWith(`${name}.`) && x.endsWith('.old')); } catch { /* no trash yet */ }
      for (const x of old) removeFile(path.join(TRASH_DIR, x));
      removeFile(f);
      return had ? 1 : 0;
    }
    let n = 0;
    try { for (const f of fs.readdirSync(TRASH_DIR).filter((x) => x.endsWith('.json') || x.endsWith('.old'))) { fs.rmSync(path.join(TRASH_DIR, f), { force: true }); n += 1; } } catch { /* no trash yet */ }
    return n;
  },
  // Removes chats deleted more than `ms` ago. A file without a stamp is stamped now instead of being judged by its age.
  purgeOlderThan(ms = TRASH_KEEP_MS) {
    let n = 0, files = [];
    try { files = fs.readdirSync(TRASH_DIR); } catch { return 0; }
    for (const f of files) {
      const file = path.join(TRASH_DIR, f);
      if (f.endsWith('.old')) { try { if (Date.now() - fs.statSync(file).mtimeMs > ms) fs.rmSync(file, { force: true }); } catch { /* gone */ } continue; }
      if (!f.endsWith('.json')) continue;
      const c = readJson(file, null);
      if (!c) continue;
      if (!Number.isFinite(c.deletedAt)) { writeJson(file, { ...c, deletedAt: Date.now() }); continue; }
      if (Date.now() - c.deletedAt > ms) { fs.rmSync(file, { force: true }); n += 1; }
    }
    return n;
  },
};

const runs = {
  list() { return fs.readdirSync(RUN_DIR).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(RUN_DIR, f), null)).filter(Boolean).sort((a, b) => b.createdAt - a.createdAt); },
  get: (rid) => readJson(path.join(RUN_DIR, `${safeId(rid)}.json`), null),
  // The ids of every saved run, including runs whose file can't be read just now (list() leaves those out).
  ids: () => fs.readdirSync(RUN_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)),
  // Whether a run's file is there, for telling a run that has gone from one that couldn't be read just now.
  exists: (rid) => fs.existsSync(path.join(RUN_DIR, `${safeId(rid)}.json`)),
  save(run) { run.updatedAt = Date.now(); writeJson(path.join(RUN_DIR, `${safeId(run.id)}.json`), run); return run; },
  // For a restore from a backup (lib/backup.js): a run as given (no stamp), and a run with its record removed.
  put(run) { writeJson(path.join(RUN_DIR, `${safeId(run.id)}.json`), run); },
  remove(rid) { for (const f of [`${safeId(rid)}.json`, `${safeId(rid)}.audit.jsonl`]) fs.rmSync(path.join(RUN_DIR, f), { force: true }); },
};

module.exports = { DATA, id, safeId, writeText, assistants: folderCollection('agents', 'assistants', builtinAgents.all()), recipes: collection('recipes'), prompts: collection('prompts'), pipelines: collection('pipelines', { migrate: (items, defaults) => { const r = migratePipelines(items, defaults); return { items: r.pipelines, changed: r.changed }; } }), schedules: collection('schedules'), onboardingPaths: collection('onboarding-paths', { migrate: refreshBuiltins }), onboarding: collection('onboarding'), settings, builtins, conversations, runs };
