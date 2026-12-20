'use strict';
// Questions answered from a built program map. Pure functions over the index object; no file access.
const ids = require('../ids');

const MAX_RIPPLE = 500;
const MAX_MATCHES = 20;
const PRIMARY_SKIP = new Set(['trm', 'sctm']); // restatements by design: they do not make an ID a duplicate

function edgeLists(index) {
  const citedBy = new Map();
  const cites = new Map();
  for (const e of index.edges || []) {
    if (!citedBy.has(e.to)) citedBy.set(e.to, []);
    citedBy.get(e.to).push(e);
    if (!cites.has(e.from)) cites.set(e.from, []);
    cites.get(e.from).push(e);
  }
  return { citedBy, cites };
}

function isSuperseded(index, file) {
  const f = index.files && index.files[file];
  return !!(f && f.superseded);
}

function liveDefs(index, node) {
  return (node.defs || []).filter((d) => !isSuperseded(index, d.file));
}

function findNode(index, q) {
  const text = String(q == null ? '' : q).trim();
  if (!text) return null;
  const nodes = index.nodes || {};
  const key = ids.canon(text) || text;
  if (nodes[key]) return nodes[key];
  const lower = key.toLowerCase();
  return Object.values(nodes).find((n) => n.id.toLowerCase() === lower) || null;
}

function card(index, lists, node) {
  return { node, citedBy: lists.citedBy.get(node.id) || [], cites: lists.cites.get(node.id) || [] };
}

/** { node, citedBy, cites, matches } for an exact ID; otherwise the best title match first, up to 20 in `matches`. */
function lookup(index, q) {
  const lists = edgeLists(index);
  const exact = findNode(index, q);
  if (exact) return { ...card(index, lists, exact), matches: [card(index, lists, exact)] };
  const words = String(q == null ? '' : q).toLowerCase().split(/\s+/).filter(Boolean);
  const found = [];
  if (words.length) {
    for (const n of Object.values(index.nodes || {})) {
      const title = String(n.title || '').toLowerCase();
      if (words.every((w) => title.includes(w))) { found.push(card(index, lists, n)); if (found.length >= MAX_MATCHES) break; }
    }
  }
  if (!found.length) return { node: null, citedBy: [], cites: [], matches: [] };
  return { ...found[0], matches: found };
}

/** A ripple depth from a tool argument or address: 1 to 6, and 6 only when no number was given. */
function clampDepth(value) {
  const n = value == null || value === '' ? NaN : Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(6, Math.max(1, n)) : 6;
}

/** What depends on `id` (down: everything that cites it) or what it relies on (up). Each item once, at its shallowest depth. */
function ripple(index, id, { direction = 'down', maxDepth = 6, types } = {}) {
  const start = findNode(index, id);
  if (!start) return { start: null, layers: [], truncated: false };
  const lists = edgeLists(index);
  const down = direction !== 'up';
  const allowed = types && types.length ? new Set(types) : null;
  const seen = new Set([start.id]);
  const layers = [];
  let frontier = [start.id];
  let count = 0;
  let truncated = false;
  for (let depth = 1; depth <= maxDepth && frontier.length && !truncated; depth++) {
    const items = [];
    const next = [];
    for (const cur of frontier) {
      for (const e of (down ? lists.citedBy : lists.cites).get(cur) || []) {
        if (allowed && !allowed.has(e.type)) continue;
        const other = down ? e.from : e.to;
        if (seen.has(other)) continue;
        if (count >= MAX_RIPPLE) { truncated = true; break; }
        seen.add(other);
        count++;
        const n = (index.nodes || {})[other] || {};
        items.push({ id: other, kind: n.kind || '', title: n.title || '', via: e });
        next.push(other);
      }
      if (truncated) break;
    }
    if (items.length) layers.push({ depth, items });
    frontier = next;
  }
  return { start, layers, truncated };
}

/** Gaps: cited but never defined, defined in several primary places, and design items nothing refers to. */
function findings(index) {
  const { citedBy } = edgeLists(index);
  const dangling = [];
  const duplicates = [];
  const uncited = [];
  for (const n of Object.values(index.nodes || {})) {
    const defs = liveDefs(index, n);
    const incoming = citedBy.get(n.id) || [];
    if (!defs.length) {
      if (!n.external && incoming.length) dangling.push({ id: n.id, sites: incoming.map((e) => e.site) });
      continue;
    }
    const primary = defs.filter((d) => {
      const f = index.files && index.files[d.file];
      return !(f && PRIMARY_SKIP.has(f.extractor));
    });
    if (new Set(primary.map((d) => d.file)).size > 1) duplicates.push({ id: n.id, defs: primary });
    if (['REQ', 'FD', 'TD'].includes(n.family) && !incoming.length) uncited.push({ id: n.id, kind: n.kind, def: defs[0] });
  }
  return { dangling, duplicates, uncited };
}

/**
 * Counts only: files, items, links, items by kind, the size of each gap list, and `capped` ({ read, total }) when the
 * folder had more files than are read.
 */
function summary(index) {
  const byKind = {};
  for (const n of Object.values(index.nodes || {})) byKind[n.kind] = (byKind[n.kind] || 0) + 1;
  const f = findings(index);
  return {
    builtAt: index.builtAt,
    files: Object.keys(index.files || {}).length,
    nodes: Object.keys(index.nodes || {}).length,
    edges: (index.edges || []).length,
    byKind,
    findings: { dangling: f.dangling.length, duplicates: f.duplicates.length, uncited: f.uncited.length },
    ...(index.capped ? { capped: index.capped } : {}),
  };
}

module.exports = { lookup, ripple, findings, summary, clampDepth, MAX_RIPPLE };
