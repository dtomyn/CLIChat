'use strict';
// Builds a notebook folder's program map: every ID each file defines and every link it writes, with the place each
// is written. Incremental: a file whose size and time match the previous index (or whose content hash does) keeps its
// items and links, so only changed files are read again. One unreadable file (a OneDrive placeholder still downloading,
// a damaged workbook) records its error and the rest of the map is built.
//
// Each build also compares the definitions' fingerprints with the previous index (definitionChanges). refresh() saves
// the index and only then appends those changes to changes.jsonl and records links not checked yet as checked against
// the current version (changes.js), so a failed save never leaves a change recorded against an index that wasn't kept.
//
// A file that can't be read this time (still downloading, locked, too large, past the file limit) keeps the items and
// links it had in the previous index, so they don't seem to vanish and every link into them go out of date.
//
// The chat's other folders: what is saved (index, changes, checks) is always the notebook folder's own map, built
// exactly as if there were no other folders. The other folders' files are read in memory for each answer, merged
// into the map that answers, and never written to the notebook (their text and paths stay out of its .lumen folder).

const fs = require('fs');
const path = require('path');
const { citePath, outsideRoot } = require('../confine');
const snapshot = require('../snapshot');
const controls = require('../controls');
const store = require('./store');
const changes = require('./changes');
const { EXTRACTORS, sniff, docNode, node, fingerprintRows, TEXT, PDF, WORKBOOK } = require('./extractors');
const ids = require('../ids');

const EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.docx', '.docm', '.pdf', '.xlsx', '.xlsm', '.csv', '.xml', '.yaml', '.yml', '.json']);
const LIMIT = { files: 2000, bytes: 20 * 2 ** 20 };
const WORD = new Set(['.docx', '.docm']);
const MAX_DEPTH = 10;
const PROPOSED = /\(proposed\)(\s*\(\d+\))?\s*$/i;
// "X (updated)" and "X (updated) (2)" (a second copy saved beside the first) are both later versions of "X".
const UPDATED = /\s*\(updated\)(\s*\(\d+\))?\s*$/i;
// A file changed less than this long before the previous build is hashed even when its size and time match, since a
// second edit within the file system's time step would leave both the same.
const RACY_MS = 2000;
const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const isOwn = (rel) => !path.isAbsolute(rel); // index.files keys: relative inside the notebook, absolute elsewhere

// The most files a walk looks at. A folder chosen on the Program map page can be any folder (a whole user folder holds
// hundreds of thousands), so the walk stops here and says so rather than listing them all.
const WALK_MAX = 20000;
const WALK_STEP = 200; // entries looked at between waits, so the server keeps answering during a long walk
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Every file under `top` (dot folders, Office lock files and node_modules left out; a link leading out is skipped), at
 * most `max`: the list has `stopped: max` when there were more. Waits a turn every few hundred entries.
 */
async function walk(top, max = WALK_MAX) {
  const out = [];
  let seen = 0;
  async function visit(dir, depth) {
    if (depth > MAX_DEPTH || out.stopped) return;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.stopped) return;
      if (e.name.startsWith('.') || e.name.startsWith('~$') || e.name === 'node_modules') continue;
      if (++seen % WALK_STEP === 0) await nextTurn();
      const f = path.join(dir, e.name);
      if (e.isSymbolicLink() && outsideRoot(top, f)) continue;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (st.isDirectory()) await visit(f, depth + 1);
      else if (st.isFile()) { if (out.length >= max) { out.stopped = max; return; } out.push({ full: f, size: st.size, mtimeMs: st.mtimeMs }); }
    }
  }
  await visit(top, 0);
  return out;
}

// 0 for "X", 1 for "X (updated)", n for "X (updated) (n)".
function updatedRank(stem) {
  const m = UPDATED.exec(stem);
  if (!m) return 0;
  return m[1] ? Number(/\d+/.exec(m[1])[0]) : 1;
}

// D6: of "X.xlsx", "X (updated).xlsx" and "X (updated) (2).xlsx", only the most recently changed one is read (on a
// tie, the later copy).
function supersededBy(files) {
  const groups = new Map();
  for (const f of files) {
    const ext = path.extname(f.full);
    const stem = path.basename(f.full, ext);
    const k = key(path.join(path.dirname(f.full), `${stem.replace(UPDATED, '')}${ext}`));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ ...f, rank: updatedRank(stem) });
  }
  const out = new Map(); // full → full of the newer copy
  for (const g of groups.values()) {
    if (g.length < 2 || !g.some((f) => f.rank)) continue;
    const newest = g.reduce((a, b) => (b.mtimeMs > a.mtimeMs || (b.mtimeMs === a.mtimeMs && b.rank > a.rank) ? b : a));
    for (const f of g) if (f !== newest) out.set(f.full, newest.full);
  }
  // A PDF saved from a Word document in the same folder ("Design.pdf" beside "Design.docx", or beside its "(updated)"
  // copy) is a copy of it: only the document is read, so its IDs are not defined twice. Only Word documents count (a
  // "Design.txt" of notes is no source of "Design.pdf"), and only ones small enough to be read.
  const sources = new Map(); // folder + stem without "(updated)" → the document read for it
  for (const f of files) {
    const ext = path.extname(f.full);
    if (!WORD.has(ext.toLowerCase()) || out.has(f.full) || !(f.size <= LIMIT.bytes)) continue;
    sources.set(key(path.join(path.dirname(f.full), path.basename(f.full, ext).replace(UPDATED, ''))), f.full);
  }
  for (const f of files) {
    const ext = path.extname(f.full);
    if (ext.toLowerCase() !== PDF || out.has(f.full)) continue;
    const doc = sources.get(key(path.join(path.dirname(f.full), path.basename(f.full, ext).replace(UPDATED, ''))));
    if (doc) out.set(f.full, doc);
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

// Security controls that a security controls matrix or a control workbook defines. Control IDs have the shape of
// many other things (AES-256, SHA-256, Win-10, top-10), so one found only in prose counts only when it is listed there.
function listedControls(files) {
  const out = new Set();
  for (const rel of Object.keys(files)) {
    const f = files[rel];
    if (f.superseded || !(f.extractor === 'sctm' || (f.extractor === 'sheet' && WORKBOOK.has(path.extname(rel).toLowerCase())))) continue;
    for (const n of f.nodes || []) if (n.family === 'CTRL' && (n.defs || []).length) out.add(n.id);
  }
  return out;
}

// Items merged by ID (definitions concatenated, the title from the first definition that has one), links without
// repeats, and every item a link names (an item cited but defined nowhere has no definitions). A control not listed
// in a matrix or control workbook is left out; what its prose section cites is cited by the document instead.
function merge(files) {
  const nodes = {}, edges = [], seen = new Set();
  const listed = listedControls(files);
  // An item's family is the one a file defines it with (RSK-12 in a RAID log is a RAID item); otherwise its shape's.
  const family = new Map();
  for (const f of Object.values(files)) if (!f.superseded) for (const n of f.nodes) if (!family.has(n.id) || family.get(n.id) === 'CTRL') family.set(n.id, n.family);
  const familyOf = (id) => (id.startsWith('DOC:') ? 'DOC' : family.get(id) || ids.familyOf(id));
  const loose = (id) => familyOf(id) === 'CTRL' && !listed.has(id);
  const ensure = (id) => { if (!nodes[id]) nodes[id] = node(id, familyOf(id) || 'OTHER', '', null); };
  for (const rel of Object.keys(files).sort()) {
    const f = files[rel];
    if (f.superseded) continue;
    for (const n of f.nodes) {
      if (n.family === 'CTRL' && loose(n.id)) continue;
      const have = nodes[n.id] || (nodes[n.id] = node(n.id, n.family, '', null));
      if (!have.title && n.title) have.title = n.title;
      have.defs.push(...n.defs);
    }
    for (const e0 of f.edges) {
      if (loose(e0.to)) continue;
      const e = loose(e0.from) ? { ...e0, from: `DOC:${e0.site.file}` } : e0;
      if (e.from === e.to) continue;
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
 * Reads `list` (walked files) into index entries keyed by citePath(root, file). `context` is every walked file the
 * extractors may look up (a file named in a cell, the design documents an SCTM cites); `tops` the folders a relative
 * name is tried in. Returns { files, changed, removed, errors, read, capped }.
 */
async function readFiles(root, { list, context, tops, prevFiles, prevBuiltAt, limit }) {
  const errors = [];
  let candidates = list.filter((f) => EXTENSIONS.has(path.extname(f.full).toLowerCase()) && !PROPOSED.test(path.basename(f.full, path.extname(f.full))));
  let cut = [], capped = null;
  if (candidates.length > limit.files) {
    errors.push({ file: citePath(root, root) || '.', message: `Only the first ${limit.files} of ${candidates.length} files were read.` });
    capped = { read: limit.files, total: candidates.length };
    cut = candidates.slice(limit.files);
    candidates = candidates.slice(0, limit.files);
  }
  if (list.stopped) {
    errors.push({ file: citePath(root, root) || '.', message: `This folder holds more than ${list.stopped.toLocaleString('en-US')} files, so Lumen stopped looking after the first ${list.stopped.toLocaleString('en-US')}. Map the project's own folder for a complete map.` });
    capped = { ...(capped || { read: candidates.length, total: candidates.length }), stopped: list.stopped };
  }
  const older = supersededBy(candidates);

  // Shared by the extractors: the design documents (for SCTM design references, read once and only when needed)
  // and a lookup from a file named in a cell to the file.
  const byName = new Map(), byPath = new Map();
  for (const f of context) { const b = path.basename(f.full).toLowerCase(); if (!byName.has(b)) byName.set(b, f.full); byPath.set(key(f.full), f.full); }
  let docs = null;
  const shared = {
    root,
    designDocs: async () => {
      if (!docs) {
        docs = [];
        const all = context.filter((f) => EXTENSIONS.has(path.extname(f.full).toLowerCase()));
        const stale = supersededBy(all);
        for (const f of all) {
          if (!TEXT.has(path.extname(f.full).toLowerCase()) || stale.has(f.full) || PROPOSED.test(path.basename(f.full, path.extname(f.full)))) continue;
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

  // An unreadable file keeps its previous items and links (hash null: it is read again next time). With nothing to
  // keep, the error is recorded with the file's hash when known, so an unchanged broken file is not read again.
  const failed = (rel, base, error, hash) => {
    const prev = prevFiles[rel];
    if (prev && !prev.superseded && prev.nodes && prev.nodes.length) return { ...prev, ...base, hash: null, error };
    return { ...(hash ? { hash } : {}), ...base, extractor: null, nodes: [], edges: [], error };
  };
  // Unchanged without reading it: the same size and time as last time, and not changed just before that build.
  const untouched = (prev, f) => prev && !prev.superseded && prev.hash && prev.size === f.size && prev.mtimeMs === f.mtimeMs
    && Number.isFinite(prevBuiltAt) && f.mtimeMs < prevBuiltAt - RACY_MS;
  const files = {}, changed = [], dependent = [];
  for (const f of cut) { const rel = citePath(root, f.full); if (prevFiles[rel] && !prevFiles[rel].superseded) files[rel] = prevFiles[rel]; }
  for (const f of candidates) {
    const rel = citePath(root, f.full);
    const base = { size: f.size, mtimeMs: f.mtimeMs };
    if (older.has(f.full)) { files[rel] = { ...base, extractor: null, nodes: [], edges: [], superseded: citePath(root, older.get(f.full)) }; continue; }
    if (f.size > limit.bytes) {
      files[rel] = failed(rel, base, `Larger than ${Math.round(limit.bytes / 2 ** 20)} MB, so it was left out of the program map.`);
      continue;
    }
    const prev = prevFiles[rel];
    if (untouched(prev, f)) {
      files[rel] = prev;
      if (prev.extractor === 'sctm') dependent.push({ f, rel, hash: prev.hash, base });
      continue;
    }
    let fp;
    try { fp = await snapshot.fingerprint(f.full); } catch (e) { files[rel] = failed(rel, base, e.message); continue; }
    if (!fp) { files[rel] = failed(rel, base, 'The file could not be read.'); continue; }
    if (prev && !prev.superseded && prev.hash === fp.hash) {
      files[rel] = { ...prev, ...base };
      if (prev.extractor === 'sctm') dependent.push({ f, rel, hash: fp.hash, base });
      continue;
    }
    changed.push(rel);
    const fresh = await extract(f, rel, fp.hash, base);
    files[rel] = fresh.error ? failed(rel, base, fresh.error, fp.hash) : fresh;
  }
  // A walk that stopped early did not look at every file: one read before and not reached now is kept, not removed.
  if (list.stopped) for (const [rel, prev] of Object.entries(prevFiles)) if (!files[rel] && !prev.superseded) files[rel] = prev;
  const removed = Object.keys(prevFiles).filter((rel) => !files[rel]);

  // An SCTM's links also depend on other files: the design documents its references name and the evidence files it
  // lists. When any other file was changed, added, removed or superseded, or a listed evidence file is gone, an
  // unchanged SCTM is read again; it counts as changed only when its items or links come out different.
  const others = changed.length || removed.length || Object.keys(files).some((rel) => !!files[rel].superseded !== !!(prevFiles[rel] && prevFiles[rel].superseded));
  const gone = (entry) => entry.edges.some((e) => e.type === 'evidences' && !tops.some((top) => byPath.has(key(path.resolve(top, e.from.slice(4))))));
  for (const d of dependent) {
    if (!others && !gone(files[d.rel])) continue;
    const read = await extract(d.f, d.rel, d.hash, d.base);
    const fresh = read.error ? failed(d.rel, d.base, read.error, d.hash) : read;
    const before = files[d.rel];
    if (JSON.stringify([fresh.nodes, fresh.edges, fresh.error]) !== JSON.stringify([before.nodes, before.edges, before.error])) changed.push(d.rel);
    files[d.rel] = fresh;
  }
  for (const [rel, f] of Object.entries(files)) if (f.error) errors.push({ file: rel, message: f.error });
  return { files, changed, removed, errors, read: candidates.length, capped };
}

// The chat's other folders as last read in this process, so a second answer reads only what changed. Kept in memory
// only (a few sets of folders), never saved.
const OTHER_CACHE = 4;
const otherCache = new Map();

/**
 * Build (or refresh) the program map of `root`, plus the chat's other `folders` when given.
 * Returns { index, own, changed: [rel], removed: [rel], errors: [{ file, message }], definitionChanges }:
 * - own: the notebook's own map, the same with or without other folders; it is what refresh saves and what the
 *   out-of-date checks use. changed, removed and definitionChanges are about it.
 * - index: own merged with the other folders' files (their paths in full), for answers; never saved. Without other
 *   folders it is `own`.
 * Does not save anything (refresh does).
 */
async function build(root, { folders = [], previous = store.load(root), limit = LIMIT } = {}) {
  root = path.resolve(root);
  const started = Date.now();
  const extra = [...new Map(folders.map((f) => path.resolve(f)).filter((f) => key(f) !== key(root)).map((f) => [key(f), f])).values()];
  const prevIndex = previous && previous.version === store.VERSION && previous.files ? previous : null;
  // An older map may hold entries of other folders (absolute paths): they are not the notebook's own, so not kept.
  const prevFiles = prevIndex ? Object.fromEntries(Object.entries(prevIndex.files).filter(([rel]) => isOwn(rel))) : {};
  const ownList = await walk(root, limit.walk || WALK_MAX);
  const mine = await readFiles(root, { list: ownList, context: ownList, tops: [root], prevFiles, prevBuiltAt: prevIndex ? Date.parse(prevIndex.builtAt) : NaN, limit });
  const ownMerged = merge(mine.files);
  const own = { version: store.VERSION, root, folders: [], builtAt: new Date(started).toISOString(), files: mine.files, nodes: ownMerged.nodes, edges: ownMerged.edges, ...(mine.capped ? { capped: mine.capped } : {}) };
  const out = { index: own, own, changed: mine.changed, removed: mine.removed, errors: mine.errors, definitionChanges: changes.detectChanges(prevIndex, own) };
  if (!extra.length) return out;

  // Other folders: only their files outside the notebook (one nested in the other is read once, as the notebook's).
  const seen = new Set(ownList.map((f) => key(f.full)));
  const otherList = [];
  for (const top of extra) for (const f of await walk(top, limit.walk || WALK_MAX)) if (!seen.has(key(f.full)) && outsideRoot(root, f.full)) { seen.add(key(f.full)); otherList.push(f); }
  const cacheKey = [root, ...extra].map(key).join('\n');
  const cached = otherCache.get(cacheKey);
  const theirs = await readFiles(root, {
    list: otherList, context: [...ownList, ...otherList], tops: [root, ...extra],
    prevFiles: cached ? cached.files : {}, prevBuiltAt: cached ? cached.at : NaN,
    limit: { files: Math.max(0, limit.files - mine.read), bytes: limit.bytes },
  });
  otherCache.delete(cacheKey);
  otherCache.set(cacheKey, { files: theirs.files, at: started });
  while (otherCache.size > OTHER_CACHE) otherCache.delete(otherCache.keys().next().value);
  const files = { ...mine.files, ...theirs.files };
  const all = merge(files);
  const capped = mine.capped || theirs.capped ? { read: mine.read + theirs.read, total: (mine.capped ? mine.capped.total : mine.read) + (theirs.capped ? theirs.capped.total : theirs.read) } : null;
  out.index = { ...own, folders: extra, files, nodes: all.nodes, edges: all.edges, ...(capped ? { capped } : {}) };
  out.errors = [...mine.errors, ...theirs.errors];
  return out;
}

/**
 * build() and save the notebook's own map; once it is saved, its definition changes are appended to changes.jsonl
 * and every link not checked yet is recorded as checked against the current version (D3). Nothing from the chat's
 * other folders is saved. A folder that can't be written still gets the fresh map back.
 */
async function refresh(root, opts) {
  const r = await build(root, opts);
  try { store.save(root, r.own); } catch { return r; /* an unwritable folder still answers from the fresh result */ }
  try {
    if (r.definitionChanges.length) changes.appendChanges(root, r.definitionChanges);
    const before = changes.loadChecks(root);
    const after = changes.baseline(r.own, before);
    if (JSON.stringify(after) !== JSON.stringify(before)) changes.saveChecks(root, after);
  } catch { /* the map still answers from the fresh result */ }
  return r;
}

module.exports = { build, refresh, EXTENSIONS, LIMIT, UPDATED, WALK_MAX };
