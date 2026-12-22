// A shared team library (intent 80): agents, guided tasks and prompts kept in one folder that everyone's Lumen reads,
// typically a OneDrive or SharePoint folder synced to each computer. The folder is the whole mechanism: no server, no
// sign-in; who can read it or add to it is decided by the folder's own sharing.
//
//   <folder>/agents/<name>.json   one agent per file      (listed by GET /api/assistants)
//   <folder>/tasks/<name>.json    one guided task per file (GET /api/recipes)
//   <folder>/prompts/<name>.json  one prompt per file      (GET /api/prompts)
//   <folder>/skills/<name>/       one skill per folder     (copied by lib/team-skills.js, listed by lib/skills.js)
//
// Every file was written by someone else, so nothing in it is trusted. A file is read only when it really is inside the
// folder (links and junctions are followed and checked), it is at most 256 KB, and it is cleaned down to the fields its
// kind uses (anything else is dropped). An item never brings its own file access (a chat with a shared agent starts at
// the person's default access), never runs in Microsoft Foundry, and keeps only the skills this install has (never a my-
// skill, which would be the reader's own). Shared
// guided tasks can't be scheduled (lib/server/routes/schedules.js finds only the person's own). Nothing is ever run.
//
// The folder is read in the background (at start, every few minutes, on Refresh); the lists use the last good read, so
// a folder that can't be reached (offline, not synced yet) never holds anything up. Every look at the folder has a time
// limit. Lumen writes into the folder only for Share with my team.
//
//   read(folder)                  { ok, folder, readAt, items, skipped } or { ok: false, error }; never throws
//   refresh()                     reads the folder in Settings again; resolves to status()
//   status()                      what Settings shows
//   items(kind) / find(kind, id)  the shared items of one kind ('assistants', 'recipes', 'prompts')
//   agent(id)                     one of the person's agents, else a shared one: the one lookup for a chat
//   share(kind, item, opts)       writes one of the person's items into the folder
//   start() / stop()              the background reads
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const skills = require('./skills');
const teamSkills = require('./team-skills');
const { cleanItem } = require('./clean-item');
const { DEVICE, isObject } = require('./backup');
const { folderExists, inside, isDriveRoot, samePath, WHOLE_DRIVE } = require('./server/workspace');

const PREFIX = 'team-';
// Folder in the library for each kind, and the words Settings uses for it.
const KINDS = { assistants: 'agents', recipes: 'tasks', prompts: 'prompts' };
const NOUNS = { assistants: 'agents', recipes: 'guided tasks', prompts: 'prompts' };
// Mutable only so tests can try the limits quickly.
const LIMITS = { bytes: 256 * 1024, items: 300, opMs: 5000, readMs: 60000, everyMs: 5 * 60 * 1000 };
// A file name Lumen reads: what store.safeId leaves of an id (letters, digits, dashes), so the item's id, "team-<name>",
// is at most 80 characters (cleanItem). Other .json files are named in Settings; files of other types are left alone.
const NAME = /^[A-Za-z0-9-]{1,75}\.json$/;

const empty = () => ({ assistants: [], recipes: [], prompts: [] });
const timeout = () => Object.assign(new Error('The team library took too long to answer.'), { code: 'ETIMEDOUT' });
// The same folder however it is written (letter case only off Windows).
const keyOf = (p) => { const abs = path.resolve(String(p)); return process.platform === 'win32' ? abs.toLowerCase() : abs; };
// Looks at a library folder that ran out of time and haven't answered yet, by folder. Each one keeps one of Node's few
// background threads busy for as long as the share takes (as folderExists in lib/server/workspace.js explains), so while
// one is still out nothing new is started on that folder: reads and shares answer "can't be reached" at once.
const hung = new Map(); // folder key -> the look still out
const stuck = (folder) => hung.has(keyOf(folder));
// True while a look at `folder` or anything inside it is still out.
const stuckUnder = (folder) => { const k = keyOf(folder); return [...hung.keys()].some((h) => h === k || h.startsWith(k + path.sep)); };
// A look at `folder` that doesn't answer in time counts as failed. (The look itself carries on in the background, and is
// remembered in `hung` until it answers.)
function limit(promise, folder, ms = LIMITS.opMs) {
  let timer;
  const key = keyOf(folder);
  return Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      if (!hung.has(key)) { hung.set(key, promise); const done = () => { if (hung.get(key) === promise) hung.delete(key); }; promise.then(done, done); }
      reject(timeout());
    }, ms);
    timer.unref?.();
  })]).finally(() => clearTimeout(timer));
}

// ---------- cleaning one file ----------

const str = (v, max = 100000) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const oneLine = (v, max) => { const s = str(v, max * 2); return s === undefined ? undefined : s.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); };
const strings = (v, max = 20) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max) : undefined);
// Only these fields are kept, so a file can't bring settings an item of that kind never has (file access, Microsoft
// Foundry, built-in marks, tools).
const TEXT = {
  assistants: { name: 200, emoji: 20, color: 30, tagline: 400, description: 2000, category: 80, instructions: 0, attachHint: 400 },
  recipes: { name: 200, emoji: 20, category: 80, description: 2000, assistantId: 80, template: 0 },
  prompts: { title: 200, text: 0, topic: 80, group: 80, agentId: 80 },
};
const RESERVED = new Set(['all', 'scheduled', 'shared', 'microsoft foundry', 'my agents']);
const NEEDS = { assistants: 'name', recipes: 'template', prompts: 'text' };
const FIELD_TYPES = new Set(['text', 'textarea', 'select', 'file']);
function cleanFields(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((f) => isObject(f) && typeof f.key === 'string' && /^\w{1,40}$/.test(f.key)).slice(0, 40).map((f) => {
    const out = { key: f.key, label: oneLine(f.label, 200) || f.key };
    if (FIELD_TYPES.has(f.type)) out.type = f.type;
    for (const k of ['accept', 'placeholder', 'default']) if (typeof f[k] === 'string') out[k] = oneLine(f[k], 400);
    if (typeof f.optional === 'boolean') out.optional = f.optional;
    const options = strings(f.options, 50); if (options) out.options = options.map((o) => oneLine(o, 200));
    return out;
  });
}
/**
 * One shared item as Lumen lists it, from the parsed file `v` named `<base>.json` in the folder for `kind`; null when
 * it isn't an item of that kind. `knownSkills`: the skill ids this install has.
 */
function cleanShared(kind, v, base, knownSkills = new Set()) {
  if (!isObject(v) || !NAME.test(`${base}.json`)) return null;
  const out = { id: `${PREFIX}${base}` };
  for (const [k, max] of Object.entries(TEXT[kind])) { const s = max ? oneLine(v[k], max) : str(v[k]); if (s !== undefined) out[k] = s; }
  if (!out[NEEDS[kind]] || !String(out[NEEDS[kind]]).trim()) return null;
  if (kind === 'assistants') {
    const starters = strings(v.starters, 10); if (starters) out.starters = starters.map((s) => oneLine(s, 400)).filter(Boolean);
    // A my- id in a shared file would name the reader's own private skill of that name, never the sharer's: dropped.
    out.skills = (strings(v.skills, 50) || []).filter((id) => !/^my-/.test(id) && knownSkills.has(id));
    if (!out.name) return null;
  }
  if (kind === 'recipes') { out.fields = cleanFields(v.fields); if (!out.name) return null; }
  if (kind === 'prompts' && !out.title) out.title = out.text.slice(0, 60);
  // A category named like one of the pages' own tabs would be confused with it: the item is listed without one.
  if (out.category && RESERVED.has(out.category.toLowerCase())) delete out.category;
  const by = oneLine(v.sharedBy, 80); if (by) out.sharedBy = by;
  const at = typeof v.sharedAt === 'string' || typeof v.sharedAt === 'number' ? new Date(v.sharedAt) : null;
  if (at && !Number.isNaN(at.getTime())) out.sharedAt = at.toISOString();
  const item = cleanItem(out);
  if (!item) return null;
  item.shared = true;
  return item;
}

// ---------- reading the folder ----------

const REASONS = {
  name: "has a name Lumen can't use (letters, numbers and dashes only)",
  large: 'is larger than 256 KB',
  outside: 'leads outside the team library',
  unreadable: "couldn't be opened",
  format: "isn't in the format Lumen saves",
};
const tooMany = (kind) => `would make more than ${LIMITS.items} shared ${NOUNS[kind]}`;

/**
 * Reads every shared item in `folder`. Never throws: a folder that can't be reached gives { ok: false, error }. When
 * `folder` is the one in Settings, its skills are read first into the local copies (lib/team-skills.js), under their
 * own time budget: they never fail the read, and a shared agent's team skills then count as known.
 */
async function read(folder) {
  if (!folder) return { ok: true, folder: '', readAt: Date.now(), items: empty(), skipped: [], notes: [] };
  let deadline = Date.now() + LIMITS.readMs;
  const look = (start) => { if (Date.now() > deadline || stuck(folder)) throw timeout(); return limit(start(), folder); };
  try {
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || isDriveRoot(folder)) return { ok: false, folder, error: 'missing' };
    if (stuck(folder)) return { ok: false, folder, error: 'slow' }; // an earlier look is still out: start nothing new
    let root;
    try { root = await look(() => fs.promises.realpath(folder)); if (!(await look(() => fs.promises.stat(root))).isDirectory()) throw new Error('not a folder'); }
    catch (e) { return { ok: false, folder, error: e.code === 'ETIMEDOUT' ? 'slow' : 'missing' }; }
    // A skill folder's looks are limited by that folder (`at`), so one that hangs (OneDrive fetching a large file)
    // holds up only the skills, not the agents, tasks and prompts. While any skill's look is still out (from this read or
    // an earlier one), no other skill is looked at: each look left hanging keeps one of Node's few background threads.
    const skillLook = (start, { at = folder, ms } = {}) => {
      if (stuck(folder) || (!samePath(at, folder) && (stuckUnder(root) || stuckUnder(folder)))) throw timeout();
      return limit(start(), at, ms);
    };
    const fromSkills = await teamSkills.sync(root, { look: skillLook, folder, current: () => samePath(currentFolder(), folder) });
    deadline = Date.now() + LIMITS.readMs;
    const known = new Set(skills.all().map((s) => s.id));
    const items = empty(), skipped = [...fromSkills.skipped];
    for (const [kind, sub] of Object.entries(KINDS)) {
      let names;
      try { names = await look(() => fs.promises.readdir(path.join(root, sub))); }
      catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue; return { ok: false, folder, error: e.code === 'ETIMEDOUT' ? 'slow' : 'missing' }; }
      for (const name of names.filter((n) => /\.json$/i.test(n) && !n.startsWith('.')).sort()) {
        const rel = `${sub}/${name}`;
        const skip = (why) => skipped.push({ file: rel, why });
        if (!NAME.test(name) || DEVICE.test(name.slice(0, -5))) { skip(REASONS.name); continue; }
        if (items[kind].length >= LIMITS.items) { skip(tooMany(kind)); continue; }
        let text;
        try {
          const real = await look(() => fs.promises.realpath(path.join(root, sub, name)));
          if (!inside(real, root)) { skip(REASONS.outside); continue; }
          const st = await look(() => fs.promises.stat(real));
          if (!st.isFile()) { skip(REASONS.unreadable); continue; }
          if (st.size > LIMITS.bytes) { skip(REASONS.large); continue; }
          const buf = await look(() => fs.promises.readFile(real));
          if (buf.length > LIMITS.bytes) { skip(REASONS.large); continue; }
          text = buf.toString('utf8').replace(/^﻿/, '');
        } catch (e) {
          if (e.code === 'ETIMEDOUT') return { ok: false, folder, error: 'slow' }; // keep the last good read instead of half of one
          skip(REASONS.unreadable); continue;
        }
        let v;
        try { v = JSON.parse(text); } catch { skip(REASONS.format); continue; }
        const item = cleanShared(kind, v, name.slice(0, -5), known);
        if (!item) { skip(REASONS.format); continue; }
        items[kind].push(item);
      }
    }
    // A shared task or prompt names the agent it was made for by that person's id. When this install has no agent with
    // that id but the library shares it, use the shared one.
    const mine = new Set(store.assistants.all().map((a) => a.id));
    const sharedAgent = (id) => (id && !mine.has(id) && items.assistants.some((a) => a.id === `${PREFIX}${store.safeId(id)}`) ? `${PREFIX}${store.safeId(id)}` : id);
    for (const r of items.recipes) if (r.assistantId) r.assistantId = sharedAgent(r.assistantId);
    for (const p of items.prompts) if (p.agentId) p.agentId = sharedAgent(p.agentId);
    return { ok: true, folder, readAt: Date.now(), items, skipped, notes: fromSkills.notes };
  } catch (e) {
    return { ok: false, folder, error: e.code === 'ETIMEDOUT' ? 'slow' : 'missing' };
  }
}

// ---------- the last good read, and status ----------

const currentFolder = () => { const f = store.settings.get().teamLibrary; return typeof f === 'string' ? f.trim() : ''; };
let good = null; // the last read that worked: { folder, readAt, items, skipped }
let checked = null; // the last try: { folder, at, ok }
let inflight = null; // { folder, promise }

const usable = () => { const f = currentFolder(); return f && good && samePath(good.folder, f) ? good : null; };
const items = (kind) => usable()?.items[kind] || [];
const find = (kind, id) => (typeof id === 'string' && id.startsWith(PREFIX) ? items(kind).find((x) => x.id === id) : undefined);
const isShared = (id) => typeof id === 'string' && id.startsWith(PREFIX);
/** One of the person's agents, else a shared one: the lookup a chat uses. A shared agent has no file access of its own. */
const agent = (id) => (typeof id === 'string' && id ? store.assistants.get(id) || find('assistants', id) : undefined);

function status() {
  const folder = currentFolder(), last = usable();
  const tried = checked && folder && samePath(checked.folder, folder) ? checked : null;
  const count = (k) => (last ? last.items[k].length : 0);
  return {
    folder, configured: !!folder, reading: !!inflight,
    reachable: tried ? tried.ok : null, checkedAt: tried?.at || null, readAt: last?.readAt || null,
    counts: { agents: count('assistants'), tasks: count('recipes'), prompts: count('prompts'), skills: folder ? teamSkills.count() : 0 },
    skipped: last ? last.skipped : [], notes: last?.notes || [],
  };
}

/** Reads the folder in Settings again (one read at a time per folder). Resolves to status(). */
function refresh() {
  const folder = currentFolder();
  // The team skills' copies belong to the library they came from: none in Settings, or another one, removes them.
  const from = teamSkills.stateFolder();
  if (!folder || (from && !samePath(from, folder))) teamSkills.clear();
  if (inflight && inflight.folder === folder) return inflight.promise;
  const run = (async () => {
    const r = await read(folder);
    if (currentFolder() !== folder) return; // the folder changed meanwhile: this read is for the old one
    checked = { folder, at: Date.now(), ok: r.ok };
    if (r.ok) good = folder ? r : null;
    else if (good && !samePath(good.folder, folder)) good = null;
  })();
  const promise = run.finally(() => { if (inflight?.promise === promise) inflight = null; }).then(() => status());
  inflight = { folder, promise };
  return promise;
}

let timer = null;
function start() {
  stop();
  refresh().catch(() => {});
  timer = setInterval(() => { refresh().catch(() => {}); }, LIMITS.everyMs);
  timer.unref?.();
}
function stop() { clearInterval(timer); timer = null; }

// ---------- choosing the folder, and sharing ----------

const APP = path.join(__dirname, '..');
const overlap = (a, b) => samePath(a, b) || inside(a, b) || inside(b, a);
// A folder's real place (links and junctions followed), within the time limit; as written when it can't be looked at.
async function realOf(p) { try { return await limit(fs.promises.realpath(p), p); } catch { return path.resolve(p); } }
// Every folder an AI chat may write to: the default notebook and other folders in Settings, and each chat's project
// folder and other folders. `settings`: the settings to judge by (a restore passes the backup's).
function chatFolderList(settings) {
  const list = [settings?.workspace, ...(Array.isArray(settings?.extraFolders) ? settings.extraFolders : [])];
  for (const { id } of store.conversations.list()) {
    const c = store.conversations.get(id);
    if (c) list.push(c.workspace, ...(Array.isArray(c.extraFolders) ? c.extraFolders : []));
  }
  return [...new Set(list.filter((f) => typeof f === 'string' && path.isAbsolute(f)).map((f) => path.resolve(f)))];
}
/**
 * Why `p` can't be the team library ('' when it can). Compared with links and junctions followed: it can't be, hold or
 * sit inside Lumen's own data or app folder, or a folder an AI chat may write to (so a chat can't plant shared items).
 */
async function folderProblem(p, settings = store.settings.get()) {
  if (isDriveRoot(p)) return WHOLE_DRIVE;
  if (typeof p !== 'string' || !path.isAbsolute(p) || !(await folderExists(p))) return "That folder doesn't exist.";
  if (stuck(p)) return "That folder isn't answering right now. Try again when it is available.";
  let real;
  try { real = await limit(fs.promises.realpath(p), p); } catch { return "That folder isn't answering right now. Try again when it is available."; }
  const mine = [path.resolve(p), real];
  const clash = async (folders) => {
    for (const f of folders) { const r = await realOf(f); if (mine.some((m) => overlap(m, f) || overlap(m, r))) return true; }
    return false;
  };
  if (await clash([store.DATA, APP])) return "Choose a folder outside Lumen's own folders.";
  if (await clash(chatFolderList(settings))) return 'Choose a folder that is not your notebook, a chat\'s project folder or one of the other folders Lumen can use, and not inside or around one, so a chat can\'t change the shared items.';
  return '';
}

const ITEM_ONLY = ['customized', 'updateAvailable', 'shared', 'sharedBy', 'sharedAt'];
/**
 * Writes one of the person's items into the folder as <kind folder>/<id>.json, with sharedBy (their name) and sharedAt.
 * When a file for it is there already and `replace` isn't set, nothing is written: { status: 409, exists: { name,
 * sharedBy, sharedAt } } says who shared it. Otherwise { ok, file } or { status, error }.
 */
async function share(kind, item, { replace = false, skills: chosen = [] } = {}) {
  const folder = currentFolder();
  const sub = KINDS[kind];
  if (!sub) return { status: 400, error: 'Choose an agent, guided task or prompt to share.' };
  if (!folder) return { status: 400, error: 'Choose a team library folder in Settings first.' };
  if (!isObject(item) || typeof item.id !== 'string' || isShared(item.id)) return { status: 400, error: 'That item is already in the team library.' };
  if (item.builtin) return { status: 400, error: 'Built-in items are already in everyone\'s Lumen. Share one you made.' };
  const base = store.safeId(item.id);
  if (!NAME.test(`${base}.json`) || DEVICE.test(base)) return { status: 400, error: "That item's id can't be used as a file name." };
  const s = store.settings.get();
  const body = Object.fromEntries(Object.entries(item).filter(([k]) => !ITEM_ONLY.includes(k)));
  const sharedBy = String(s.userName || os.userInfo().username || '').slice(0, 80);
  // The file's text; an agent's skills of yours are written as the team skills they were shared as (`named`: my id ->
  // team id), and any other skill of yours is left out: an agent is never linked by name to someone else's skill.
  const textOf = (named = new Map()) => {
    const out = { ...body, sharedBy, sharedAt: new Date().toISOString() };
    if (kind === 'assistants' && Array.isArray(body.skills)) out.skills = body.skills.map((id) => (named.has(id) ? named.get(id) : id)).filter((id) => typeof id === 'string' && !/^my-/.test(id));
    return JSON.stringify(out, null, 2);
  };
  if (Buffer.byteLength(textOf()) > LIMITS.bytes) return { status: 400, error: 'That item is larger than 256 KB, so it can\'t be shared.' };
  const unreachable = { status: 503, error: "The team library can't be reached right now, so nothing was shared. Try again when the folder is available." };
  if (stuck(folder)) return unreachable; // an earlier look is still out: start nothing new
  const lim = (start) => { if (stuck(folder)) throw timeout(); return limit(start(), folder); };
  let skillResults = [];
  try {
    const root = await lim(() => fs.promises.realpath(folder));
    const dir = path.join(root, sub);
    await lim(() => fs.promises.mkdir(dir, { recursive: true }));
    const realDir = await lim(() => fs.promises.realpath(dir));
    if (!inside(realDir, root)) return { status: 400, error: `The ${sub} folder in the team library leads somewhere else, so nothing was shared.` };
    const file = path.join(realDir, `${base}.json`);
    let there = null;
    try { there = await lim(() => fs.promises.lstat(file)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (there && !there.isFile()) return { status: 400, error: `There is something other than a file at ${sub}/${base}.json in the team library, so nothing was shared.` };
    if (there && !replace) {
      let old = {};
      try { if (there.size <= LIMITS.bytes) old = JSON.parse((await lim(() => fs.promises.readFile(file, 'utf8'))).replace(/^﻿/, '')); } catch (e) { if (e.code === 'ETIMEDOUT') throw e; }
      const at = isObject(old) && old.sharedAt ? new Date(old.sharedAt) : null;
      return { status: 409, exists: { name: oneLine(isObject(old) ? old.name || old.title : '', 200) || '', sharedBy: oneLine(isObject(old) ? old.sharedBy : '', 80) || '', sharedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null } };
    }
    // The agent's own file is clear to write, so now its chosen skills of yours are shared (each one's own answer is
    // reported; one that isn't shared is left out of the agent).
    const named = new Map(), results = [];
    if (kind === 'assistants' && Array.isArray(body.skills)) {
      for (const c of Array.isArray(chosen) ? chosen : []) {
        const id = isObject(c) ? c.id : null;
        if (typeof id !== 'string' || !/^my-/.test(id) || !body.skills.includes(id) || results.some((r) => r.id === id)) continue;
        const r = await teamSkills.shareSkill(id, { replace: isObject(c) && c.replace === true, refresh: false }); // read once below
        if (r.ok) { named.set(id, `team-${id.slice(3)}`); results.push({ id, shared: true }); }
        else results.push({ id, shared: false, ...(r.exists ? { exists: r.exists } : { error: r.error }) });
      }
    }
    const text = textOf(named);
    if (Buffer.byteLength(text) > LIMITS.bytes) return { status: 400, error: 'That item is larger than 256 KB, so it can\'t be shared.' };
    const tmp = path.join(realDir, `.${base}.${process.pid}.${Date.now()}.tmp`);
    await lim(() => fs.promises.writeFile(tmp, text));
    skillResults = results;
    try { await lim(() => fs.promises.rename(tmp, file)); } catch (e) { fs.promises.rm(tmp, { force: true }).catch(() => {}); throw e; }
  } catch (e) {
    if (e.code === 'ETIMEDOUT' || e.code === 'ENOENT') return unreachable;
    return { status: 500, error: `Lumen couldn't write to the team library (${e.code || e.message}), so nothing was shared.` };
  }
  refresh().catch(() => {});
  return { ok: true, file: `${sub}/${base}.json`, ...(kind === 'assistants' ? { skills: skillResults } : {}) };
}

module.exports = { KINDS, LIMITS, PREFIX, agent, cleanShared, currentFolder, find, folderProblem, isShared, items, limit, read, refresh, share, start, status, stop, stuck };
