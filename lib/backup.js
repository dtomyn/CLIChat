// Back up and restore everything Lumen keeps (intent 79), including New here? progress and the reading paths (intent 100).
// A backup is a zip of the data folder's own files, in the same
// layout, plus lumen-backup.json ({ format, version, createdAt, counts }). Left out: the Azure DevOps access key
// (secrets/, protected for this Windows user on this computer), changes waiting for approval (*-pending/), the
// Microsoft 365 connection check's folder, the automatic backups themselves and any other file Lumen doesn't know.
// The person's own skills (plan 32) are kept file by file under skills/<my-id>/, with where each came from
// (.origin.json). Whether a skill may run programs (Release 2's skill-trust.json) is never backed up or restored.
//
//   collect()             what is here now, as a "model" (the parsed files)
//   build(model)          a zip buffer of a model (of what is here when no model is given)
//   parse(buffer)         the model in a backup file, or a plain-language refusal; nothing is written
//   inspect(buffer)       parse() + how many items are new here and already here
//   apply(buffer, mode)   'add' or 'replace', after an automatic backup of what is here (data/backups/)
//   autoBackup(kind)      data/backups/<kind>-<time>.zip, keeping the last three of each kind
//
// Every check on a name inside a backup is in entryKind(); writes go through the store (atomic, with lock retries).
// A file here that the automatic backup could not hold (unreadable, not valid JSON, an older duplicate) is never deleted
// by a restore: it is moved to data/backups/set-aside-<time>/, and a restore that fails puts it back.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const store = require('./store');
const { version: APP_VERSION } = require('../package.json');
const userSkills = require('./user-skills');

const FORMAT = 1;
const MB = 1024 * 1024;
// What Lumen reads from a backup file. Mutable only so tests can try the limits without huge files.
const LIMITS = { zip: 200 * MB, entry: 100 * MB, unpacked: 500 * MB, entries: 200000 };
const KEEP_AUTO = 3;
const MANIFEST = 'lumen-backup.json';
const LISTS = ['recipes', 'prompts', 'pipelines', 'schedules', 'onboarding', 'onboarding-paths'];
// The store collection behind each list file (data/<name>.json).
const COLLECTION = { recipes: 'recipes', prompts: 'prompts', pipelines: 'pipelines', schedules: 'schedules', onboarding: 'onboarding', 'onboarding-paths': 'onboardingPaths' };
const col = (name) => store[COLLECTION[name]];
const REMOVED = { assistants: 'assistants', recipes: 'recipes', prompts: 'prompts', pipelines: 'pipelines', schedules: 'schedules', 'onboarding-paths': 'onboardingPaths' };
const BUILTIN_KINDS = { agents: 'assistants', recipes: 'recipes', prompts: 'prompts' }; // data/builtins.json keys (intent 81)
const FOLDERS = new Set(['agents/', 'conversations/', 'runs/', 'trash/', 'trash/conversations/']);
const ADO_COPY = /^ado-audit \(from backup \d{4}-\d{2}-\d{2}\)( \d{1,3})?\.jsonl$/;
// Names Windows keeps for devices: a file called CON.json can't be written.
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// A refusal the person can act on: the route answers it with `httpStatus` and this message.
const refuse = (message, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
const shown = (name) => (String(name).length > 80 ? `${String(name).slice(0, 77)}…` : String(name));
const mb = (n) => `${Math.round(n / MB)} MB`;

const ID = '([A-Za-z0-9-]{1,200})';
const KINDS = [
  [new RegExp(`^${MANIFEST.replace('.', '\\.')}$`), 'manifest'],
  [/^settings\.json$/, 'settings'],
  [/^builtins\.json$/, 'builtins'],
  [/^(recipes|prompts|pipelines|schedules|onboarding|onboarding-paths)\.json$/, 'list'],
  [/^(assistants|recipes|prompts|pipelines|schedules|onboarding-paths)\.removed\.json$/, 'removed'],
  [new RegExp(`^agents/${ID}\\.json$`), 'agent'],
  [new RegExp(`^conversations/${ID}\\.json$`), 'chat'],
  [new RegExp(`^trash/conversations/${ID}\\.json$`), 'trashed'],
  [new RegExp(`^runs/${ID}\\.json$`), 'run'],
  [new RegExp(`^runs/${ID}\\.audit\\.jsonl$`), 'runAudit'],
  [/^ado-audit\.jsonl$/, 'adoAudit'],
  [ADO_COPY, 'adoAuditCopy'],
  [/^skills\/(my-[a-z0-9-]{1,60})\/(.+)$/, 'skillFile'],
];
const SKILL_FOLDER = /^skills(\/my-[a-z0-9-]{1,60}(\/[^/]+)*)?\/?$/;
const ID_KINDS = new Set(['agent', 'chat', 'trashed', 'run', 'runAudit']);

/**
 * What a name inside a backup is: { kind, key } for a file Lumen restores, { kind: 'folder' } for one of its folders.
 * Throws a plain message for anything else: a name that tries to leave the data folder (.., a drive, a leading slash,
 * a backslash, control characters), a file outside the known folders and names, or a Windows device name as an id.
 * The one place names are checked (parse() also refuses two names that differ only in capital letters).
 */
function entryKind(name, { dir = false } = {}) {
  const n = String(name ?? '');
  const parts = n.replace(/\/$/, '').split('/');
  if (!n || n.length > 300 || /[\\:\u0000-\u001f]/.test(n) || n.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw refuse(`This backup holds a file name that points outside Lumen's folder (${shown(n)}), so nothing was restored.`);
  }
  if (dir) { if (FOLDERS.has(n.endsWith('/') ? n : `${n}/`) || SKILL_FOLDER.test(n)) return { kind: 'folder' }; }
  else {
    for (const [re, kind] of KINDS) {
      const m = re.exec(n);
      if (!m) continue;
      if (ID_KINDS.has(kind) && DEVICE.test(m[1])) throw refuse(`This backup holds a file name Windows keeps for itself (${shown(n)}), so nothing was restored.`);
      if (kind === 'skillFile') {
        try { return { kind, key: m[1], rel: userSkills.cleanRel(m[2]) }; } catch { throw refuse(`This backup holds a file name Windows can't use (${shown(n)}), so nothing was restored.`); }
      }
      return { kind, key: m[1] };
    }
  }
  throw refuse(`This backup holds a file Lumen doesn't expect (${shown(n)}), so nothing was restored.`);
}

// ---------- reading what is here ----------

const DATA = store.DATA;
const abs = (rel) => path.join(DATA, ...rel.split('/'));
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; } };
const files = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort(); } catch { return []; } };

/**
 * What is here now, as a model. A file that can't be read or isn't valid JSON is left out and named in `skipped`, so a
 * backup never holds a file that its own restore would refuse (a restore sets such files aside, never deletes them).
 * A list with items that have no id is backed up without them; the list as it was is kept in `rawLists` so a failed
 * restore puts back exactly what was there.
 */
function collect() {
  const skipped = [];
  const json = (rel) => {
    let text;
    try { text = readText(abs(rel)); } catch { skipped.push(rel); return undefined; }
    if (text === undefined) return undefined;
    try { return JSON.parse(text); } catch { skipped.push(rel); return undefined; }
  };
  const folder = (rel, check) => files(abs(rel), /^[A-Za-z0-9-]+\.json$/).map((f) => {
    const v = json(`${rel}/${f}`);
    if (v === undefined) return null;
    if (!check(v, f.slice(0, -5))) { skipped.push(`${rel}/${f}`); return null; }
    return v;
  }).filter(Boolean);
  const text = (rel) => { try { return readText(abs(rel)); } catch { skipped.push(rel); return undefined; } };
  const shaped = (rel, ok) => { const v = json(rel); if (v === undefined) return undefined; if (ok(v)) return v; skipped.push(rel); return undefined; };
  const model = {
    settings: shaped('settings.json', isObject), builtins: shaped('builtins.json', isObject),
    lists: {}, rawLists: {}, removed: {},
    agents: folder('agents', validLibraryItem), chats: folder('conversations', validChat), trashed: folder('trash/conversations', validChat),
    runs: folder('runs', validRun), audits: {}, adoAudit: text('ado-audit.jsonl'), adoAuditCopies: {},
    skills: skillsHere(skipped),
    has: { agents: true, chats: true, trashed: true, runs: true, skills: true },
  };
  for (const name of LISTS) {
    const v = shaped(`${name}.json`, Array.isArray);
    if (!v) continue;
    model.lists[name] = v.filter((x) => (LIBRARY_LISTS.has(name) ? validLibraryItem(x) : validItem(x)));
    if (model.lists[name].length < v.length) { model.rawLists[name] = v; skipped.push(`${name}.json (items without an id, or with a team library id)`); }
  }
  for (const name of Object.keys(REMOVED)) { const v = shaped(`${name}.removed.json`, validRemoved); if (v) model.removed[name] = v; }
  for (const f of files(abs('runs'), /^[A-Za-z0-9-]+\.audit\.jsonl$/)) {
    const t = text(`runs/${f}`);
    if (t === undefined) continue;
    if (validJsonl(t)) model.audits[f.slice(0, -'.audit.jsonl'.length)] = t; else skipped.push(`runs/${f}`);
  }
  for (const f of files(DATA, ADO_COPY)) { const t = text(f); if (t !== undefined) model.adoAuditCopies[f] = t; }
  model.skipped = skipped;
  return model;
}

// The person's own skills here: { id: { rel: Buffer } }, SKILL.md and .origin.json included. A folder that is a link,
// and links inside one, are never read; a skill whose files can't be read is left out and named in `skipped`.
function skillsHere(skipped = []) {
  const out = {};
  const dir = userSkills.skillsDir(DATA);
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.filter((d) => d.isDirectory() && !d.isSymbolicLink() && userSkills.ID_RE.test(d.name))) {
    const folder = path.join(dir, e.name);
    if (!fs.existsSync(path.join(folder, 'SKILL.md'))) continue;
    const rels = ['SKILL.md', ...(fs.existsSync(path.join(folder, '.origin.json')) ? ['.origin.json'] : []), ...userSkills.filesOf(folder).files];
    try { out[e.name] = Object.fromEntries(rels.map((rel) => [rel, fs.readFileSync(path.join(folder, ...rel.split('/')))])); }
    catch { skipped.push(`skills/${e.name}`); }
  }
  return out;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const validItem = (v, key) => isObject(v) && typeof v.id === 'string' && !!v.id && (key === undefined || store.safeId(v.id) === key);
// An agent, guided task or prompt: never with an id starting "team-", which only team library items have (intent 80).
const LIBRARY_LISTS = new Set(['recipes', 'prompts']);
const validLibraryItem = (v, key) => validItem(v, key) && !v.id.startsWith('team-');
const validChat = (v, key) => validItem(v, key) && Array.isArray(v.messages);
const validRun = (v, key) => validItem(v, key) && Array.isArray(v.stages);
const validList = (v) => Array.isArray(v) && v.every((x) => validItem(x));
const validRemoved = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const validJsonl = (t) => t.split('\n').every((line) => { if (!line.trim()) return true; try { JSON.parse(line); return true; } catch { return false; } });

function counts(model) {
  return {
    chats: model.chats.length, deletedChats: model.trashed.length, agents: model.agents.length,
    guidedTasks: (model.lists.recipes || []).length, prompts: (model.lists.prompts || []).length, workflows: (model.lists.pipelines || []).length,
    runs: model.runs.length, schedules: (model.lists.schedules || []).length, skills: Object.keys(model.skills || {}).length,
  };
}

// Every data-folder file a model holds, as relative paths ("agents/x.json"). A restore deletes a file here only when the
// automatic copy taken just before holds it; anything else is set aside.
function relsOf(model) {
  const s = new Set();
  if (model.settings !== undefined) s.add('settings.json');
  if (model.builtins !== undefined) s.add('builtins.json');
  for (const n of Object.keys(model.lists)) s.add(`${n}.json`);
  for (const n of Object.keys(model.removed)) s.add(`${n}.removed.json`);
  for (const a of model.agents) s.add(`agents/${store.safeId(a.id)}.json`);
  for (const c of model.chats) s.add(`conversations/${store.safeId(c.id)}.json`);
  for (const c of model.trashed) s.add(`trash/conversations/${store.safeId(c.id)}.json`);
  for (const r of model.runs) s.add(`runs/${store.safeId(r.id)}.json`);
  for (const id of Object.keys(model.audits)) s.add(`runs/${store.safeId(id)}.audit.jsonl`);
  for (const [id, files] of Object.entries(model.skills || {})) for (const rel of Object.keys(files)) s.add(`skills/${id}/${rel}`);
  return s;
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
  for (const [id, files] of Object.entries(model.skills || {})) for (const [rel, bytes] of Object.entries(files)) zip.file(`skills/${id}/${rel}`, bytes);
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

// One file's bytes, counted as they unpack (never trusting the size the zip states), so a file that unpacks to far more
// than it claims is stopped at the limit for one file or for the whole backup.
function readEntry(entry, name, budget) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, done = false;
    const stream = entry.internalStream('nodebuffer');
    const fail = (e) => { if (done) return; done = true; try { stream.pause(); } catch { /* already stopped */ } chunks.length = 0; reject(e); };
    stream.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > LIMITS.entry) return fail(refuse(`${shown(name)} in this backup is larger than ${mb(LIMITS.entry)}, so Lumen can't restore it.`, 413));
      if (size > budget.left) return fail(refuse(`This backup unpacks to more than ${mb(LIMITS.unpacked)}, so Lumen can't restore it.`, 413));
      chunks.push(chunk);
    }).on('error', () => fail(refuse('This backup file is damaged, so nothing was restored.')))
      .on('end', () => { if (done) return; done = true; budget.left -= size; resolve(Buffer.concat(chunks)); })
      .resume();
  });
}

/** The model in a backup file. Throws a plain message (with `httpStatus`) for anything Lumen won't restore. */
async function parse(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw refuse('Choose a Lumen backup file (.zip).');
  if (buffer.length > LIMITS.zip) throw refuse(`This backup is larger than ${mb(LIMITS.zip)}, so Lumen can't restore it.`, 413);
  let zip;
  try { zip = await JSZip.loadAsync(buffer, { createFolders: false }); } catch { throw refuse('This file isn\'t a Lumen backup.'); }
  const entries = Object.values(zip.files);
  if (entries.length > LIMITS.entries) throw refuse('This backup holds too many files, so Lumen can\'t restore it.', 413);
  // Every name is checked before anything is unpacked. jszip tidies names with ".." in them; the name as written in
  // the file is the one that counts.
  const known = entries.map((e) => ({ e, name: e.unsafeOriginalName ?? e.name, ...entryKind(e.unsafeOriginalName ?? e.name, { dir: e.dir }) }));
  // Windows file names ignore capital letters: two such names would land in one file.
  const seen = new Set();
  for (const k of known) {
    if (k.kind === 'folder') continue;
    const lower = k.name.toLowerCase();
    if (seen.has(lower)) throw refuse(`This backup holds two files whose names differ only in capital letters (${shown(k.name)}), so nothing was restored.`);
    seen.add(lower);
  }
  const manifestEntry = known.find((k) => k.kind === 'manifest');
  if (!manifestEntry) throw refuse('This file isn\'t a Lumen backup.');
  const budget = { left: LIMITS.unpacked };
  const damaged = (k) => refuse(`${shown(k.name)} in this backup is damaged, so nothing was restored.`);
  const read = async (k) => {
    const bytes = await readEntry(k.e, k.name, budget);
    let text;
    try { text = bytes.toString('utf8').replace(/^﻿/, ''); } catch { throw damaged(k); }
    if (k.kind === 'runAudit' || k.kind === 'adoAudit' || k.kind === 'adoAuditCopy') {
      if (!validJsonl(text)) throw damaged(k);
      return text;
    }
    try { return JSON.parse(text); } catch { throw damaged(k); }
  };
  const manifest = await read(manifestEntry);
  if (!isObject(manifest) || !Number.isInteger(manifest.format) || manifest.format < 1) throw refuse('This file isn\'t a Lumen backup.');
  if (manifest.format > FORMAT) throw refuse('This backup was made by a newer version of Lumen. Update Lumen, then try again.');
  const model = { manifest, lists: {}, removed: {}, agents: [], chats: [], trashed: [], runs: [], audits: {}, adoAuditCopies: {}, skills: {} };
  for (const k of known) {
    if (k.kind === 'manifest' || k.kind === 'folder') continue;
    if (k.kind === 'skillFile') { (model.skills[k.key] ||= {})[k.rel] = await readEntry(k.e, k.name, budget); continue; }
    const v = await read(k);
    switch (k.kind) {
      case 'settings': if (!isObject(v)) throw damaged(k); model.settings = v; break;
      case 'builtins': if (!isObject(v)) throw damaged(k); model.builtins = v; break;
      case 'list': if (!validList(v) || (LIBRARY_LISTS.has(k.key) && !v.every((x) => validLibraryItem(x)))) throw damaged(k); model.lists[k.key] = v; break;
      case 'removed': if (!validRemoved(v)) throw damaged(k); model.removed[k.key] = v; break;
      case 'agent': if (!validLibraryItem(v, k.key)) throw damaged(k); model.agents.push(v); break;
      case 'chat': if (!validChat(v, k.key)) throw damaged(k); model.chats.push(v); break;
      case 'trashed': if (!validChat(v, k.key)) throw damaged(k); model.trashed.push(v); break;
      case 'run': if (!validRun(v, k.key)) throw damaged(k); model.runs.push(v); break;
      case 'runAudit': model.audits[k.key] = v; break;
      case 'adoAudit': model.adoAudit = v; break;
      case 'adoAuditCopy': model.adoAuditCopies[k.name] = v; break;
      default: throw damaged(k);
    }
  }
  // Which kinds the backup holds at all. A kind with no files counts only if the manifest records it (a backup Lumen
  // made records every kind, empty ones as 0); otherwise Replace leaves that kind as it is, like a missing list file.
  const recorded = (key) => Number.isInteger(manifest.counts?.[key]);
  for (const [id, files] of Object.entries(model.skills)) if (!files['SKILL.md']) throw refuse(`The skill ${shown(id)} in this backup has no SKILL.md, so nothing was restored.`);
  model.has = {
    skills: Object.keys(model.skills).length > 0 || recorded('skills'),
    agents: model.agents.length > 0 || recorded('agents'), chats: model.chats.length > 0 || recorded('chats'),
    trashed: model.trashed.length > 0 || recorded('deletedChats'), runs: model.runs.length > 0 || recorded('runs'),
  };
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
    runs: new Set(store.runs.ids()), schedules: idsOf(store.schedules.all()), skills: new Set(Object.keys(skillsHere())),
  };
}
const itemsOf = (model) => ({
  chats: [model.chats, (x) => store.safeId(x.id), model.has.chats], agents: [model.agents, (x) => store.safeId(x.id), model.has.agents],
  guidedTasks: [model.lists.recipes || [], (x) => x.id, !!model.lists.recipes], prompts: [model.lists.prompts || [], (x) => x.id, !!model.lists.prompts],
  workflows: [model.lists.pipelines || [], (x) => x.id, !!model.lists.pipelines],
  runs: [model.runs, (x) => store.safeId(x.id), model.has.runs], schedules: [model.lists.schedules || [], (x) => x.id, !!model.lists.schedules],
  skills: [Object.keys(model.skills || {}).map((id) => ({ id })), (x) => x.id, !!model.has.skills],
});

/**
 * What a backup holds: when it was made and, per kind, how many items are new here and already here, and whether it
 * holds that kind at all (`included`: false means Replace leaves that kind as it is). Writes nothing.
 */
async function inspect(buffer) {
  const model = await parse(buffer);
  const have = here();
  const items = {};
  for (const [kind, [list, key, included]] of Object.entries(itemsOf(model))) {
    const existing = list.filter((x) => have[kind].has(key(x))).length;
    items[kind] = { total: list.length, new: list.length - existing, existing, included };
  }
  const t = Date.parse(model.manifest.createdAt);
  return { format: model.manifest.format, version: String(model.manifest.version || ''), createdAt: Number.isFinite(t) ? new Date(t).toISOString() : null, items, deletedChats: model.trashed.length };
}

// ---------- restoring ----------

const newer = (a, b) => (Number(a?.updatedAt) || 0) > (Number(b?.updatedAt) || 0);
const paused = (s) => ({ ...s, enabled: false });

// A copy of an Azure DevOps record from a backup, saved beside the current one (which is never overwritten). Nothing is
// written when a file with the same text is already there; otherwise the first free name ("… 2", "… 3").
function keepBeside(base, text, touch) {
  if (!text || !text.trim()) return null;
  const nameAt = (n) => `${base}${n > 1 ? ` ${n}` : ''}.jsonl`;
  let free = null;
  for (let n = 1; n < 1000; n++) {
    const t = readText(abs(nameAt(n)));
    if (t === undefined) { free ??= n; if (n > 20) break; continue; }
    if (t === text) return null;
  }
  if (free === null) return null;
  touch(nameAt(free));
  store.writeText(abs(nameAt(free)), text);
  return nameAt(free);
}

// What one restore did to files the automatic copy doesn't hold, so a failed restore can be undone exactly:
// `written` every file it wrote (or created), `moved` every file it set aside ([from, to]).
const newJournal = (held) => ({ held, written: new Set(), moved: [], asideDir: null });

function setAside(journal, rel) {
  if (!journal.asideDir) {
    let dir = path.join(BACKUP_DIR, `set-aside-${stamp()}`);
    for (let n = 2; fs.existsSync(dir); n++) dir = path.join(BACKUP_DIR, `set-aside-${stamp()}-${n}`);
    journal.asideDir = dir;
  }
  const to = path.join(journal.asideDir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(abs(rel), to);
  journal.moved.push([abs(rel), to]);
}

// Writes `model` into the data folder (Add or Replace). Synchronous on purpose: nothing else (a reply, a schedule) can
// run in between. Before each write, a file here that the automatic copy doesn't hold is set aside, never overwritten.
function write(model, mode, journal) {
  const result = { added: {}, updated: {}, kept: {} };
  const tally = (bucket, kind) => { result[bucket][kind] = (result[bucket][kind] || 0) + 1; };
  const touch = (rel) => journal.written.add(rel);
  const prepare = (rel) => { touch(rel); if (!journal.held.has(rel) && fs.existsSync(abs(rel))) setAside(journal, rel); };
  // A file Replace removes: deleted when the automatic copy holds it, set aside otherwise.
  const drop = (rel) => { if (!fs.existsSync(abs(rel))) return; if (journal.held.has(rel)) fs.rmSync(abs(rel), { force: true }); else setAside(journal, rel); };
  const sweep = (dir, re, keep) => { for (const f of files(abs(dir), re)) if (!keep.has(`${dir}/${f}`)) drop(`${dir}/${f}`); };
  const takenBuiltins = { agents: [], recipes: [], prompts: [] };
  if (mode === 'replace') {
    const incoming = relsOf(model);
    // A kind the backup doesn't hold at all is left as it is (see parse: `has`).
    if (model.has.agents) sweep('agents', /\.json$/, incoming);
    if (model.has.chats) sweep('conversations', /\.json$/, incoming);
    if (model.has.trashed) sweep('trash/conversations', /\.(json|old)$/, incoming);
    if (model.has.runs) sweep('runs', /\.(json|audit\.jsonl)$/, incoming);
    for (const a of model.agents) prepare(`agents/${store.safeId(a.id)}.json`);
    store.assistants.put(model.agents);
    for (const name of LISTS) {
      if (model.lists[name] === undefined) continue; // a backup without the list leaves it as it is
      prepare(`${name}.json`);
      col(name).replace(name === 'schedules' ? model.lists[name].map(paused) : model.lists[name]);
    }
    for (const [name, key] of Object.entries(REMOVED)) if (model.removed[name] !== undefined) { prepare(`${name}.removed.json`); store[key].setRemoved(model.removed[name]); }
    for (const c of model.chats) { prepare(`conversations/${store.safeId(c.id)}.json`); store.conversations.save(c, { touch: false }); }
    for (const c of model.trashed) { prepare(`trash/conversations/${store.safeId(c.id)}.json`); store.conversations.putTrashed(c); }
    for (const r of model.runs) { prepare(`runs/${store.safeId(r.id)}.json`); store.runs.put(r); }
    for (const [id, t] of Object.entries(model.audits)) { const rel = `runs/${store.safeId(id)}.audit.jsonl`; prepare(rel); store.writeText(abs(rel), t); }
    if (model.settings !== undefined) { prepare('settings.json'); store.settings.replace(model.settings); }
    if (model.builtins !== undefined) { prepare('builtins.json'); store.builtins.set(model.builtins); }
    const c = counts(model);
    const has = { chats: model.has.chats, agents: model.has.agents, runs: model.has.runs, guidedTasks: !!model.lists.recipes, prompts: !!model.lists.prompts, workflows: !!model.lists.pipelines, schedules: !!model.lists.schedules };
    for (const kind of Object.keys(has)) if (has[kind]) result.added[kind] = c[kind];
  } else {
    // Add: an item whose id is not here is added; one that is here is kept, unless the backup's copy is newer.
    const take = (kind, incoming, current) => { if (!current) { tally('added', kind); return true; } if (newer(incoming, current)) { tally('updated', kind); return true; } tally('kept', kind); return false; };
    const agents = model.agents.filter((a) => take('agents', a, store.assistants.get(a.id)));
    for (const a of agents) prepare(`agents/${store.safeId(a.id)}.json`);
    store.assistants.put(agents);
    takenBuiltins.agents = agents.map((a) => a.id);
    for (const [name, kind] of [['recipes', 'guidedTasks'], ['prompts', 'prompts'], ['pipelines', 'workflows'], ['schedules', 'schedules'], ['onboarding', 'onboarding'], ['onboarding-paths', 'readingPaths']]) {
      const items = model.lists[name];
      if (!items) continue;
      const cur = new Map(col(name).all().map((x) => [x.id, x]));
      const taken = items.filter((x) => take(kind, x, cur.get(x.id)));
      // The store adds to the list it reads strictly (a list it can't read fails the restore), so nothing is set aside.
      if (taken.length) { touch(`${name}.json`); col(name).put(name === 'schedules' ? taken.map(paused) : taken); }
      if (BUILTIN_KINDS[name]) takenBuiltins[name] = taken.map((x) => x.id);
    }
    const trashed = new Set(store.conversations.trashedIds());
    for (const c of model.chats) {
      const id = store.safeId(c.id);
      if (trashed.has(id)) { tally('kept', 'chats'); continue; } // deleted here: it stays in Deleted chats
      if (!take('chats', c, store.conversations.exists(id) ? (store.conversations.get(id) || {}) : null)) continue;
      prepare(`conversations/${id}.json`);
      store.conversations.save(c, { touch: false });
    }
    const live = new Set(store.conversations.ids());
    for (const c of model.trashed) {
      const id = store.safeId(c.id);
      if (live.has(id) || trashed.has(id)) continue;
      prepare(`trash/conversations/${id}.json`);
      store.conversations.putTrashed(c);
      tally('added', 'deletedChats');
    }
    for (const r of model.runs) {
      const id = store.safeId(r.id);
      if (!take('runs', r, store.runs.exists(id) ? (store.runs.get(id) || {}) : null)) continue;
      prepare(`runs/${id}.json`);
      store.runs.put(r);
      const audit = model.audits[id];
      if (audit === undefined) continue;
      const rel = `runs/${id}.audit.jsonl`;
      // The record is only ever added to: keep every line here and add the backup's lines that are not. A record here
      // that isn't valid (so not in the automatic copy) is set aside and the backup's is used.
      const cur = journal.held.has(rel) ? readText(abs(rel)) : undefined;
      prepare(rel);
      if (cur === undefined) { store.writeText(abs(rel), audit); continue; }
      const have = new Set(cur.split('\n').filter((l) => l.trim()));
      const extra = audit.split('\n').filter((l) => l.trim() && !have.has(l));
      if (extra.length) store.writeText(abs(rel), `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${extra.join('\n')}\n`);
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
    if (changed) { prepare('builtins.json'); store.builtins.set(rec); }
  }
  // The person's own skills, file by file. Replace: the skills here go (each file the automatic copy holds is deleted,
  // any other set aside) and the backup's are written. Add: a skill whose id is here is kept as it is.
  const putSkill = (id, files) => {
    for (const [rel, bytes] of Object.entries(files)) {
      const r = `skills/${id}/${rel}`;
      prepare(r);
      fs.mkdirSync(path.dirname(abs(r)), { recursive: true });
      store.writeText(abs(r), bytes);
    }
  };
  if (model.has?.skills || Object.keys(model.skills || {}).length) {
    const current = skillsHere();
    if (mode === 'replace' && model.has.skills) {
      for (const [id, files] of Object.entries(current)) {
        for (const rel of Object.keys(files)) drop(`skills/${id}/${rel}`);
        removeEmptyFolders(abs(`skills/${id}`));
      }
      for (const [id, files] of Object.entries(model.skills)) putSkill(id, files);
      result.added.skills = Object.keys(model.skills).length;
    } else if (mode !== 'replace') {
      for (const [id, files] of Object.entries(model.skills || {})) {
        if (current[id] || fs.existsSync(abs(`skills/${id}`))) { tally('kept', 'skills'); continue; }
        putSkill(id, files); tally('added', 'skills');
      }
    }
    userSkills.clearCache();
  }
  // The Azure DevOps record here is never overwritten: the backup's is saved beside it.
  result.records = [];
  const t = Date.parse(model.manifest?.createdAt);
  const saved = keepBeside(`ado-audit (from backup ${localDate(Number.isFinite(t) ? new Date(t) : new Date())})`, model.adoAudit, touch);
  if (saved) result.records.push(saved);
  for (const [name, text] of Object.entries(model.adoAuditCopies || {})) {
    const r = keepBeside(name.replace(/( \d{1,3})?\.jsonl$/, ''), text, touch);
    if (r) result.records.push(r);
  }
  if (journal.asideDir) result.setAside = journal.asideDir;
  return result;
}

// Removes a skill folder's empty folders, deepest first; anything still in it (a link, a file Lumen didn't list) stays.
function removeEmptyFolders(dir) {
  let entries;
  try { if (fs.lstatSync(dir).isSymbolicLink()) return; entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) if (e.isDirectory() && !e.isSymbolicLink()) removeEmptyFolders(path.join(dir, e.name));
  try { fs.rmdirSync(dir); } catch { /* not empty */ }
}

// Puts back what was here after a failed restore: every file the automatic copy holds is written again as it was
// (schedules as they were), every other file the restore wrote is removed, and every file it set aside goes back.
function rollback(before, journal) {
  const m = before.model;
  store.assistants.put(m.agents);
  for (const name of LISTS) if (m.lists[name] !== undefined) col(name).replace(m.rawLists?.[name] || m.lists[name]);
  for (const [name, key] of Object.entries(REMOVED)) if (m.removed[name] !== undefined) store[key].setRemoved(m.removed[name]);
  for (const c of m.chats) store.conversations.save(c, { touch: false });
  for (const c of m.trashed) store.conversations.putTrashed(c);
  for (const r of m.runs) store.runs.put(r);
  for (const [id, t] of Object.entries(m.audits)) store.writeText(abs(`runs/${store.safeId(id)}.audit.jsonl`), t);
  if (m.settings !== undefined) store.settings.replace(m.settings);
  if (m.builtins !== undefined) store.builtins.set(m.builtins);
  for (const [id, files] of Object.entries(m.skills || {})) for (const [rel, bytes] of Object.entries(files)) { const r = abs(`skills/${id}/${rel}`); fs.mkdirSync(path.dirname(r), { recursive: true }); store.writeText(r, bytes); }
  for (const rel of journal.written) if (!journal.held.has(rel)) fs.rmSync(abs(rel), { force: true });
  for (const [from, to] of [...journal.moved].reverse()) {
    fs.rmSync(from, { force: true });
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.renameSync(to, from);
  }
  if (journal.asideDir) fs.rmSync(journal.asideDir, { recursive: true, force: true });
}

/**
 * Restores a backup. `mode`: 'add' (adds what is not here; nothing here is removed; settings unchanged) or 'replace'
 * (Lumen matches the backup, for every kind the backup holds). Restored schedules are paused. First an automatic backup
 * of what is here is saved; if the restore fails partway, what was here is put back exactly. `busy()` is asked once more
 * just before anything is written.
 */
async function apply(buffer, mode, { busy = () => false } = {}) {
  if (!['add', 'replace'].includes(mode)) throw refuse('Choose Add to what\'s here or Replace what\'s here.');
  const model = await parse(buffer);
  // The team library folder in the backup's settings gets the same checks as one chosen in Settings (intent 80); one
  // that fails them is left out, so the restored settings have no team library.
  if (mode === 'replace' && isObject(model.settings) && 'teamLibrary' in model.settings) {
    const folder = model.settings.teamLibrary;
    const same = typeof folder === 'string' && folder === String(store.settings.get().teamLibrary || '');
    if (typeof folder !== 'string' || (folder && !same && await require('./team-library').folderProblem(folder, model.settings))) delete model.settings.teamLibrary;
  }
  let before;
  try { before = await snapshot('before-restore'); } catch (e) { throw Object.assign(refuse(`Lumen couldn't save a copy of what's here first, so nothing was restored. (${e.message})`, 500), { cause: e }); }
  if (busy()) throw refuse('Wait for replies to finish, then try again.', 409);
  const journal = newJournal(relsOf(before.model));
  let result;
  try { result = write(model, mode, journal); } catch (e) {
    try { rollback(before, journal); } catch (e2) {
      console.error('Lumen could not put things back after a failed restore:', e2);
      const aside = journal.asideDir ? ` Files it couldn't read are in ${journal.asideDir}.` : '';
      throw Object.assign(refuse(`Lumen couldn't finish the restore or put everything back as it was. A copy of what was here is saved as ${before.file}: choose Restore from a backup and pick it.${aside}`, 500), { cause: e });
    }
    console.error('A restore failed and was undone:', e);
    throw Object.assign(refuse(`Lumen couldn't finish the restore, so it put everything back as it was. (${e.message})`, 500), { cause: e });
  }
  require('./team-library').refresh().catch(() => {}); // the restored settings may name another team library
  const t = Date.parse(model.manifest.createdAt);
  return { mode, ...result, createdAt: Number.isFinite(t) ? new Date(t).toISOString() : null, saved: before.file, message: describe(mode, result, Number.isFinite(t) ? t : null, before.file) };
}

const LABELS = { chats: ['chat', 'chats'], deletedChats: ['deleted chat', 'deleted chats'], agents: ['agent', 'agents'], guidedTasks: ['guided task', 'guided tasks'], prompts: ['prompt', 'prompts'], workflows: ['workflow', 'workflows'], runs: ['workflow run', 'workflow runs'], schedules: ['schedule', 'schedules'], onboarding: ['New here? progress record', 'New here? progress records'], readingPaths: ['reading path', 'reading paths'], skills: ['skill of yours', 'skills of yours'] };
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
  if (result.setAside) out.push(`Files Lumen couldn't read were moved to ${result.setAside}.`);
  out.push(`A copy of what was here before is saved as ${savedFile}.`);
  return out.join(' ');
}

module.exports = { FORMAT, LIMITS, BACKUP_DIR, DEVICE, entryKind, isObject, collect, build, parse, inspect, apply, autoBackup, fileName, describe };
