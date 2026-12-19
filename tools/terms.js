// The program's own terms and acronyms, each with where it is defined (onboarding plan 31).
// Patterns: "Full Name (ABC)", "ABC (Full Name)", term/definition tables, lines under a glossary heading,
// plus French equivalents from an English-French glossary workbook. D2: contact details never survive scrub().

const fs = require('fs');
const path = require('path');
const governance = require('./governance');
const glossary = require('./glossary');
const excel = require('./excel');
const { scrub } = require('./people');
const { citePath } = require('./confine');

const SMALL = new Set(['of', 'and', 'the', 'for', 'de', 'et', 'la', 'le', 'du', 'des', 'to', 'in', 'a']);
const GLOSSARY_HEADING = /glossary|definitions|acronyms|terms/i;
const TERM_HEAD = /^(term|acronym|abbreviation)$/i;
const DEF_HEAD = /^(definition|meaning|description|expansion)$/i;
const GLOSSARY_FILE = /glossary|acronym|abbreviation|terms|definitions/i;

const walk = (dir, depth, out) => {
  if (depth > 6) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('~$') || e.name === 'node_modules') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, depth + 1, out); else if (e.isFile()) out.push(f);
  }
};

const plain = (s) => String(s || '').replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
const words = (s) => plain(s).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
const initials = (ws) => ws.filter((w) => !SMALL.has(w.toLowerCase())).map((w) => w[0]).join('').toLowerCase();
const sameExpansion = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const isAcronym = (s) => /^[A-Za-z][A-Za-z0-9&]{1,9}$/.test(s) && (s.match(/[A-Z]/g) || []).length >= 2;

/** "Full Name (ABC)": the letters of ABC are the initials of the words just before the bracket. */
function fullThenAcronym(line) {
  const out = [];
  for (const m of line.matchAll(/\(\s*([A-Za-z][A-Za-z0-9&]{1,9})\s*\)/g)) {
    const abc = m[1];
    if (!isAcronym(abc)) continue;
    const before = words(line.slice(0, m.index));
    let n = 0, i = before.length;
    while (i > 0 && n < abc.length) { i--; if (!SMALL.has(before[i].toLowerCase())) n++; }
    if (n < abc.length) continue;
    const run = before.slice(i);
    if (SMALL.has(run[0].toLowerCase()) || initials(run) !== abc.toLowerCase()) continue;
    out.push({ term: abc, expansion: run.join(' ') });
  }
  return out;
}

/** "ABC (Full Name)": the same check, reversed. */
function acronymThenFull(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![\w-])([A-Z][A-Za-z0-9&]{1,9})\s*\(([^()]{3,80})\)/g)) {
    if (!isAcronym(m[1])) continue;
    const inner = words(m[2]);
    if (inner.length < 2 || SMALL.has(inner[0].toLowerCase()) || initials(inner) !== m[1].toLowerCase()) continue;
    out.push({ term: m[1], expansion: inner.join(' ') });
  }
  return out;
}

const looksLikeTerm = (t) => t && t.length <= 60 && words(t).length <= 6;

/** Terms found in one text: [{ term, expansion?, definition?, line, heading }]. */
function termsInText(text) {
  const { lines, tables } = governance.scan(text);
  const found = [];
  for (const l of lines) {
    for (const x of [...fullThenAcronym(l.text), ...acronymThenFull(l.text)]) found.push({ ...x, line: l.line, heading: l.heading });
  }
  for (const t of tables) {
    const ti = t.header.findIndex((h) => TERM_HEAD.test(plain(h)));
    const di = t.header.findIndex((h) => DEF_HEAD.test(plain(h)));
    if (ti < 0 || di < 0) continue;
    const isExp = /^expansion$/i.test(plain(t.header[di]));
    t.rows.forEach((r, k) => {
      const term = plain(r[ti]), def = plain(r[di]);
      if (term && def) found.push({ term, [isExp ? 'expansion' : 'definition']: def, line: t.line + 2 + k, heading: t.heading });
    });
  }
  for (const l of lines) {
    if (!GLOSSARY_HEADING.test(l.heading) || /^\s*\|/.test(l.text) || /^\s*#/.test(l.text)) continue;
    const m = /^\s*(?:[-*+]\s+)?\*\*([^*]+)\*\*\s*[-–—:]\s*(.+)$/.exec(l.text) || /^\s*(?:[-*+]\s+)?([^:|*]{1,60}):\s+(.+)$/.exec(l.text);
    if (!m) continue;
    const term = plain(m[1]), def = plain(m[2]);
    if (looksLikeTerm(term) && def) found.push({ term, definition: def, line: l.line, heading: l.heading });
  }
  return found;
}

/** Terms from every sheet with a term column and a definition column. */
async function termsInWorkbook(file) {
  const wb = await excel.open(file);
  const found = [];
  for (const ws of wb.worksheets) {
    const headers = [];
    ws.getRow(1).eachCell((c, n) => { headers[n] = excel.cellText(c).trim(); });
    const ti = headers.findIndex((h) => h && TERM_HEAD.test(h)), di = headers.findIndex((h) => h && DEF_HEAD.test(h));
    if (ti < 1 || di < 1) continue;
    const isExp = /^expansion$/i.test(headers[di]);
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r === 1) return;
      const term = plain(excel.cellText(row.getCell(ti))), def = plain(excel.cellText(row.getCell(di)));
      if (term && def) found.push({ term, [isExp ? 'expansion' : 'definition']: def, at: `${ws.name}!A${r}`, heading: ws.name });
    });
  }
  return found;
}

/** Read the folder's terms. `files` (root-relative or absolute) defaults to everything under root. */
async function readTerms(root, files) {
  const warnings = [];
  let all = files && files.length ? files.map((f) => path.resolve(root, f)) : (() => { const o = []; walk(root, 0, o); return o; })();
  all = all.filter((f) => fs.existsSync(f) && !/\(proposed\)/i.test(path.basename(f)));
  const by = new Map(); // lower-case term -> { term, expansions: Map, definition, sources }
  const add = (x, file) => {
    const term = scrub(x.term);
    if (!term) return;
    const key = term.toLowerCase();
    if (!by.has(key)) by.set(key, { term, expansions: [], definition: undefined, sources: [] });
    const e = by.get(key);
    const s = { file: citePath(root, file), ...(x.at ? { at: x.at } : {}), ...(x.line ? { line: x.line } : {}), ...(x.heading ? { heading: scrub(x.heading) } : {}) };
    if (!e.sources.some((o) => o.file === s.file && o.line === s.line && o.at === s.at)) e.sources.push(s);
    if (x.expansion) {
      const exp = scrub(x.expansion);
      const hit = e.expansions.find((o) => sameExpansion(o.expansion, exp));
      if (hit) { if (!hit.sources.some((o) => o.file === s.file && o.line === s.line && o.at === s.at)) hit.sources.push(s); } else e.expansions.push({ expansion: exp, sources: [s] });
    }
    if (x.definition && !e.definition) e.definition = scrub(x.definition);
  };

  const frTables = [];
  for (const f of all) {
    try {
      if (/\.(md|markdown|txt|docx)$/i.test(f)) for (const x of termsInText(governance.readText(f))) add(x, f);
      else if (/\.xlsx$/i.test(f) && GLOSSARY_FILE.test(path.basename(f))) {
        for (const x of await termsInWorkbook(f)) add(x, f);
        try { frTables.push(await glossary.readGlossary(f)); } catch { /* not an English-French glossary */ }
      }
    } catch (e) { warnings.push(scrub(`${path.basename(f)}: ${e.message || e}`)); }
  }

  const terms = [], conflicts = [];
  for (const e of by.values()) {
    const t = { term: e.term, sources: e.sources };
    if (e.expansions.length === 1) t.expansion = e.expansions[0].expansion;
    if (e.definition) t.definition = e.definition;
    const lower = (s) => String(s || '').toLowerCase();
    const fr = [];
    for (const g of frTables) for (const r of g) if (lower(r.en) === lower(e.term) || (t.expansion && lower(r.en) === lower(t.expansion))) for (const v of r.fr) if (!fr.includes(v)) fr.push(v);
    if (fr.length) t.fr = fr;
    if (e.expansions.length > 1) {
      t.conflict = true;
      conflicts.push({ term: e.term, expansions: e.expansions, sources: e.expansions.flatMap((x) => x.sources) });
    }
    terms.push(t);
  }
  terms.sort((a, b) => a.term.localeCompare(b.term));
  return { terms, conflicts, warnings };
}

/** Exact match on the term (case-insensitive), then by prefix, then by the expansion containing the query. */
function lookupTerm(terms, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return [];
  const out = [];
  const take = (pred) => { for (const t of terms || []) if (!out.includes(t) && pred(t)) out.push(t); };
  take((t) => t.term.toLowerCase() === s);
  take((t) => t.term.toLowerCase().startsWith(s));
  take((t) => String(t.expansion || '').toLowerCase().includes(s));
  return out;
}

module.exports = { readTerms, lookupTerm };
