// Lumen server: The program map of a notebook folder (plan 28): how its IDs refer to each other, each link with the file
// and cell or heading where it is written. Built in code (tools/program-map/), kept in <folder>/.lumen/program-map/.
const path = require('path');
const { resolveWorkspace } = require('../workspace');
const { send } = require('../http-util');
const programMap = require('../../../tools/program-map/build');
const mapStore = require('../../../tools/program-map/store');
const query = require('../../../tools/program-map/query');

// The columns view: lifecycle order first, then any other kind; documents are not shown as items.
const ORDER = ['Requirement', 'Functional design', 'Technical design', 'Story', 'Test case', 'Plan task', 'Risk / issue / action / decision', 'Security control', 'Decision record', 'Work item'];
const MAX_COLUMN = 400;

// One build per folder at a time: a second request waits for the first one's promise.
const building = new Map();
const keyOf = (ws) => (process.platform === 'win32' ? path.resolve(ws).toLowerCase() : path.resolve(ws));
function rebuild(ws) {
  const k = keyOf(ws);
  if (!building.has(k)) building.set(k, programMap.refresh(ws).finally(() => building.delete(k)));
  return building.get(k);
}
// The saved map, or a fresh one when there is none (or it is from another version); waits for a build in progress.
async function current(ws) {
  const running = building.get(keyOf(ws));
  if (running) return (await running).index;
  return mapStore.load(ws) || (await rebuild(ws)).index;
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

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, m }) {
  if (resource !== 'map') return;
  const ws = await resolveWorkspace(url.searchParams.get('workspace'));
  const id = url.searchParams.get('id') || '';
  if (!rid && m === 'GET') return send(res, 200, { workspace: ws, ...query.summary(await current(ws)) });
  if (rid === 'build' && m === 'POST') {
    const r = await rebuild(ws);
    return send(res, 200, { workspace: ws, ...query.summary(r.index), changed: r.changed, removed: r.removed, errors: r.errors });
  }
  if (rid === 'node' && m === 'GET') {
    const index = await current(ws);
    const r = query.lookup(index, id);
    return send(res, 200, { workspace: ws, ...r, about: about(index, [...r.citedBy, ...r.cites]) });
  }
  if (rid === 'ripple' && m === 'GET') {
    const depth = Math.min(6, Math.max(1, Math.floor(Number(url.searchParams.get('depth'))) || 6));
    const dir = url.searchParams.get('dir') === 'up' ? 'up' : 'down';
    return send(res, 200, { workspace: ws, ...query.ripple(await current(ws), id, { direction: dir, maxDepth: depth }) });
  }
  if (rid === 'findings' && m === 'GET') {
    const index = await current(ws);
    const unread = Object.entries(index.files || {}).filter(([, f]) => f.error).map(([file, f]) => ({ file, message: f.error }));
    return send(res, 200, { workspace: ws, ...query.findings(index), unread });
  }
  if (rid === 'columns' && m === 'GET') return send(res, 200, { workspace: ws, ...columns(await current(ws)) });
};
