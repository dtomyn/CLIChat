// Back up and restore everything Lumen keeps (intent 79). A backup is a zip of the data folder's own files, in the same
// layout, plus lumen-backup.json ({ format, version, createdAt, counts }). Left out: the Azure DevOps access key
// (secrets/, protected for this Windows user on this computer), changes waiting for approval (*-pending/), the
// Microsoft 365 connection check's folder, the automatic backups themselves and any other file Lumen doesn't know.
//
//   collect()             what is here now, as a "model" (the parsed files)
//   build(model)          a zip buffer of a model (of what is here when no model is given)
//   parse(buffer)         the model in a backup file, or a plain-language refusal; nothing is written
//   inspect(buffer)       parse() + how many items are new here and already here
//   apply(buffer, mode)   'add' or 'replace', after an automatic backup of what is here (data/backups/)
//   autoBackup(kind)      data/backups/<kind>-<time>.zip, keeping the last three of each kind
//
// Every check on a name inside a backup is in entryKind(); writes go through the store (atomic, with lock retries).
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const store = require('./store');
const { version: APP_VERSION } = require('../package.json');

const FORMAT = 1;
const MAX_ZIP = 200 * 1024 * 1024; // the largest backup file Lumen reads
const MAX_UNPACKED = 1024 * 1024 * 1024; // what all of its files together may unpack to
const MAX_ENTRIES = 200000;
const KEEP_AUTO = 3;
const MANIFEST = 'lumen-backup.json';
const LISTS = ['recipes', 'prompts', 'pipelines', 'schedules'];
const REMOVED = { assistants: 'assistants', recipes: 'recipes', prompts: 'prompts', pipelines: 'pipelines', schedules: 'schedules' };
const BUILTIN_KINDS = { agents: 'assistants', recipes: 'recipes', prompts: 'prompts' }; // data/builtins.json keys (intent 81)
const FOLDERS = new Set(['agents/', 'conversations/', 'runs/', 'trash/', 'trash/conversations/']);
const ADO_COPY = /^ado-audit \(from backup \d{4}-\d{2}-\d{2}\)( \d{1,3})?\.jsonl$/;

// A refusal the person can act on: the route answers it with `httpStatus` and this message.
const refuse = (message, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
const shown = (name) => (String(name).length > 80 ? `${String(name).slice(0, 77)}…` : String(name));

const ID = '([A-Za-z0-9-]{1,200})';
const KINDS = [
  [new RegExp(`^${MANIFEST.replace('.', '\\.')}$`), 'manifest'],
  [/^settings\.json$/, 'settings'],
  [/^builtins\.json$/, 'builtins'],
  [/^(recipes|prompts|pipelines|schedules)\.json$/, 'list'],
  [/^(assistants|recipes|prompts|pipelines|schedules)\.removed\.json$/, 'removed'],
  [new RegExp(`^agents/${ID}\\.json$`), 'agent'],
  [new RegExp(`^conversations/${ID}\\.json$`), 'chat'],
  [new RegExp(`^trash/conversations/${ID}\\.json$`), 'trashed'],
  [new RegExp(`^runs/${ID}\\.json$`), 'run'],
  [new RegExp(`^runs/${ID}\\.audit\\.jsonl$`), 'runAudit'],
  [/^ado-audit\.jsonl$/, 'adoAudit'],
  [ADO_COPY, 'adoAuditCopy'],
];

/**
 * What a name inside a backup is: { kind, key } for a file Lumen restores, { kind: 'folder' } for one of its folders.
 * Throws a plain message for anything else: a name that tries to leave the data folder (.., a drive, a leading slash,
 * a backslash, control characters), or a file outside the known folders and names. The one place names are checked.
 */
function entryKind(name, { dir = false } = {}) {
  const n = String(name ?? '');
  const parts = n.replace(/\/$/, '').split('/');
  if (!n || n.length > 300 || /[\\:\u0000-\u001f]/.test(n) || n.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw refuse(`This backup holds a file name that points outside Lumen's folder (${shown(n)}), so nothing was restored.`);
  }
  if (dir) { if (FOLDERS.has(n.endsWith('/') ? n : `${n}/`)) return { kind: 'folder' }; }
  else for (const [re, kind] of KINDS) { const m = re.exec(n); if (m) return { kind, key: m[1] }; }
  throw refuse(`This backup holds a file Lumen doesn't expect (${shown(n)}), so nothing was restored.`);
}

// ---------- reading what is here ----------

const DATA = store.DATA;
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; } };
const files = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort(); } catch { return []; } };

/**
 * What is here now, as a model. A file that can't be read or isn't valid JSON is left out and named in `skipped`, so a
 * backup never holds a file that its own restore would refuse. Absent settings, built-in records and deleted-built-in
 * lists count as empty (that is how the store reads them).
 */
function collect() {
  const skipped = [];
  const json = (rel) => {
    let text;
    try { text = readText(path.join(DATA, rel)); } catch { skipped.push(rel); return undefined; }
    if (text === undefined) return undefined;
    try { return JSON.parse(text); } catch { skipped.push(rel); return undefined; }
  };
  const folder = (rel, check) => files(path.join(DATA, rel), /^[A-Za-z0-9-]+\.json$/).map((f) => {
    const v = json(`${rel}/${f}`);
    if (v === undefined) return null;
    if (!check(v, f.slice(0, -5))) { skipped.push(`${rel}/${f}`); return null; }
    return v;
  }).filter(Boolean);
  const text = (rel) => { try { return readText(path.join(DATA, rel)); } catch { skipped.push(rel); return undefined; } };
  const model = {
    settings: objectOr(json('settings.json'), {}),
    builtins: objectOr(json('builtins.json'), {}),
    lists: {}, removed: {},
    agents: folder('agents', validItem), chats: folder('conversations', validChat), trashed: folder('trash/conversations', validChat),
    runs: folder('runs', validRun), audits: {}, adoAudit: text('ado-audit.jsonl'), adoAuditCopies: {},
  };
  for (const name of LISTS) {
    const v = json(`${name}.json`);
    if (Array.isArray(v)) { model.lists[name] = v.filter((x) => validItem(x)); if (model.lists[name].length < v.length) skipped.push(`${name}.json (items without an id)`); }
    else if (v !== undefined) skipped.push(`${name}.json`);
  }
  for (const name of Object.keys(REMOVED)) { const v = json(`${name}.removed.json`); model.removed[name] = validRemoved(v) ? v : []; }
  for (const f of files(path.join(DATA, 'runs'), /^[A-Za-z0-9-]+\.audit\.jsonl$/)) { const t = text(`runs/${f}`); if (t !== undefined && validJsonl(t)) model.audits[f.slice(0, -'.audit.jsonl'.length)] = t; }
  for (const f of files(DATA, ADO_COPY)) { const t = text(f); if (t !== undefined) model.adoAuditCopies[f] = t; }
  model.skipped = skipped;
  return model;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const objectOr = (v, fallback) => (isObject(v) ? v : fallback);
const validItem = (v, key) => isObject(v) && typeof v.id === 'string' && !!v.id && (key === undefined || store.safeId(v.id) === key);
const validChat = (v, key) => validItem(v, key) && Array.isArray(v.messages);
const validRun = (v, key) => validItem(v, key) && Array.isArray(v.stages);
const validList = (v) => Array.isArray(v) && v.every((x) => validItem(x));
const validRemoved = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const validJsonl = (t) => t.split('\n').every((line) => { if (!line.trim()) return true; try { JSON.parse(line); return true; } catch { return false; } });

function counts(model) {
  return {
    chats: model.chats.length, deletedChats: model.trashed.length, agents: model.agents.length,
    guidedTasks: (model.lists.recipes || []).length, prompts: (model.lists.prompts || []).length, workflows: (model.lists.pipelines || []).length,
    runs: model.runs.length, schedules: (model.lists.schedules || []).length,
  };
}

// ---------- writing a backup ----------

const pretty = (v) => JSON.stringify(v, null, 2); // as the store writes its files, so a round trip gives the same bytes

/** A zip buffer of `model` (what is here now when none is given). */
async function build(model = collect()) {
  const zip = new JSZip();
  const manifest = { format: FORMAT, version: APP_VERSION, createdAt: new Date().toISOString(), counts: counts(model), ...(model.skipped?.length ? { skipped: model.skipped } : {}) };
  zip.file(MANIFEST, pretty(manifest));
  if (model.settings !== undefined) zip.file('settings.json', pretty(model.settings));
  if (model.builtins !== undefined) zip.file('builtins.json', pretty(model.builtins));
  for (const [name, items] of Object.entries(model.lists)) zip.file(`${name}.json`, pretty(items));
  for (const [name, ids] of Object.entries(model.removed)) zip.file(`${name}.removed.json`, pretty(ids));
  for (const a of model.agents) zip.file(`agents/${store.safeId(a.id)}.json`, pretty(a));
  for (const c of model.chats) zip.file(`conversations/${store.safeId(c.id)}.json`, pretty(c));
  for (const c of model.trashed) zip.file(`trash/conversations/${store.safeId(c.id)}.json`, pretty(c));
  for (const r of model.runs) zip.file(`runs/${store.safeId(r.id)}.json`, pretty(r));
  for (const [id, t] of Object.entries(model.audits)) zip.file(`runs/${store.safeId(id)}.audit.jsonl`, t);
  if (model.adoAudit !== undefined) zip.file('ado-audit.jsonl', model.adoAudit);
  for (const [name, t] of Object.entries(model.adoAuditCopies)) zip.file(name, t);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = (d = new Date()) => `${localDate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const fileName = (d = new Date()) => `Lumen backup ${localDate(d)}.zip`;
const BACKUP_DIR = path.join(DATA, 'backups');

// An automatic backup, data/backups/<kind>-<time>.zip; only the newest three of each kind are kept. Returns its path
// and the model it holds (a failed restore puts that back).
async function snapshot(kind) {
  if (!['before-restore', 'before-reset'].includes(kind)) throw new Error(`Unknown backup kind ${kind}`);
  const model = collect();
  const buffer = await build(model);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  let file = path.join(BACKUP_DIR, `${kind}-${stamp()}.zip`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(BACKUP_DIR, `${kind}-${stamp()}-${n}.zip`);
  fs.writeFileSync(file, buffer);
  const mine = files(BACKUP_DIR, new RegExp(`^${kind}-[0-9-]+\\.zip$`)).map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t || b.f.localeCompare(a.f));
  for (const { f } of mine.slice(KEEP_AUTO)) if (path.join(BACKUP_DIR, f) !== file) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  return { file, model };
}
const autoBackup = async (kind) => (await snapshot(kind)).file;

// ---------- reading a backup ----------

// One file's bytes, counted as they unpack, so a file that claims to be small but unpacks to far more is stopped.
function readEntry(entry, budget) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, done = false;
    const stream = entry.internalStream('nodebuffer');
    const fail = (e) => { if (done) return; done = true; try { stream.pause(); } catch { /* already stopped */ } reject(e); };
    stream.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > budget.left) return fail(refuse('This backup unpacks to more than 1 GB, so Lumen can\'t restore it.', 413));
      chunks.push(chunk);
    }).on('error', () => fail(refuse('This backup file is damaged, so nothing was restored.')))
      .on('end', () => { if (done) return; done = true; budget.left -= size; resolve(Buffer.concat(chunks)); })
      .resume();
  });
}

/** The model in a backup file. Throws a plain message (with `httpStatus`) for anything Lumen won't restore. */
async function parse(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw refuse('Choose a Lumen backup file (.zip).');
  if (buffer.length > MAX_ZIP) throw refuse('This backup is larger than 200 MB, so Lumen can\'t restore it.', 413);
  let zip;
  try { zip = await JSZip.loadAsync(buffer, { createFolders: false }); } catch { throw refuse('This file isn\'t a Lumen backup.'); }
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ENTRIES) throw refuse('This backup holds too many files, so Lumen can\'t restore it.', 413);
  // Every name is checked before anything is unpacked. jszip tidies names with ".." in them; the name as written in
  // the file is the one that counts.
  const known = entries.map((e) => ({ e, name: e.unsafeOriginalName ?? e.name, ...entryKind(e.unsafeOriginalName ?? e.name, { dir: e.dir }) }));
  const manifestEntry = known.find((k) => k.kind === 'manifest');
  if (!manifestEntry) throw refuse('This file isn\'t a Lumen backup.');
  const budget = { left: MAX_UNPACKED };
  const read = async (k) => {
    const text = (await readEntry(k.e, budget)).toString('utf8').replace(/^﻿/, '');
    if (k.kind === 'runAudit' || k.kind === 'adoAudit' || k.kind === 'adoAuditCopy') {
      if (!validJsonl(text)) throw refuse(`${shown(k.name)} in this backup is damaged, so nothing was restored.`);
      return text;
    }
    try { return JSON.parse(text); } catch { throw refuse(`${shown(k.name)} in this backup is damaged, so nothing was restored.`); }
  };
  const manifest = await read(manifestEntry);
  if (!isObject(manifest) || !Number.isInteger(manifest.format) || manifest.format < 1) throw refuse('This file isn\'t a Lumen backup.');
  if (manifest.format > FORMAT) throw refuse('This backup was made by a newer version of Lumen. Update Lumen, then try again.');
  const model = { manifest, lists: {}, removed: {}, agents: [], chats: [], trashed: [], runs: [], audits: {}, adoAuditCopies: {} };
  const damaged = (k) => refuse(`${shown(k.name)} in this backup is damaged, so nothing was restored.`);
  for (const k of known) {
    if (k.kind === 'manifest' || k.kind === 'folder') continue;
    const v = await read(k);
    switch (k.kind) {
      case 'settings': if (!isObject(v)) throw damaged(k); model.settings = v; break;
      case 'builtins': if (!isObject(v)) throw damaged(k); model.builtins = v; break;
      case 'list': if (!validList(v)) throw damaged(k); model.lists[k.key] = v; break;
      case 'removed': if (!validRemoved(v)) throw damaged(k); model.removed[k.key] = v; break;
      case 'agent': if (!validItem(v, k.key)) throw damaged(k); model.agents.push(v); break;
      case 'chat': if (!validChat(v, k.key)) throw damaged(k); model.chats.push(v); break;
      case 'trashed': if (!validChat(v, k.key)) throw damaged(k); model.trashed.push(v); break;
      case 'run': if (!validRun(v, k.key)) throw damaged(k); model.runs.push(v); break;
      case 'runAudit': model.audits[k.key] = v; break;
      case 'adoAudit': model.adoAudit = v; break;
      case 'adoAuditCopy': model.adoAuditCopies[k.name] = v; break;
      default: throw damaged(k);
    }
  }
  return model;
}

// ---------- what a backup would change ----------

const idsOf = (items, key = (x) => x.id) => new Set(items.map(key));
// The ids here now, per kind, as the backup's items are matched against them.
function here() {
  return {
    chats: new Set([...store.conversations.ids(), ...store.conversations.trashedIds()]),
    agents: idsOf(store.assistants.all(), (x) => store.safeId(x.id)),
    guidedTasks: idsOf(store.recipes.all()), prompts: idsOf(store.prompts.all()), workflows: idsOf(store.pipelines.all()),
    runs: new Set(store.runs.ids()), schedules: idsOf(store.schedules.all()),
  };
}
const itemsOf = (model) => ({
  chats: [model.chats, (x) => store.safeId(x.id)], agents: [model.agents, (x) => store.safeId(x.id)],
  guidedTasks: [model.lists.recipes || [], (x) => x.id], prompts: [model.lists.prompts || [], (x) => x.id], workflows: [model.lists.pipelines || [], (x) => x.id],
  runs: [model.runs, (x) => store.safeId(x.id)], schedules: [model.lists.schedules || [], (x) => x.id],
});

/** What a backup holds: when it was made and, per kind, how many items are new here and already here. Writes nothing. */
async function inspect(buffer) {
  const model = await parse(buffer);
  const have = here();
  const items = {};
  for (const [kind, [list, key]] of Object.entries(itemsOf(model))) {
    const existing = list.filter((x) => have[kind].has(key(x))).length;
    items[kind] = { total: list.length, new: list.length - existing, existing };
  }
  const t = Date.parse(model.manifest.createdAt);
  return { format: model.manifest.format, version: String(model.manifest.version || ''), createdAt: Number.isFinite(t) ? new Date(t).toISOString() : null, items, deletedChats: model.trashed.length };
}

// ---------- restoring ----------

const newer = (a, b) => (Number(a?.updatedAt) || 0) > (Number(b?.updatedAt) || 0);
const paused = (s) => ({ ...s, enabled: false });
const auditFile = (id) => path.join(DATA, 'runs', `${store.safeId(id)}.audit.jsonl`);

// A copy of an Azure DevOps record from a backup, saved beside the current one (which is never overwritten). Nothing is
// written when a file with the same text is already there; otherwise the first free name ("… 2", "… 3").
function keepBeside(base, text) {
  if (!text || !text.trim()) return null;
  const nameAt = (n) => `${base}${n > 1 ? ` ${n}` : ''}.jsonl`;
  let free = null;
  for (let n = 1; n < 1000; n++) {
    const t = readText(path.join(DATA, nameAt(n)));
    if (t === undefined) { free ??= n; if (n > 20) break; continue; }
    if (t === text) return null;
  }
  if (free === null) return null;
  store.writeText(path.join(DATA, nameAt(free)), text);
  return nameAt(free);
}

// Writes `model` into the data folder. Synchronous on purpose: nothing else (a reply, a schedule) can run in between.
// `rollback`: putting back what was here after a failed restore (schedules stay as they were, no record copies).
function write(model, mode, { rollback = false } = {}) {
  const result = { added: {}, updated: {}, kept: {} };
  const tally = (bucket, kind) => { result[bucket][kind] = (result[bucket][kind] || 0) + 1; };
  const takenBuiltins = { agents: [], recipes: [], prompts: [] };
  const schedule = (s) => (rollback ? s : paused(s));
  if (mode === 'replace') {
    store.assistants.replace(model.agents);
    for (const name of LISTS) {
      if (model.lists[name] === undefined) continue; // a backup without the list leaves it as it is
      store[name].replace(name === 'schedules' ? model.lists[name].map(schedule) : model.lists[name]);
    }
    for (const [name, col] of Object.entries(REMOVED)) if (model.removed[name] !== undefined) store[col].setRemoved(model.removed[name]);
    const chatIds = idsOf(model.chats, (x) => store.safeId(x.id));
    for (const id of store.conversations.ids()) if (!chatIds.has(id)) store.conversations.remove(id);
    for (const c of model.chats) store.conversations.save(c, { touch: false });
    store.conversations.purge();
    for (const c of model.trashed) store.conversations.putTrashed(c);
    const runIds = idsOf(model.runs, (x) => store.safeId(x.id));
    for (const id of store.runs.ids()) if (!runIds.has(id)) store.runs.remove(id);
    for (const r of model.runs) {
      store.runs.put(r);
      const audit = model.audits[store.safeId(r.id)];
      if (audit !== undefined) store.writeText(auditFile(r.id), audit); else fs.rmSync(auditFile(r.id), { force: true });
    }
    if (model.settings !== undefined) store.settings.replace(model.settings);
    if (model.builtins !== undefined) store.builtins.set(model.builtins);
    const c = counts(model);
    for (const kind of ['chats', 'agents', 'guidedTasks', 'prompts', 'workflows', 'runs', 'schedules']) result.added[kind] = c[kind];
  } else {
    // Add: an item whose id is not here is added; one that is here is kept, unless the backup's copy is newer.
    const take = (kind, incoming, current) => { if (!current) { tally('added', kind); return true; } if (newer(incoming, current)) { tally('updated', kind); return true; } tally('kept', kind); return false; };
    const agents = model.agents.filter((a) => take('agents', a, store.assistants.get(a.id)));
    store.assistants.put(agents);
    takenBuiltins.agents = agents.map((a) => a.id);
    for (const [name, kind] of [['recipes', 'guidedTasks'], ['prompts', 'prompts'], ['pipelines', 'workflows'], ['schedules', 'schedules']]) {
      const items = model.lists[name];
      if (!items) continue;
      const cur = new Map(store[name].all().map((x) => [x.id, x]));
      const taken = items.filter((x) => take(kind, x, cur.get(x.id)));
      if (taken.length) store[name].put(name === 'schedules' ? taken.map(schedule) : taken);
      if (BUILTIN_KINDS[name]) takenBuiltins[name] = taken.map((x) => x.id);
    }
    const trashed = new Set(store.conversations.trashedIds());
    for (const c of model.chats) {
      const id = store.safeId(c.id);
      if (trashed.has(id)) { tally('kept', 'chats'); continue; } // deleted here: it stays in Deleted chats
      if (take('chats', c, store.conversations.exists(id) ? (store.conversations.get(id) || {}) : null)) store.conversations.save(c, { touch: false });
    }
    const live = new Set(store.conversations.ids());
    for (const c of model.trashed) {
      const id = store.safeId(c.id);
      if (!live.has(id) && !trashed.has(id)) { store.conversations.putTrashed(c); tally('added', 'deletedChats'); }
    }
    for (const r of model.runs) {
      const id = store.safeId(r.id);
      if (!take('runs', r, store.runs.exists(id) ? (store.runs.get(id) || {}) : null)) continue;
      store.runs.put(r);
      const audit = model.audits[id];
      if (audit === undefined) continue;
      const cur = readText(auditFile(id));
      if (cur === undefined) { store.writeText(auditFile(id), audit); continue; }
      // The record is only ever added to: keep every line here and add the backup's lines that are not.
      const have = new Set(cur.split('\n').filter((l) => l.trim()));
      const extra = audit.split('\n').filter((l) => l.trim() && !have.has(l));
      if (extra.length) store.writeText(auditFile(id), `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${extra.join('\n')}\n`);
    }
    // A built-in taken from the backup carries the backup's record of the shipped version it came from (intent 81).
    const rec = store.builtins.get();
    let changed = false;
    for (const [kind, ids] of Object.entries(takenBuiltins)) {
      const shipped = new Set(store[BUILTIN_KINDS[kind]].shipped().map((x) => x.id));
      for (const id of ids) {
        if (!shipped.has(id)) continue;
        const theirs = model.builtins?.[kind]?.[id];
        rec[kind] = { ...(rec[kind] || {}) };
        if (theirs) rec[kind][id] = theirs; else delete rec[kind][id];
        changed = true;
      }
    }
    if (changed) store.builtins.set(rec);
  }
  // The Azure DevOps record here is never overwritten: the backup's is saved beside it.
  result.records = [];
  if (!rollback) {
    const t = Date.parse(model.manifest?.createdAt);
    const saved = keepBeside(`ado-audit (from backup ${localDate(Number.isFinite(t) ? new Date(t) : new Date())})`, model.adoAudit);
    if (saved) result.records.push(saved);
    for (const [name, text] of Object.entries(model.adoAuditCopies || {})) {
      const r = keepBeside(name.replace(/( \d{1,3})?\.jsonl$/, ''), text);
      if (r) result.records.push(r);
    }
  }
  return result;
}

/**
 * Restores a backup. `mode`: 'add' (adds what is not here; nothing here is removed; settings unchanged) or 'replace'
 * (Lumen matches the backup). Restored schedules are paused. First an automatic backup of what is here is saved; if the
 * restore fails partway, that is put back. `busy()` is asked once more just before anything is written.
 */
async function apply(buffer, mode, { busy = () => false } = {}) {
  if (!['add', 'replace'].includes(mode)) throw refuse('Choose Add to what\'s here or Replace what\'s here.');
  const model = await parse(buffer);
  let before;
  try { before = await snapshot('before-restore'); } catch (e) { throw Object.assign(refuse(`Lumen couldn't save a copy of what's here first, so nothing was restored. (${e.message})`, 500), { cause: e }); }
  if (busy()) throw refuse('Wait for replies to finish, then try again.', 409);
  let result;
  try { result = write(model, mode); } catch (e) {
    try { write(before.model, 'replace', { rollback: true }); } catch (e2) {
      console.error('Lumen could not put things back after a failed restore:', e2);
      throw Object.assign(refuse(`Lumen couldn't finish the restore or put everything back as it was. A copy of what was here is saved as ${before.file}: choose Restore from a backup and pick it.`, 500), { cause: e });
    }
    console.error('A restore failed and was undone:', e);
    throw Object.assign(refuse(`Lumen couldn't finish the restore, so it put everything back as it was. (${e.message})`, 500), { cause: e });
  }
  const t = Date.parse(model.manifest.createdAt);
  return { mode, ...result, createdAt: Number.isFinite(t) ? new Date(t).toISOString() : null, saved: before.file, message: describe(mode, result, Number.isFinite(t) ? t : null, before.file) };
}

const LABELS = { chats: ['chat', 'chats'], deletedChats: ['deleted chat', 'deleted chats'], agents: ['agent', 'agents'], guidedTasks: ['guided task', 'guided tasks'], prompts: ['prompt', 'prompts'], workflows: ['workflow', 'workflows'], runs: ['workflow run', 'workflow runs'], schedules: ['schedule', 'schedules'] };
const phrase = (n, kind) => `${n} ${LABELS[kind][n === 1 ? 0 : 1]}`;
const listing = (parts) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// The toast after a restore, in plain words.
function describe(mode, result, createdAt, savedFile) {
  const out = [];
  const schedules = (result.added.schedules || 0) + (result.updated.schedules || 0);
  if (mode === 'replace') out.push(`Lumen now matches the backup${createdAt ? ` from ${day(createdAt)}` : ''}.`);
  else {
    const added = Object.keys(LABELS).filter((k) => result.added[k]).map((k) => phrase(result.added[k], k));
    const updated = Object.values(result.updated).reduce((a, b) => a + b, 0);
    out.push(added.length ? `Added from the backup: ${listing(added)}.` : 'Nothing new was added from the backup.');
    if (updated) out.push(`${updated === 1 ? '1 newer copy' : `${updated} newer copies`} took the place of what was here.`);
  }
  if (schedules) out.push('Restored schedules are paused.');
  if (result.records?.length) out.push(`The backup's Azure DevOps record is saved beside yours as ${listing(result.records)}.`);
  out.push(`A copy of what was here before is saved as ${savedFile}.`);
  return out.join(' ');
}

module.exports = { FORMAT, MAX_ZIP, BACKUP_DIR, entryKind, collect, build, parse, inspect, apply, autoBackup, fileName, describe };
