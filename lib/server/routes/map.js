// Lumen server: The program map of a notebook folder (plan 28): how its IDs refer to each other, each link with the file
// and cell or heading where it is written. Built in code (tools/program-map/), kept in <folder>/.lumen/program-map/.
const fs = require('fs');
const path = require('path');
const { foundFolders, isDriveRoot, resolveWorkspace, samePath, workspaceProblem } = require('../workspace');
const state = require('../state');
const { json, send } = require('../http-util');
const store = require('../../store');
const { sequenceDiff } = require('../lifecycle');
const { rebuild, running } = require('../map-build');
const mapStore = require('../../../tools/program-map/store');
const query = require('../../../tools/program-map/query');
const changes = require('../../../tools/program-map/changes');

// The columns view: lifecycle order first, then any other kind; documents are not shown as items.
const ORDER = ['Requirement', 'Functional design', 'Technical design', 'Story', 'Test case', 'Plan task', 'Risk / issue / action / decision', 'Security control', 'Decision record', 'Work item'];
const MAX_COLUMN = 400;

// The saved map, parsed once per version of the file: the badge asks every minute and the page several times per
// view, and a large notebook's index.json takes a while to parse. Kept for the few most recent folders.
const SAVED_CACHE = 8;
const saved = new Map();
function loadSaved(ws) {
  const file = mapStore.indexPath(ws);
  let st;
  try { st = fs.statSync(file); } catch { saved.delete(file); return null; }
  const hit = saved.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.index;
  const index = mapStore.load(ws);
  saved.delete(file);
  if (index) saved.set(file, { mtimeMs: st.mtimeMs, size: st.size, index });
  while (saved.size > SAVED_CACHE) saved.delete(saved.keys().next().value);
  return index;
}

// The saved map, or a fresh one when there is none (or it is from another version); waits for a build in progress.
async function current(ws) {
  const going = running(ws);
  if (going) return (await going).index;
  return loadSaved(ws) || (await rebuild(ws)).index;
}

// Kind and title of every item a set of links names, so the page can group and label them.
function about(index, edges) {
  const out = {};
  for (const e of edges) for (const id of [e.from, e.to]) {
    const n = index.nodes[id];
    if (n && !out[id]) out[id] = { kind: n.kind, title: n.title };
  }
  return out;
}

// Compact data for the columns view: up to 400 items per kind, and links as pairs of positions in the columns read in order.
function columns(index) {
  const byKind = new Map();
  for (const n of Object.values(index.nodes || {})) {
    if (n.family === 'DOC') continue;
    if (!byKind.has(n.kind)) byKind.set(n.kind, []);
    byKind.get(n.kind).push(n);
  }
  const kinds = [...ORDER.filter((k) => byKind.has(k)), ...[...byKind.keys()].filter((k) => !ORDER.includes(k)).sort()];
  const pos = new Map();
  const cols = kinds.map((kind) => {
    const all = byKind.get(kind).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    const shown = all.slice(0, MAX_COLUMN);
    for (const n of shown) pos.set(n.id, pos.size);
    return { kind, nodes: shown.map((n) => ({ id: n.id, title: n.title })), more: all.length - shown.length };
  });
  const seen = new Set(), edges = [];
  for (const e of index.edges || []) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (a === undefined || b === undefined || a === b || seen.has(`${a}>${b}`)) continue;
    seen.add(`${a}>${b}`);
    edges.push([a, b]);
  }
  return { columns: cols, edges };
}

// "Possibly out of date" (plan 29): the links whose cited item changed since they were last checked, grouped by that item,
// each group with the line-by-line comparison the "See changes" table shows (Line n, added / removed / changed).
const MAX_KEYS = 500;
const lines = (text) => String(text ?? '').split('\n');
function staleGroups(ws, index) {
  const groups = changes.staleGroups(index, changes.staleLinks(index, changes.loadChecks(ws), changes.readChanges(ws)));
  for (const g of groups) {
    const { oldBody, newBody } = g.source;
    g.source.diff = oldBody == null ? null : sequenceDiff(lines(oldBody), newBody == null ? [] : lines(newBody)).map((r) => ({ cell: `Line ${r.n}`, change: r.change, before: r.before, after: r.after }));
  }
  return groups;
}
// The count for the rail badge: from the saved map only, so asking never starts a build.
function staleCount(ws) {
  const index = loadSaved(ws);
  return index ? changes.staleLinks(index, changes.loadChecks(ws), changes.readChanges(ws)).length : 0;
}

// The folder a request maps. No folder named: the default notebook (or the server's choice when Settings names none or
// it can't be found), as before. A folder named (the page's own choice, which can be any folder): it must be a folder
// that exists, never a whole drive, checked as other project folders are (workspaceProblem); one that can't be used is
// refused with a plain message, never swapped for another folder, so the page never shows a project it didn't ask for.
async function mapFolder(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { ws: await resolveWorkspace(raw) };
  if (isDriveRoot(raw)) return { error: "The program map can't show a whole drive. Choose a folder in it." };
  if (!path.isAbsolute(raw) || (await workspaceProblem(raw))) return { error: `Lumen can't find the folder ${raw}. It may have been moved or renamed, or be on a drive or network share that isn't connected.` };
  return { ws: raw };
}
const refuse = (res, error) => send(res, 400, { error, folderProblem: true });

// The folders the page offers under "Change folder…": the folders of the most recent chats (newest first, with the
// latest chat's title) and the other folders from Settings, without the default notebook or a folder twice, and only
// those that can be found now. Only the 30 newest chats are opened, so a long chat list stays quick.
const RECENT_CHATS = 30, MAX_OFFERED = 12;
async function offeredFolders() {
  const settings = store.settings.get();
  const notebook = await resolveWorkspace(settings.workspace);
  const out = [];
  const add = (p, from, chat) => {
    if (typeof p !== 'string' || !p || !path.isAbsolute(p) || isDriveRoot(p)) return;
    if (samePath(p, notebook) || out.some((f) => samePath(f.path, p))) return;
    out.push({ path: p, from, ...(chat ? { chat } : {}) });
  };
  try {
    for (const c of store.conversations.list().slice(0, RECENT_CHATS)) {
      let conv = null;
      try { conv = store.conversations.get(c.id); } catch { /* a damaged chat file is skipped */ }
      add(conv?.workspace, 'chat', String(c.title || '').slice(0, 60));
    }
  } catch { /* no chats */ }
  for (const p of Array.isArray(settings.extraFolders) ? settings.extraFolders : []) add(p, 'other');
  const found = await foundFolders(out.map((f) => f.path));
  return { notebook, folders: out.filter((f) => found(f.path)).slice(0, MAX_OFFERED) };
}

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, m }) {
  if (resource !== 'map') return;
  if (rid === 'checked' && m === 'POST') {
    // A person's click (Still correct, Mark all as checked). Apply records "applied" itself (file-decisions.js); the AI
    // never records anything.
    const body = await json(req);
    if (body.how !== 'reviewed') return send(res, 400, { error: 'Only a person can mark a link as checked here.' });
    if (!Array.isArray(body.keys) || !body.keys.length || body.keys.length > MAX_KEYS || body.keys.some((k) => typeof k !== 'string')) return send(res, 400, { error: 'Say which links to mark as checked.' });
    const { ws, error } = await mapFolder(body.workspace);
    if (error) return refuse(res, error);
    const going = running(ws);
    if (going) await going;
    const index = loadSaved(ws);
    if (!index) return send(res, 409, { error: 'Check the folder again first.' });
    changes.markChecked(ws, body.keys, { by: String(store.settings.get().userName || '').trim() || null, how: 'reviewed', index });
    const links = new Set((index.edges || []).map((e) => changes.linkKey(e.from, e.to)));
    return send(res, 200, { ok: true, count: new Set(body.keys.filter((k) => links.has(k))).size });
  }
  if (rid === 'folders' && m === 'GET') return send(res, 200, await offeredFolders());
  // The rail badge counts the default notebook and never shows an error: a folder that can't be used (checked as the
  // other routes check it) counts the default notebook instead.
  if (rid === 'stale' && action === 'count' && m === 'GET') {
    const asked = await mapFolder(url.searchParams.get('workspace'));
    return send(res, 200, { count: staleCount(asked.error ? await resolveWorkspace('') : asked.ws) });
  }
  const { ws, error } = await mapFolder(url.searchParams.get('workspace'));
  if (error) return refuse(res, error);
  const id = url.searchParams.get('id') || '';
  if (!rid && m === 'GET') return send(res, 200, { workspace: ws, ...query.summary(await current(ws)) });
  if (rid === 'build' && m === 'POST') {
    const r = await rebuild(ws);
    // A folder shown on the page is kept up to date by the ten-minute check too, while Lumen runs (map-watch.js), unless
    // it is so large that the walk stopped early: checking that every ten minutes would cost more than it tells.
    if (!r.index.capped?.stopped) { try { state.mapWatch?.viewed?.(ws); } catch { /* never part of the answer */ } }
    return send(res, 200, { workspace: ws, ...query.summary(r.index), changed: r.changed, removed: r.removed, errors: r.errors });
  }
  if (rid === 'node' && m === 'GET') {
    const index = await current(ws);
    const r = query.lookup(index, id);
    return send(res, 200, { workspace: ws, ...r, about: about(index, [...r.citedBy, ...r.cites]) });
  }
  if (rid === 'ripple' && m === 'GET') {
    const depth = query.clampDepth(url.searchParams.get('depth'));
    const dir = url.searchParams.get('dir') === 'up' ? 'up' : 'down';
    return send(res, 200, { workspace: ws, ...query.ripple(await current(ws), id, { direction: dir, maxDepth: depth }) });
  }
  if (rid === 'findings' && m === 'GET') {
    const index = await current(ws);
    const unread = Object.entries(index.files || {}).filter(([, f]) => f.error).map(([file, f]) => ({ file, message: f.error }));
    return send(res, 200, { workspace: ws, ...query.findings(index), unread });
  }
  if (rid === 'columns' && m === 'GET') return send(res, 200, { workspace: ws, ...columns(await current(ws)) });
  if (rid === 'stale' && !action && m === 'GET') return send(res, 200, { workspace: ws, groups: staleGroups(ws, await current(ws)) });
  if (rid === 'changes' && m === 'GET') return send(res, 200, { workspace: ws, changes: changes.readChanges(ws, id ? { id } : {}) });
};
