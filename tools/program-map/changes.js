'use strict';
// Program map change detection (plan 29). Every definition site carries a fingerprint of its normalised text (a
// heading section's body, a workbook row's cells). A link's check records the fingerprint of the item it cites (and of
// the citing item) when the link was last checked; a link whose cited item's fingerprint has moved on since is out of
// date. Kept beside the index in <folder>/.lumen/program-map/:
//   checks.json    { "<from>→<to>": { hash, fromHash, checkedAt, by, how: "baseline"|"reviewed"|"applied" } }
//   changes.jsonl  one detected definition change per line, oldest first (append-only, so the history stays after a
//                  link is checked again)
// Either file may be missing, empty, damaged or from an older version: that reads as a first build (no alerts).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const IGNORED_HEADERS = /^(last (updated|modified|changed|edited)|(date )?(modified|updated|changed)( by| on| date)?|reviewer|reviewed( by| on)?)$/i;
const BODY_MAX = 2000;
const STALE_TYPES = new Set(['traces', 'mentions', 'evidences']); // not depends (plan order) or supersedes
const ARROW = '→';
const CHECKS = 'checks.json';
const CHANGES = 'changes.jsonl';

/** CRLF to LF, each line trimmed with runs of spaces collapsed, empty lines dropped. */
function normalise(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
}

/** A workbook row as text: its non-empty cells as "Header: value" lines in column order, ignored columns left out. */
function rowText(cells) {
  const out = [];
  for (const [header, value] of cells) {
    const h = String(header ?? '').trim(), v = String(value ?? '').trim();
    if (!v || IGNORED_HEADERS.test(h)) continue;
    out.push(h ? `${h}: ${v}` : v);
  }
  return out.join('\n');
}

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

/** A definition's { hash, body }: 16 hex characters of the sha-256 of its normalised text, and that text (cut short). */
function fingerprint(text) {
  const n = normalise(text);
  return { hash: hashOf(n), body: n.slice(0, BODY_MAX) };
}

/**
 * The fingerprint of an item now: its one definition's, or one made of all of them; null when it has none. Only the
 * definitions inside the notebook count when it has any, so a map that also holds a chat's other folders gives the
 * same answer as the notebook's own map.
 */
function currentHash(index, id) {
  const n = index && index.nodes && index.nodes[id];
  const defs = n ? (n.defs || []).filter((d) => d.hash) : [];
  const own = defs.filter((d) => d.file && !path.isAbsolute(d.file));
  const hashes = (own.length ? own : defs).map((d) => d.hash).sort();
  if (!hashes.length) return null;
  return hashes.length === 1 ? hashes[0] : hashOf(hashes.join('\n'));
}

const linkKey = (from, to) => `${from}${ARROW}${to}`;
function splitKey(k) {
  const i = String(k).indexOf(ARROW);
  return i > 0 ? [k.slice(0, i), k.slice(i + ARROW.length)] : [null, null];
}

// "Reqs (updated).md" and "Reqs (updated) (2).md" are later versions of "Reqs.md" (build.js reads only the newest).
function baseFile(file) {
  const ext = path.posix.extname(file);
  return `${file.slice(0, file.length - ext.length).replace(/\s*\(updated\)(\s*\(\d+\))?\s*$/i, '')}${ext}`;
}
// The other of a Word document and the PDF saved from it ("Design.docx" ↔ "Design.pdf"), as base files; build.js reads
// only the Word document while both are there, so a definition moving between the two has not changed.
function twinOf(file) {
  const base = baseFile(file), ext = path.posix.extname(base), stem = base.slice(0, base.length - ext.length);
  if (/^\.pdf$/i.test(ext)) return [`${stem}.docx`, `${stem}.docm`];
  return /^\.doc[xm]$/i.test(ext) ? [`${stem}.pdf`, `${stem}.PDF`] : [];
}
const plainSite = ({ hash, body, ...rest }) => rest;

// Whether a file of an index (relative to its root, or absolute when in another folder) lies in the folders that build
// walked. The map of one folder is built by chats with different other folders; what lies outside this build's folders
// was not looked at, so it is neither changed nor removed.
function inScope(index, file) {
  const full = path.resolve(index.root || '.', file);
  return [index.root, ...(index.folders || [])].filter(Boolean).some((top) => {
    const r = path.relative(top, full);
    return r === '' || !(r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r));
  });
}

// Fingerprinted definitions of an index by ID and file.
function definitions(index) {
  const out = new Map();
  for (const n of Object.values((index && index.nodes) || {})) {
    for (const d of n.defs || []) {
      if (!d.hash) continue;
      const k = `${n.id}|${baseFile(d.file)}`;
      if (!out.has(k)) out.set(k, { id: n.id, site: d });
    }
  }
  return out;
}

/**
 * The definitions whose fingerprint differs between two indexes, matched by ID and file:
 * [{ id, file, site, oldHash, newHash, oldBody, newBody }]. A definition gone from its file has newHash and newBody
 * null (one moved to another file is gone from the old one; the new one is not reported). A file that could not be
 * read this time, or that lies outside the folders this build walked, is skipped rather than reported as emptied.
 */
function detectChanges(previous, next) {
  if (!previous || !next) return [];
  const before = definitions(previous), after = definitions(next);
  const out = [];
  for (const [k, a] of before) {
    const b = after.get(k);
    if (b && b.site.hash === a.site.hash) continue;
    if (!b) {
      if (!inScope(next, a.site.file)) continue;
      const f = next.files && next.files[a.site.file];
      if (f && f.error) continue;
      // Not gone but moved between a Word document and its PDF (one of them added or removed): not a change.
      if (twinOf(a.site.file).some((t) => after.has(`${a.id}|${t}`))) continue;
    }
    const now = b ? b.site : a.site;
    out.push({ id: a.id, file: now.file, site: plainSite(now), oldHash: a.site.hash, newHash: b ? b.site.hash : null, oldBody: a.site.body ?? '', newBody: b ? b.site.body ?? '' : null });
  }
  return out;
}

const isEntry = (c) => !!c && typeof c === 'object' && !Array.isArray(c);

/** What each link was last checked against; {} when there is no record or it can't be read. */
function loadChecks(root) {
  try {
    const c = JSON.parse(fs.readFileSync(store.filePath(root, CHECKS), 'utf8'));
    return isEntry(c) ? c : {};
  } catch { return {}; }
}

function saveChecks(root, checks) {
  store.ensureDir(root);
  store.writeText(store.filePath(root, CHECKS), JSON.stringify(checks));
}

/**
 * Records every link not yet checked as checked against the current version (D3: no alerts for what was already
 * there). An existing entry is kept, except one recorded while the cited item had no definition: it gets the
 * definition's fingerprint once there is one, so it can tell later changes.
 */
function baseline(index, checks = {}) {
  const out = { ...checks };
  const at = new Date().toISOString();
  for (const e of (index && index.edges) || []) {
    const k = linkKey(e.from, e.to);
    const have = out[k];
    if (isEntry(have) && have.hash != null) continue;
    const hash = currentHash(index, e.to);
    if (isEntry(have) && hash == null) continue;
    out[k] = { hash, fromHash: currentHash(index, e.from), checkedAt: at, by: null, how: 'baseline' };
  }
  return out;
}

/** Every recorded definition change, oldest first; with `id`, only that item's. Damaged lines are skipped. */
function readChanges(root, { id } = {}) {
  let text;
  try { text = fs.readFileSync(store.filePath(root, CHANGES), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let c;
    try { c = JSON.parse(line); } catch { continue; }
    if (isEntry(c) && c.id && (!id || c.id === id)) out.push(c);
  }
  return out;
}

const sameChange = (a, b) => !!a && !!b && a.id === b.id && a.file === b.file && (a.oldHash ?? null) === (b.oldHash ?? null) && (a.newHash ?? null) === (b.newHash ?? null);

/**
 * Appends detected changes to changes.jsonl, each with `detectedAt`, leaving out any that repeats the item's last
 * recorded change (two builds of the same folder at once both notice it). Returns the ones written.
 */
function appendChanges(root, list) {
  if (!list || !list.length) return [];
  const last = new Map();
  for (const c of readChanges(root)) last.set(c.id, c);
  const detectedAt = new Date().toISOString();
  const stamped = list.filter((c) => !sameChange(c, last.get(c.id))).map((c) => ({ ...c, detectedAt }));
  if (!stamped.length) return [];
  store.ensureDir(root);
  const file = store.filePath(root, CHANGES);
  let lead = '';
  try { // a damaged last line without its newline must not swallow the first new one
    const size = fs.statSync(file).size;
    if (size) { const fd = fs.openSync(file, 'r'); try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 10) lead = '\n'; } finally { fs.closeSync(fd); } }
  } catch {}
  fs.appendFileSync(file, lead + stamped.map((c) => `${JSON.stringify(c)}\n`).join(''));
  return stamped;
}

/**
 * The links whose cited item changed since the link was last checked:
 * [{ from, to, site, checkedHash, currentHash, change, editedSince }], one per link (the first place it is written).
 * `change` is the latest recorded change of the cited item; `editedSince` is true when the citing item's own
 * definition differs from when the link was checked. Links never checked are left out (refresh baselines them).
 * A cited item with no definition in this index counts only when its definition was recorded as removed from a file
 * this build walked: otherwise it lies in a folder this build did not walk, or in a file that could not be read.
 */
function staleLinks(index, checks, changes = readChanges(index.root)) {
  const latest = new Map();
  for (const c of changes) latest.set(c.id, c);
  const out = [], seen = new Set();
  for (const e of (index && index.edges) || []) {
    if (!STALE_TYPES.has(e.type)) continue;
    const k = linkKey(e.from, e.to);
    if (seen.has(k)) continue;
    seen.add(k);
    const c = checks[k];
    if (!isEntry(c) || c.hash == null) continue;
    const current = currentHash(index, e.to);
    if (c.hash === current) continue;
    const change = latest.get(e.to) || null;
    if (current == null && !(change && change.newHash == null && inScope(index, change.file))) continue;
    const editedSince = 'fromHash' in c && (c.fromHash ?? null) !== currentHash(index, e.from);
    out.push({ from: e.from, to: e.to, site: e.site, checkedHash: c.hash, currentHash: current, change, editedSince });
  }
  return out;
}

/**
 * Out-of-date links grouped by the item that changed, newest change first:
 * [{ source: { id, kind, title, file, site, oldBody, newBody, detectedAt }, citing: [{ id, key, kind, family, title,
 * file, site, editedSince }] }]. `source` comes from the item's latest recorded change; without one (a change Lumen
 * did not see happen) oldBody and detectedAt are null and the rest comes from its definition now. A citing item's
 * file and site are where the link is written.
 */
function staleGroups(index, links) {
  const nodes = (index && index.nodes) || {};
  const groups = new Map();
  for (const l of links || []) {
    let g = groups.get(l.to);
    if (!g) {
      const n = nodes[l.to] || {}, c = l.change, def = (n.defs || [])[0];
      g = { source: { id: l.to, kind: n.kind || null, title: n.title || '',
        file: c ? c.file : def ? def.file : null, site: c ? c.site || null : def ? plainSite(def) : null,
        oldBody: c ? c.oldBody ?? null : null, newBody: c ? c.newBody ?? null : def ? def.body ?? null : null,
        detectedAt: c ? c.detectedAt || null : null }, citing: [] };
      groups.set(l.to, g);
    }
    const f = nodes[l.from] || {};
    g.citing.push({ id: l.from, key: linkKey(l.from, l.to), kind: f.kind || null, family: f.family || null, title: f.title || '', file: l.site ? l.site.file : null, site: l.site || null, editedSince: !!l.editedSince });
  }
  return [...groups.values()].sort((a, b) => String(b.source.detectedAt || '').localeCompare(String(a.source.detectedAt || '')));
}

/**
 * Records the given links ("<from>→<to>") as checked against their cited item's current version. Only links in the
 * saved index are recorded. Returns the checks.
 */
function markChecked(root, keys, { by = null, how = 'reviewed', index = store.load(root) } = {}) {
  const checks = loadChecks(root);
  if (!index) return checks;
  const links = new Set((index.edges || []).map((e) => linkKey(e.from, e.to)));
  const checkedAt = new Date().toISOString();
  let n = 0;
  for (const k of keys || []) {
    if (!links.has(k)) continue;
    const [from, to] = splitKey(k);
    checks[k] = { hash: currentHash(index, to), fromHash: currentHash(index, from), checkedAt, by, how };
    n++;
  }
  if (n) saveChecks(root, checks);
  return checks;
}

module.exports = {
  IGNORED_HEADERS, normalise, rowText, fingerprint, currentHash, linkKey, detectChanges,
  loadChecks, saveChecks, baseline, staleLinks, staleGroups, markChecked, appendChanges, readChanges,
};
