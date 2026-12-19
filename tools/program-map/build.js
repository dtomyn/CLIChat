'use strict';
// Builds a notebook folder's program map: every ID each file defines and every link it writes, with the place each
// is written. Incremental: a file whose content hash matches the previous index keeps its items and links, so only
// changed files are read again. One unreadable file (a OneDrive placeholder still downloading, a damaged workbook)
// records its error and the rest of the map is built.
//
// Each build also compares the definitions' fingerprints with the previous index: changes are appended to
// changes.jsonl and links not checked yet are recorded as checked against the current version (changes.js).

const fs = require('fs');
const path = require('path');
const { citePath, outsideRoot } = require('../confine');
const snapshot = require('../snapshot');
const controls = require('../controls');
const store = require('./store');
const changes = require('./changes');
const { EXTRACTORS, sniff, docNode, node, fingerprintRows, TEXT } = require('./extractors');
const ids = require('../ids');

const EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.docx', '.docm', '.xlsx', '.xlsm', '.csv', '.xml', '.yaml', '.yml', '.json']);
const LIMIT = { files: 2000, bytes: 20 * 2 ** 20 };
const MAX_DEPTH = 10;
const PROPOSED = /\(proposed\)(\s*\(\d+\))?\s*$/i;
const UPDATED = /\s*\(updated\)\s*$/i;
const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

// Every file under `dir` (dot folders, Office lock files and node_modules left out; a link leading out is skipped).
function walk(top, dir = top, depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('~$') || e.name === 'node_modules') continue;
    const f = path.join(dir, e.name);
    if (e.isSymbolicLink() && outsideRoot(top, f)) continue;
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.isDirectory()) walk(top, f, depth + 1, out); else if (st.isFile()) out.push({ full: f, size: st.size, mtimeMs: st.mtimeMs });
  }
  return out;
}

// D6: of "X.xlsx" and "X (updated).xlsx", only the most recently changed one is read (the updated copy on a tie).
function supersededBy(files) {
  const groups = new Map();
  for (const f of files) {
    const ext = path.extname(f.full);
    const stem = path.basename(f.full, ext);
    const k = key(path.join(path.dirname(f.full), `${stem.replace(UPDATED, '')}${ext}`));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ ...f, updated: UPDATED.test(stem) });
  }
  const out = new Map(); // full → full of the newer copy
  for (const g of groups.values()) {
    if (g.length < 2 || !g.some((f) => f.updated)) continue;
    const newest = g.reduce((a, b) => (b.mtimeMs > a.mtimeMs || (b.mtimeMs === a.mtimeMs && b.updated) ? b : a));
    for (const f of g) if (f !== newest) out.set(f.full, newest.full);
  }
  return out;
}

async function extractFile(full, rel, ext, shared) {
  const sn = await sniff(full, ext);
  const ctx = { root: shared.root, rel, ext, sniff: sn, designDocs: shared.designDocs, resolve: shared.resolve };
  for (const ex of EXTRACTORS) {
    if (!ex.match(rel, ext, sn)) continue;
    const r = await ex.extract(full, ctx);
    if (r) { if (sn.wb) fingerprintRows(r.nodes, sn.wb); return { extractor: ex.name, nodes: r.nodes, edges: r.edges }; }
  }
  return { extractor: null, nodes: [], edges: [] };
}

// Items merged by ID (definitions concatenated, the title from the first definition that has one), links without
// repeats, and every item a link names (an item cited but defined nowhere has no definitions).
function merge(files) {
  const nodes = {}, edges = [], seen = new Set();
  const ensure = (id) => { if (!nodes[id]) nodes[id] = node(id, id.startsWith('DOC:') ? 'DOC' : ids.familyOf(id) || 'OTHER', '', null); };
  for (const rel of Object.keys(files).sort()) {
    const f = files[rel];
    if (f.superseded) continue;
    for (const n of f.nodes) {
      const have = nodes[n.id] || (nodes[n.id] = node(n.id, n.family, '', null));
      if (!have.title && n.title) have.title = n.title;
      have.defs.push(...n.defs);
    }
    for (const e of f.edges) {
      const k = [e.from, e.to, e.type, e.site.file, e.site.at || '', e.site.line || '', e.site.heading || ''].join('|');
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push(e);
    }
  }
  for (const e of edges) { ensure(e.from); ensure(e.to); }
  return { nodes, edges };
}

/**
 * Build (or refresh) the program map of `root` and the chat's other `folders`.
 * Returns { index, changed: [rel], removed: [rel], errors: [{ file, message }], definitionChanges }. Does not save the
 * index (store.save does), but records definition changes and new links' checks beside it.
 */
async function build(root, { folders = [], previous = store.load(root), limit = LIMIT } = {}) {
  root = path.resolve(root);
  const tops = [root, ...folders.map((f) => path.resolve(f)).filter((f) => key(f) !== key(root))];
  const prevIndex = previous && previous.version === store.VERSION && previous.files ? previous : null;
  const prevFiles = prevIndex ? prevIndex.files : {};
  const errors = [];
  const all = [];
  for (const top of tops) all.push(...walk(top));
  let candidates = all.filter((f) => EXTENSIONS.has(path.extname(f.full).toLowerCase()) && !PROPOSED.test(path.basename(f.full, path.extname(f.full))));
  if (candidates.length > limit.files) {
    errors.push({ file: citePath(root, root) || '.', message: `Only the first ${limit.files} of ${candidates.length} files were read.` });
    candidates = candidates.slice(0, limit.files);
  }
  const older = supersededBy(candidates);

  // Shared by the extractors: the design documents (for SCTM design references, read once and only when needed)
  // and a lookup from a file named in a cell to the file.
  const byName = new Map(), byPath = new Map();
  for (const f of all) { const b = path.basename(f.full).toLowerCase(); if (!byName.has(b)) byName.set(b, f.full); byPath.set(key(f.full), f.full); }
  let docs = null;
  const shared = {
    root,
    designDocs: async () => {
      if (!docs) {
        docs = [];
        for (const f of candidates) {
          if (!TEXT.has(path.extname(f.full).toLowerCase()) || older.has(f.full)) continue;
          try { docs.push(...controls.readDesignDocs([f.full], root)); } catch {}
        }
      }
      return docs;
    },
    resolve: (ref) => {
      const r = String(ref || '').replace(/^["']|["']$/g, '').trim();
      if (!r || /^https?:\/\//i.test(r)) return null;
      for (const top of tops) { const hit = byPath.get(key(path.resolve(top, r))); if (hit) return citePath(root, hit); }
      const hit = byName.get(path.basename(r).toLowerCase());
      return hit ? citePath(root, hit) : null;
    },
  };

  const extract = async (f, rel, hash, base) => {
    try {
      const r = await extractFile(f.full, rel, path.extname(f.full).toLowerCase(), shared);
      return { hash, ...base, extractor: r.extractor, nodes: [docNode(rel), ...r.nodes], edges: r.edges };
    } catch (e) {
      return { hash, ...base, extractor: null, nodes: [], edges: [], error: String((e && e.message) || e) };
    }
  };

  const files = {}, changed = [], dependent = [];
  for (const f of candidates) {
    const rel = citePath(root, f.full);
    const base = { size: f.size, mtimeMs: f.mtimeMs };
    if (older.has(f.full)) { files[rel] = { ...base, extractor: null, nodes: [], edges: [], superseded: citePath(root, older.get(f.full)) }; continue; }
    if (f.size > limit.bytes) {
      files[rel] = { ...base, extractor: null, nodes: [], edges: [], error: `Larger than ${Math.round(limit.bytes / 2 ** 20)} MB, so it was left out of the program map.` };
      continue;
    }
    let fp;
    try { fp = await snapshot.fingerprint(f.full); } catch (e) { files[rel] = { ...base, extractor: null, nodes: [], edges: [], error: e.message }; continue; }
    if (!fp) { files[rel] = { ...base, extractor: null, nodes: [], edges: [], error: 'The file could not be read.' }; continue; }
    const prev = prevFiles[rel];
    if (prev && !prev.superseded && prev.hash === fp.hash) {
      files[rel] = { ...prev, ...base };
      if (prev.extractor === 'sctm') dependent.push({ f, rel, hash: fp.hash, base });
      continue;
    }
    changed.push(rel);
    files[rel] = await extract(f, rel, fp.hash, base);
  }
  const removed = Object.keys(prevFiles).filter((rel) => !files[rel]);

  // An SCTM's links also depend on other files: the design documents its references name and the evidence files it
  // lists. When any other file was changed, added, removed or superseded, or a listed evidence file is gone, an
  // unchanged SCTM is read again; it counts as changed only when its items or links come out different.
  const others = changed.length || removed.length || Object.keys(files).some((rel) => !!files[rel].superseded !== !!(prevFiles[rel] && prevFiles[rel].superseded));
  const gone = (entry) => entry.edges.some((e) => e.type === 'evidences' && !tops.some((top) => byPath.has(key(path.resolve(top, e.from.slice(4))))));
  for (const d of dependent) {
    if (!others && !gone(files[d.rel])) continue;
    const fresh = await extract(d.f, d.rel, d.hash, d.base);
    const before = files[d.rel];
    if (JSON.stringify([fresh.nodes, fresh.edges, fresh.error]) !== JSON.stringify([before.nodes, before.edges, before.error])) changed.push(d.rel);
    files[d.rel] = fresh;
  }
  for (const [rel, f] of Object.entries(files)) if (f.error) errors.push({ file: rel, message: f.error });
  const { nodes, edges } = merge(files);
  const index = { version: store.VERSION, root, builtAt: new Date().toISOString(), files, nodes, edges };
  return { index, changed, removed, errors, definitionChanges: record(root, prevIndex, index) };
}

// The definition changes since the previous index (none on a first build), appended to changes.jsonl; then every link
// not checked yet is recorded as checked against the current version (D3). An unwritable folder still gets the list.
function record(root, previous, index) {
  let found = changes.detectChanges(previous, index);
  try {
    if (found.length) found = changes.appendChanges(root, found);
    const before = changes.loadChecks(root);
    const after = changes.baseline(index, before);
    if (JSON.stringify(after) !== JSON.stringify(before)) changes.saveChecks(root, after);
  } catch { /* the map still answers from the fresh result */ }
  return found;
}

/** build() and save the result. A folder that can't be written still gets the fresh map back. */
async function refresh(root, opts) {
  const r = await build(root, opts);
  try { store.save(root, r.index); } catch { /* an unwritable folder still answers from the fresh result */ }
  return r;
}

module.exports = { build, refresh, EXTENSIONS, LIMIT };
