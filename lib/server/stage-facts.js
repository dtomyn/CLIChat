// Lumen server: Facts counted in code from a lifecycle stage's output and inputs (IDs not covered, new IDs, open
// questions, size, and a pinned traceability workbook's gaps), each with the file and line it comes from. Conditions
// and approval gates route and block on these counts, so a workflow's route rests on cited evidence.
const fs = require('fs');
const path = require('path');
// Loaded when first needed, so modules that only describe conditions (such as the Lumen guide's tools) stay light.
const docxToText = (file) => require('../../tools/docx').docxToText(file);
const traceability = () => require('../../tools/traceability');
// output-checks.js reads headings with this file's parser, so it is loaded when first used.
const outputChecks = () => require('./output-checks');
const { CARRIED_PREFIX } = require('./stage-output');

// IDs Lumen looks for unless a workflow sets its own `idPattern`.
const DEFAULT_ID_PATTERN = '\\b(BR|RR|REQ|FD|TD|US)-\\d+\\b';
// A length cap is the guard against patterns that take too long to run.
const ID_PATTERN_MAX = 200;

// Every fact a condition or gate can name, with the plain-language text the UI shows for it.
const FACTS = {
  uncoveredIds: 'IDs from the inputs that the output never mentions',
  newIds: 'IDs in the output that trace to nothing in the inputs',
  openQuestions: 'open questions, assumptions or TBDs in the output',
  wordCount: 'words in the output',
  sections: 'headings in the output',
  traceGaps: 'coverage gaps in the pinned traceability workbook',
  traceOrphans: 'untraced items in the pinned traceability workbook',
};
const OPS = { '>': 'more than', '=': 'exactly', '<': 'fewer than' };

// Most items kept for each list, and most places kept for each ID.
const LIST_MAX = 200, AT_MAX = 5;
const TEXT_FILE = /\.(md|markdown|txt|csv)$/i, WORD_FILE = /\.docx$/i;
const FILE_MAX = 5 * 1024 * 1024;

// Why a workflow's own ID pattern can't be used, or '' when it can.
function idPatternError(pattern) {
  if (typeof pattern !== 'string' || !pattern.trim()) return 'Enter an ID pattern, or leave it empty for the built-in one.';
  if (pattern.length > ID_PATTERN_MAX) return `Keep the ID pattern to ${ID_PATTERN_MAX} characters or fewer.`;
  let re;
  try { re = new RegExp(pattern, 'g'); } catch { return 'The ID pattern is not a valid regular expression.'; }
  if ([...'REQ-1 text, FD-2'.matchAll(re)].some((m) => !m[0]) || new RegExp(pattern).test('')) return 'The ID pattern must not match empty text.';
  return '';
}

const idRegex = (pattern) => new RegExp(pattern || DEFAULT_ID_PATTERN, 'g');
const idsIn = (text, re) => [...String(text).matchAll(re)].map((m) => m[0]).filter(Boolean);
const keyOf = (id) => id.toUpperCase();

// How many lines at the top are Lumen's own approval stamp ("> Approved by … on …", maybe "> Decision: …", then a
// blank line; see stage-output.js), "unapproved inputs" label and "carried forward" note, which aren't counted. Read line by line rather than
// with stripStamp's pattern, so an odd first line can't make it slow.
function headerLineCount(lines) {
  let i = 0;
  for (;;) {
    if ((lines[i]?.startsWith('> Approved by ') && lines[i].indexOf(' on ', 13) >= 0) || lines[i]?.startsWith('> Approved automatically on ')) {
      i++;
      if (lines[i]?.startsWith('> Decision: ')) i++;
    } else if (lines[i] === '> Based on unapproved inputs' || lines[i]?.startsWith(CARRIED_PREFIX)) i++;
    else return i;
    if (lines[i] === '') i++;
  }
}

// The counted lines of a document as { n (1-based line number), text, code (inside a fenced code block) }.
function documentLines(text) {
  const all = String(text).split(/\r?\n/);
  const skip = headerLineCount(all);
  let fenced = false;
  return all.map((t, i) => {
    const fence = /^\s*(```|~~~)/.test(t);
    const line = { n: i + 1, text: t, code: fenced || fence };
    if (fence) fenced = !fenced;
    return line;
  }).slice(skip);
}

// A Markdown heading as { depth, text }, or null. The pattern only finds where the text starts; the closing #s and
// spaces are cut with string operations, so long runs of spaces stay linear (a lazy match before optional trailing
// parts is slow on them).
const HEADING_START = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
function headingOf(line) {
  if (line.code) return null;
  const m = HEADING_START.exec(line.text);
  if (!m) return null;
  let text = line.text.slice(m[0].length).trim();
  let end = text.length;
  while (end && text[end - 1] === '#') end--;
  if (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t') text = text.slice(0, end).trim();
  return { depth: m[1].length, text };
}

// Where an ID or question is: "path:line" relative to the project folder; a Word file has no line numbers.
const refOf = (doc, n) => (doc.lines === false ? doc.name : `${doc.name}:${n}`);

// Every ID in some documents: key → { id (as first written), at: [refs] }.
function collectIds(docs, re) {
  const found = new Map();
  for (const doc of docs) {
    for (const line of doc.parsed) {
      for (const id of idsIn(line.text, re)) {
        const item = found.get(keyOf(id)) || found.set(keyOf(id), { id, at: [], lines: [] }).get(keyOf(id));
        const at = refOf(doc, line.n);
        if (!item.at.includes(at) && item.at.length < AT_MAX) item.at.push(at);
        item.lines.push(line);
      }
    }
  }
  return found;
}

// What an output line says about an ID: the line itself, or for a heading, the section under it up to the next heading.
function contextOf(lines, line) {
  if (!headingOf(line)) return [line.text];
  const i = lines.indexOf(line), out = [line.text];
  for (let j = i + 1; j < lines.length && !headingOf(lines[j]); j++) out.push(lines[j].text);
  return out;
}

// A heading that opens a list of open points.
const QUESTION_HEADING = /\b(open\s+(questions?|issues?|points?|items?)|outstanding\s+questions?|unresolved|questions?|assumptions?|tbd|tbc)\b/i;
const NOTHING = /^[-*+\d.)\s]*(none|n\/a|nil|nothing|no open (questions|issues|points))\.?$/i;
// A table's rule line, such as "| --- | :---: |". Checked cell by cell, so long runs of spaces stay linear.
function isTableRule(text) {
  let t = String(text).trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.includes('-') && t.split('|').every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}
// "| 1 | Who owns it? |" → "1 | Who owns it?"
function stripPipes(text) {
  let t = text;
  if (t.startsWith('|')) t = t.slice(1).trimStart();
  if (t.endsWith('|')) t = t.slice(0, -1).trimEnd();
  return t;
}
const MARKER = /\b(TBD|TODO)\b/;

// Lines under an "Open questions" / "Assumptions" / "TBD" heading, and any line containing TBD or TODO:
// { total, items } with at most LIST_MAX items.
function openQuestions(doc) {
  const items = [];
  let total = 0;
  const lines = doc.parsed;
  let level = 0; // the heading level of the open-questions section we are in, or 0
  lines.forEach((line, i) => {
    const h = headingOf(line);
    if (h) {
      if (level && h.depth <= level) level = 0;
      if (!level && QUESTION_HEADING.test(h.text.replace(/[*_`]/g, ''))) level = h.depth;
      return;
    }
    const text = line.text.trim();
    if (!text || line.code) return;
    const inSection = level && !NOTHING.test(text) && !isTableRule(text) && !isTableRule(lines[i + 1]?.text || 'x');
    if (!inSection && !MARKER.test(text)) return;
    total++;
    if (items.length < LIST_MAX) items.push({ text: stripPipes(text.replace(/^([-*+]|\d+[.)])\s+/, '')).slice(0, 200), at: refOf(doc, line.n) });
  });
  return { total, items };
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;
// The words in counted lines (code blocks left out), as `wordCount` and the output checks count them.
const wordsIn = (parsed) => (parsed.filter((l) => !l.code).map((l) => l.text).join('\n').match(WORD) || []).length;

// The counts for one stage, from documents already read: inputs [{ name, text, lines? }] and output { name, text }.
// Pure, so tests can run it on fixture Markdown.
function countFacts({ inputs = [], output, idPattern } = {}) {
  const re = idRegex(idPattern);
  const parse = (doc) => ({ ...doc, parsed: documentLines(doc.text) });
  const ins = inputs.map(parse), out = parse(output);
  const inputIds = collectIds(ins, re), outputIds = collectIds([out], re);
  const brief = ({ id, at }) => ({ id, at });
  const uncovered = [...inputIds].filter(([key]) => !outputIds.has(key)).map(([, v]) => brief(v));
  // An ID the inputs don't have is new unless its line (or the section under it, for a heading) names one they do.
  const fresh = [...outputIds].filter(([key, v]) => !inputIds.has(key)
    && !v.lines.some((line) => contextOf(out.parsed, line).some((t) => idsIn(t, re).some((x) => inputIds.has(keyOf(x)))))).map(([, v]) => brief(v));
  const questions = openQuestions(out);
  return {
    values: {
      uncoveredIds: uncovered.length, newIds: fresh.length, openQuestions: questions.total,
      wordCount: wordsIn(out.parsed), sections: out.parsed.filter((l) => headingOf(l)).length,
    },
    refs: { uncoveredIds: uncovered.slice(0, LIST_MAX), newIds: fresh.slice(0, LIST_MAX), openQuestions: questions.items },
  };
}

// Every ID in some documents ([{ name, text, lines? }], as countFacts takes them): [{ id, at: ["path:line", …] }], in the
// order first seen. IDs are compared without case.
function findIds(docs, idPattern) {
  return [...collectIds(docs.map((d) => ({ ...d, parsed: documentLines(d.text) })), idRegex(idPattern)).values()].map(({ id, at }) => ({ id, at }));
}

// A document to scan, or null when it isn't text Lumen can read (Word files are read without line numbers).
function readDocument(file, name) {
  try {
    if (fs.statSync(file).size > FILE_MAX) return null;
    if (TEXT_FILE.test(file)) return { name, text: fs.readFileSync(file, 'utf8') };
    if (WORD_FILE.test(file)) return { name, text: docxToText(file), lines: false };
  } catch { /* unreadable: left out of the count */ }
  return null;
}

// Gaps and untraced items from the first pinned workbook that looks like a traceability matrix, with Sheet!Cell refs.
async function traceFacts(workbooks, rel) {
  for (const file of workbooks.slice(0, 3)) {
    let r;
    try { r = await traceability().analyze(file); } catch { continue; }
    if (Object.keys(r.layersFound || {}).length < 2) continue;
    const item = (x, note) => ({ id: x.id, text: note || x.title || '', at: x.at });
    const gaps = r.findings.coverageGaps || [], orphans = r.findings.untracedItems || [];
    return {
      values: { traceGaps: gaps.length, traceOrphans: orphans.length },
      refs: { workbook: rel(file), rag: r.suggestedRag, gaps: gaps.slice(0, LIST_MAX).map((g) => item(g, g.missing)), orphans: orphans.slice(0, LIST_MAX).map((o) => item(o)) },
    };
  }
  return null;
}

// Count the facts for a stage from its files: `inputPaths` (earlier outputs, or the sources), its `outputPath`, and any
// pinned `workbookPaths`. Refs are relative to `workspace`. A stage whose workflow says what its output must have
// (`requires`) also gets `checks`: the output checks that failed (output-checks.js), [] when all pass. Throws when the
// output can't be read.
async function stageFacts({ workspace, inputPaths = [], outputPath, idPattern, workbookPaths = [], requires = null }) {
  const rel = (p) => path.relative(workspace, p).split(path.sep).join('/');
  const inputs = inputPaths.map((p) => readDocument(p, rel(p))).filter(Boolean);
  const text = fs.readFileSync(outputPath, 'utf8');
  const counted = countFacts({ inputs, output: { name: rel(outputPath), text }, idPattern });
  const trace = workbookPaths.length ? await traceFacts(workbookPaths, rel) : null;
  return {
    computedAt: Date.now(),
    values: { ...counted.values, ...(trace ? trace.values : {}) },
    refs: { ...counted.refs, ...(trace ? { trace: trace.refs } : {}) },
    ...(requires ? { checks: outputChecks().outputChecks(text, requires, rel(outputPath)) } : {}),
  };
}

// Move the refs that point into `file` by `delta` lines, after lines were added to (or removed from) its top, such as
// an approval stamp. Returns the facts.
function shiftRefs(facts, file, delta) {
  if (!delta || !facts?.refs) return facts;
  const move = (at) => { const m = /^(.*):(\d+)$/.exec(at); return m && m[1] === file ? `${file}:${Number(m[2]) + delta}` : at; };
  for (const key of ['uncoveredIds', 'newIds']) for (const item of facts.refs[key] || []) item.at = item.at.map(move);
  for (const q of facts.refs.openQuestions || []) q.at = move(q.at);
  for (const c of facts.checks || []) if (c.at) c.at = move(c.at);
  return facts;
}

module.exports = { DEFAULT_ID_PATTERN, FACTS, ID_PATTERN_MAX, OPS, countFacts, documentLines, findIds, headingOf, idPatternError, idRegex, idsIn, keyOf, readDocument, shiftRefs, stageFacts, wordsIn };
