// Drafted updates to one section of a Markdown or text file (plan 29). The office tool propose_section_update stages one
// as data/file-pending/<conversation>/<id>.json and returns {"pending": "<id>"}; the chat shows an Approve card, the same
// way as Azure DevOps change sets. Nothing is written until a person clicks Apply, which only Lumen's server can act on
// (lib/server/file-decisions.js). Apply writes "<name> (updated)<ext>" and never changes the original.
// This file only reads and writes the staged files and works out sections, so the tool server can use it without
// loading the store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { scan } = require('../tools/governance');
const { lineDiff } = require('../tools/ado/markup');

const PREFIX = 'lf-';
const TTL = 24 * 60 * 60 * 1000;
const EXTENSIONS = ['.md', '.markdown', '.txt'];
const dataDir = () => process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
const safe = (s) => String(s || '').replace(/[^a-zA-Z0-9-]/g, '');
const dirFor = (conv) => path.join(dataDir(), 'file-pending', safe(conv));
const fileFor = (conv, id) => path.join(dirFor(conv), `${safe(id)}.json`);
const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });

const isProposalId = (id) => String(id || '').startsWith(PREFIX);
/** The hash Apply compares: the section's text as the draft saw it (line endings as \n). */
const sectionHash = (text) => crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

// ------------------------------------------------------------------ files and sections
// "X (updated)" and "X (updated) (2)": later versions of "X", matched as the program map does (build.js reads only
// the newest of them).
const { UPDATED } = require('../tools/program-map/build');
const sameName = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
// 0 for "X", 1 for "X (updated)", n for "X (updated) (n)" (build.js updatedRank).
function updatedRank(stem) {
  const m = UPDATED.exec(stem);
  if (!m) return 0;
  return m[1] ? Number(/\d+/.exec(m[1])[0]) : 1;
}
/** "<stem> (updated)<ext>" next to `file`; an "(updated)" or "(updated) (n)" copy keeps its own name. */
function updatedName(file) {
  const ext = path.extname(file), stem = path.basename(file, ext);
  if (UPDATED.test(stem)) return file;
  return path.join(path.dirname(file), `${stem} (updated)${ext}`);
}
/** The document an "(updated)" copy is a version of: "Design (updated) (2).md" → "Design.md" (same folder). */
function documentOf(file) {
  const ext = path.extname(file);
  return path.join(path.dirname(file), `${path.basename(file, ext).replace(UPDATED, '')}${ext}`);
}
/**
 * Where an update to `file` is read from and written to. Of the document and its "(updated)" copies in the same folder,
 * the most recently changed one is read (on a tie, the later copy), the one the program map reads, so earlier applied
 * updates are kept. It is written to that copy, under its own name, or to "<name> (updated)<ext>" when the newest is
 * the document itself. The original is never written. `usable(f)` (optional) passes over copies the chat can't use,
 * such as a link leading out of its folders.
 */
function targets(file, { usable = () => true } = {}) {
  const dir = path.dirname(file), ext = path.extname(file);
  const doc = path.basename(documentOf(file), ext);
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  const group = names.filter((n) => sameName(path.extname(n), ext) && sameName(path.basename(n, path.extname(n)).replace(UPDATED, ''), doc))
    .map((n) => path.join(dir, n))
    .filter((f) => sameName(f, file) || usable(f))
    .map((f) => { let mtimeMs = -Infinity; try { const st = fs.statSync(f); if (!st.isFile()) return null; mtimeMs = st.mtimeMs; } catch { return null; } return { f, mtimeMs, rank: updatedRank(path.basename(f, ext)) }; })
    .filter(Boolean);
  const newest = group.reduce((a, b) => (!a || b.mtimeMs > a.mtimeMs || (b.mtimeMs === a.mtimeMs && b.rank > a.rank) ? b : a), null);
  const base = newest ? newest.f : file;
  return { base, target: updatedName(base) };
}

const sameHeading = (a, b) => String(a).replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b).replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
const blank = (line) => /^[ \t]*(\r?\n)?$/.test(line);

// The line numbers (from 1, as governance.scan counts them) inside fenced code blocks (``` or ~~~, the fence lines
// included): a "# install deps" there is code, not a heading. An unclosed fence runs to the end of the file.
function fencedLines(raw) {
  const out = new Set();
  let fence = null;
  String(raw || '').replace(/\r\n/g, '\n').split('\n').forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      out.add(i + 1);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
    } else if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; out.add(i + 1); }
  });
  return out;
}

/**
 * The section under `heading` in `raw` (the file's text as it is on disk): from its heading line up to the next heading
 * of the same or a higher level. Returns { text, start, body, lines, heading } where text is the section without the
 * blank lines that close it (line endings as \n), body is the line after its last non-blank line and lines are the
 * file's lines with their own endings, or an error:
 * { missing: [headings there] } or { duplicate: [line numbers] }.
 */
function findSection(raw, heading) {
  const fenced = fencedLines(raw);
  const headings = scan(raw).headings.filter((h) => !fenced.has(h.line));
  const hits = headings.filter((h) => sameHeading(h.text, heading));
  if (!hits.length) return { missing: headings.map((h) => h.text) };
  if (hits.length > 1) return { duplicate: hits.map((h) => h.line) };
  const h = hits[0];
  const lines = String(raw).split(/(?<=\n)/);
  const start = h.line - 1;
  const next = headings.find((x) => x.line > h.line && x.level <= h.level);
  const end = next ? next.line - 1 : lines.length;
  let body = end;
  while (body > start + 1 && blank(lines[body - 1])) body--;
  const text = lines.slice(start, body).join('').replace(/\r\n/g, '\n').replace(/\n$/, '');
  return { text, start, body, lines, heading: h.text };
}

/** The new section as it will be written: the heading line is kept when `text` doesn't start with a heading. */
function newSection(section, text) {
  let t = String(text || '').replace(/\r\n/g, '\n').replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (!/^#{1,6}\s/.test(t)) t = `${section.text.split('\n')[0]}\n\n${t}`.replace(/\s+$/, '');
  return t;
}

/**
 * `raw` with the section replaced by `after` (as from newSection). Every byte outside the section's own lines is kept:
 * the blank lines that close it, the rest of the file, and the file's line endings.
 */
function replaceSection(raw, section, after) {
  const eol = /\r\n/.test(raw) ? '\r\n' : '\n';
  const { lines, start, body } = section;
  const lastHadEol = /\n$/.test(lines[body - 1] || '');
  return lines.slice(0, start).join('') + after.split('\n').join(eol) + (lastHadEol ? eol : '') + lines.slice(body).join('');
}

// ------------------------------------------------------------------ staged proposals
/**
 * Stage a proposal: { file (as the tool names it: relative to the project folder, or in full), workspace (the project
 * folder), heading, before, after, reason, links ('<from>→<to>' program-map links Apply marks as checked), savedAs (the
 * name Apply is expected to save as, for the card) }.
 */
function stage(conversationId, { file, workspace, heading, before, after, reason = '', links = [], savedAs = '' }) {
  if (!safe(conversationId)) throw friendly('Updates can only be proposed inside a Lumen chat.');
  const item = {
    id: PREFIX + crypto.randomUUID(), conversationId: safe(conversationId), createdAt: Date.now(), expiresAt: Date.now() + TTL,
    status: 'pending', kind: 'section', file: String(file), workspace: String(workspace), heading: String(heading),
    beforeHash: sectionHash(before), before: String(before), after: String(after), reason: String(reason || ''),
    links: (Array.isArray(links) ? links : []).map(String), ...(savedAs ? { savedAs: path.basename(String(savedAs)) } : {}),
  };
  fs.mkdirSync(dirFor(conversationId), { recursive: true });
  fs.writeFileSync(fileFor(conversationId, item.id), JSON.stringify(item, null, 1));
  return item;
}

function load(conversationId, id) {
  if (!isProposalId(id)) return null;
  try {
    const p = JSON.parse(fs.readFileSync(fileFor(conversationId, id), 'utf8'));
    if (p.status === 'pending' && Date.now() > p.expiresAt) { p.status = 'expired'; save(p); }
    return p;
  } catch { return null; }
}
function save(p) { fs.writeFileSync(fileFor(p.conversationId, p.id), JSON.stringify(p, null, 1)); return p; }
function list(conversationId) {
  try { return fs.readdirSync(dirFor(conversationId)).filter((f) => f.endsWith('.json')).map((f) => load(conversationId, f.slice(0, -5))).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt); }
  catch { return []; }
}
function removeConversation(conversationId) { if (safe(conversationId)) fs.rmSync(dirFor(conversationId), { recursive: true, force: true }); }

const shownFile = (p) => String(p.file || '').split(path.sep).join('/');
const linkText = (k) => String(k).split('→').join(' refers to ');

/** The card the UI draws (public/js/ado-approvals.js): the change-set shape, with `source: 'lumen'` so Apply all skips it. */
function describe(p) {
  const { before, after, beforeHash, links, workspace, savedAs, ...rest } = p;
  const target = `${shownFile(p)} › ${p.heading}`;
  const rows = [
    { target, field: 'Section', before, after },
    { target, field: 'Saved as', after: savedAs || path.basename(updatedName(String(p.file || ''))) },
    ...((links || []).length ? [{ target, field: 'Marked as checked', after: links.map(linkText).join('; ') }] : []),
  ];
  return { ...rest, title: `Update "${p.heading}" in ${path.basename(String(p.file || ''))}`, source: 'lumen', rows, diff: lineDiff(before, after), result: p.result || null };
}

/** What the AI is told on the chat's next turn about a proposal a person applied or rejected. */
const outcomeNote = (p) => (p.status === 'applied'
  ? `The user applied the drafted update to "${p.heading}" in ${shownFile(p)}: it was saved as "${p.result?.saved ? path.basename(p.result.saved) : path.basename(updatedName(String(p.file || '')))}". The original file is unchanged.`
  : `The user rejected the drafted update to "${p.heading}" in ${shownFile(p)}. Nothing was written.`);

module.exports = {
  PREFIX, TTL, EXTENSIONS, describe, findSection, isProposalId, list, load, newSection, outcomeNote, removeConversation,
  replaceSection, save, sectionHash, stage, targets, updatedName, documentOf,
};
