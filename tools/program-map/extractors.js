'use strict';
// Program map extractors: one per kind of file. Each turns a file into the items it defines (nodes) and the links it
// writes (edges), every link with the place it is written (its site). They reuse the tools' own readers, so the map
// reads a file the same way the tool for that file does.
//
// Each extractor is { name, match(rel, ext, sniff), extract(full, ctx) }. build.js tries them in order and the first
// whose match is true and whose extract returns a result wins; extract returns null for "not mine after all" (the
// reader found nothing in it, or refused its layout), and the next one is tried. Any other error is the file's error.
//
// Edges point from the citing item to the cited one (US-031 → FD-012). A mention in a document that is not inside a
// definition is cited by the document itself, DOC:<rel>.
//
// A definition site also carries its fingerprint (hash, body; see changes.js): a heading's section body, a table row's
// or workbook row's cells as "Header: value" lines. Workbook rows are fingerprinted after extraction (fingerprintRows),
// from the row the definition's cell is on. Mention sites carry none.

const fs = require('fs');
const path = require('path');
const ids = require('../ids');
const excel = require('../excel');
const traceability = require('../traceability');
const project = require('../project');
const status = require('../status');
const controls = require('../controls');
const qe = require('../tests');
const backlog = require('../backlog');
const change = require('../change');
const governance = require('../governance');
const openapi = require('../openapi');
const pdf = require('../pdf');
const { fingerprint, rowText } = require('./changes');

const KIND = { ...Object.fromEntries(ids.FAMILIES.map((f) => [f.family, f.kind])), DOC: 'Document', CIA: 'Change impact', OTHER: 'Item' };
const EXTERNAL = new Set(ids.FAMILIES.filter((f) => f.external).map((f) => f.family));
const WORKBOOK = new Set(['.xlsx', '.xlsm', '.csv']);
const TEXT = new Set(['.md', '.markdown', '.txt', '.docx', '.docm']);
const PDF = '.pdf';
// Families a generic scan looks for. RAID here means DEC-/ACT- only: single letters (R-1, A-2) are read from a RAID
// workbook's ID column and nowhere else. Security documents also hold control IDs (AC-2); which file is one is decided
// by its own name, not its folder's. build.js keeps a control found there only when a matrix or control workbook lists it.
const DEFAULT = ['REQ', 'FD', 'TD', 'US', 'TC', 'ADR', 'RAID', 'TASK', 'ADO'];
const SECURITY = [...DEFAULT, 'CTRL'];
const isSecurityDoc = (rel) => /secur|control|sctm|\bsdd\b|privacy|threat/i.test(path.posix.basename(rel));
const familiesFor = (rel) => (isSecurityDoc(rel) ? SECURITY : DEFAULT);

/**
 * The IDs of `families` in a text. A CTRL scan claims any XX-n token, so controls are scanned on their own and only
 * where no other family matched (DEC-4 stays a decision); RAID single letters are never scanned in text.
 */
function found(text, families = DEFAULT) {
  const base = ids.idsIn(text).filter((m) => families.includes(m.family));
  if (!families.includes('CTRL')) return base;
  const overlaps = (c) => base.some((b) => c.index < b.index + b.raw.length && b.index < c.index + c.raw.length);
  return [...base, ...ids.idsIn(text, { families: ['CTRL'] }).filter((c) => !overlaps(c))].sort((a, b) => a.index - b.index);
}

const colLetter = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------ shapes (all sites and nodes are made here)
/**
 * Where something is written: { file, at?, heading?, line?, text } with at most 200 characters of context. A
 * definition's site is given its `body` (the definition's text) and gets { hash, body } from it.
 */
function site(file, { at, heading, line, text, body } = {}) {
  const s = { file };
  if (at) s.at = at;
  if (heading) s.heading = heading;
  if (line) s.line = line;
  s.text = oneLine(text).slice(0, 200);
  if (body != null) Object.assign(s, fingerprint(body));
  return s;
}
function node(id, family, title, def) {
  const n = { id, family, kind: KIND[family] || family, title: oneLine(title).slice(0, 200), defs: def ? [def] : [] };
  if (EXTERNAL.has(family)) n.external = true;
  return n;
}
const edge = (from, to, type, how, s) => ({ from, to, type, how, site: s });
const docId = (rel) => `DOC:${rel}`;
const docNode = (rel) => node(docId(rel), 'DOC', path.posix.basename(rel), site(rel, { line: 1, text: path.posix.basename(rel) }));

/**
 * The canonical ID of a whole cell or token, when it belongs to one of `families`: { id, family } or null. A RAID
 * single letter (R-1) counts only with `single` (a RAID workbook's ID column).
 */
function idOf(raw, families, { single = false } = {}) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const family = ids.familyOf(s);
  if (family === 'RAID' && !single && /^[RIDA]-/i.test(s)) return null;
  if (family && families.includes(family)) { const id = ids.canon(s, family); if (id) return { id, family }; }
  return null;
}
/** The ID a heading or cell starts with ("FD-012 Photo upload" → FD-012), with the rest as its title. */
function leadingId(text, families) {
  const t = String(text ?? '').replace(/^[\s*_`§]+/, '');
  const [first] = found(t, families);
  if (!first || first.index !== 0) return null;
  return { id: first.id, family: first.family, title: t.slice(first.raw.length).replace(/^[\s:.\-—–|)*_`]+/, '').trim() };
}
const plainTask = (raw) => {
  const s = String(raw ?? '').trim();
  const m = /^(?:task\s*)?#?\s*(\d+)$/i.exec(s);
  return m ? `TASK-${+m[1]}` : ids.canon(s, 'TASK');
};

// A result with the self-links and repeated links taken out.
function result(nodes, edges) {
  const seen = new Set();
  const out = [];
  for (const e of edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    const k = [e.from, e.to, e.type, e.site.at || '', e.site.line || ''].join('|');
    if (!seen.has(k)) { seen.add(k); out.push(e); }
  }
  return { nodes, edges: out };
}

// Mentions of IDs in a piece of text, cited by `from`.
function mentions(from, text, families, s, how = 'text', skip = []) {
  return found(text, families).filter((m) => !skip.includes(m.id)).map((m) => edge(from, m.id, 'mentions', how, s));
}

// A reader that refuses the layout (a friendly message) means the file is not of its kind.
async function orNull(fn) {
  try { return await fn(); } catch (e) { if (e && e.friendly) return null; throw e; }
}

// ------------------------------------------------------------------ sniffing
/**
 * What build.js reads once per file so extractors can match cheaply: for a workbook the opened workbook and the first
 * ten rows of every sheet as text; for .xml/.yaml/.yml/.json the first 8 KB of text. Throws when the file can't be read.
 */
async function sniff(full, ext) {
  if (WORKBOOK.has(ext)) {
    const wb = await excel.open(full);
    const sheets = wb.worksheets.filter((ws) => ws.state !== 'veryHidden').map((ws) => {
      const rows = [];
      for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
        const cells = [];
        ws.getRow(r).eachCell((c, n) => { cells[n] = String(excel.cellText(c)).trim(); });
        rows.push(Array.from(cells, (c) => c || ''));
      }
      return { name: ws.name, rows };
    });
    return { wb, sheets };
  }
  if (['.xml', '.yaml', '.yml', '.json'].includes(ext)) {
    const fd = fs.openSync(full, 'r');
    try { const buf = Buffer.alloc(8192); const n = fs.readSync(fd, buf, 0, buf.length, 0); return { head: buf.toString('utf8', 0, n) }; } finally { fs.closeSync(fd); }
  }
  return {};
}
const headersIn = (sheet, rows = 1) => sheet.rows.slice(0, rows).flat();
const anySheet = (sn, test) => !!(sn && sn.sheets && sn.sheets.some(test));
const hasHeader = (sheet, re, rows = 1) => headersIn(sheet, rows).some((h) => h && re.test(h));

// ------------------------------------------------------------------ extractors
const LAYER_FAMILY = { BR: 'REQ', RR: 'REQ', FD: 'FD', TD: 'TD', BL: 'US', TC: 'TC' };
const layerOf = (name) => (traceability.LAYERS.find((l) => l.re.test(name)) || {}).key;

const trm = {
  name: 'trm',
  match: (rel, ext, sn) => WORKBOOK.has(ext) && !!sn.sheets && (
    new Set(sn.sheets.map((s) => layerOf(s.name)).filter(Boolean)).size >= 2
    || sn.sheets.some((s) => /matrix|\brtm\b|\btrm\b|trace/i.test(s.name) && new Set(headersIn(s, 10).map(layerOf).filter(Boolean)).size >= 2)),
  async extract(full, { rel }) {
    const { nodes: items, links } = await traceability.readTrm(full);
    if (!items.length) return null;
    const known = new Map();
    const idFor = (raw, layer) => {
      const hit = idOf(raw, ['REQ', 'FD', 'TD', 'US', 'TC', 'TASK', 'ADO']);
      if (hit) return hit;
      if (layer === 'BL' && /^\d+$/.test(String(raw).trim())) return { id: `ADO-${+raw}`, family: 'ADO' };
      return { id: String(raw).trim().toUpperCase(), family: LAYER_FAMILY[layer] || 'REQ' };
    };
    const nodes = items.map((n) => {
      const { id, family } = idFor(n.id, n.layer);
      known.set(n.id.toUpperCase(), { id, title: n.title });
      return node(id, family, n.title, site(rel, { at: n.at, text: `${id} ${n.title}` }));
    });
    const edges = links.map((l) => {
      const from = known.get(l.from.toUpperCase()), to = known.get(l.to.toUpperCase());
      return edge(from.id, to.id, 'traces', 'column', site(rel, { at: l.at, text: `${from.id} traces to ${to.id} ${to.title}` }));
    });
    return result(nodes, edges);
  },
};

const plan = {
  name: 'plan',
  match: (rel, ext, sn) => ext === '.xml' && /<Project[\s>]/.test(sn.head || ''),
  async extract(full, { rel }) {
    const p = await orNull(() => project.readPlan(full, { includeNotes: true }));
    if (!p) return null;
    const nodes = [], edges = [];
    for (const t of p.tasks) {
      const id = `TASK-${t.id}`, at = `task #${t.id}`;
      nodes.push(node(id, 'TASK', t.name, site(rel, { at, text: `${t.wbs} ${t.name}` })));
      for (const pred of String(t.predecessors || '').split(',').map((x) => /^(\d+)/.exec(x.trim())).filter(Boolean)) {
        edges.push(edge(id, `TASK-${+pred[1]}`, 'depends', 'field', site(rel, { at, text: `${t.name}: predecessors ${t.predecessors}` })));
      }
      edges.push(...mentions(id, `${t.name}\n${t.notes || ''}`, DEFAULT, site(rel, { at, text: `${t.name} ${t.notes || ''}` }), 'field', [id]));
    }
    return result(nodes, edges);
  },
};

const RAID_SHEET = /risk|issue|decision|depend|assum|action|raid/i;
const raid = {
  name: 'raid',
  match: (rel, ext, sn) => WORKBOOK.has(ext) && (anySheet(sn, (s) => RAID_SHEET.test(s.name)) || /raid|risk|issue/i.test(path.posix.basename(rel))),
  async extract(full, { rel }) {
    const items = await orNull(() => status.readRaid(full));
    if (!items || !items.length) return null;
    const nodes = [], edges = [];
    for (const it of items) {
      const at = it.source.ref;
      const synthetic = it.id === `${at.split('!')[0]}-${/\d+$/.exec(at)[0]}`; // no ID column: readRaid names the row
      const known = synthetic ? null : idOf(it.id, ['RAID'], { single: true }) || (/^[A-Za-z]{1,8}[-_.]?\d+$/.test(it.id.trim()) ? { id: it.id.trim().toUpperCase(), family: 'RAID' } : null);
      const from = known ? known.id : docId(rel);
      if (known) nodes.push(node(known.id, 'RAID', it.title, site(rel, { at, text: `${known.id} ${it.title}` })));
      const task = it.relatedTask ? plainTask(it.relatedTask) : null;
      if (task) edges.push(edge(from, task, 'mentions', 'column', site(rel, { at, text: `${it.title} (related task ${it.relatedTask})` })));
      edges.push(...mentions(from, `${it.title}\n${it.action}`, DEFAULT, site(rel, { at, text: `${it.title} ${it.action}` }), 'text', [from]));
    }
    return result(nodes, edges);
  },
};

const sctm = {
  name: 'sctm',
  match: (rel, ext, sn) => WORKBOOK.has(ext) && anySheet(sn, (s) => hasHeader(s, /^control/i) && hasHeader(s, /statement|implementation|status|^state$/i)),
  async extract(full, ctx) {
    const { rel } = ctx;
    const book = await orNull(() => controls.readSctm(full));
    if (!book || !book.rows.length) return null;
    const docs = await ctx.designDocs();
    const cell = (col, row, fallback) => (col ? `${book.sheet}!${colLetter(col)}${row}` : fallback);
    const nodes = [], edges = [];
    for (const r of book.rows) {
      nodes.push(node(r.control, 'CTRL', r.title, site(rel, { at: r.at, text: `${r.control} ${r.title}` })));
      if (r.designReference) {
        const s = site(rel, { at: cell(book.map.design, r.row, r.at), text: r.designReference });
        const c = controls.citation(r.designReference, docs);
        if (c.ok) { const lead = leadingId(c.heading, DEFAULT); edges.push(edge(r.control, lead ? lead.id : docId(c.file), 'traces', 'column', s)); }
        for (const m of found(r.designReference)) edges.push(edge(r.control, m.id, 'traces', 'column', s));
      }
      for (const ev of r.evidence) {
        const found = ctx.resolve(ev);
        if (found) edges.push(edge(docId(found), r.control, 'evidences', 'column', site(rel, { at: cell(book.map.evidence, r.row, r.at), text: ev })));
      }
    }
    return result(nodes, edges);
  },
};

const tests = {
  name: 'tests',
  match: (rel, ext, sn) => (ext === '.xlsx' || ext === '.xlsm') && anySheet(sn, (s) => s.rows.some((row) => row.some((h) => /^title$/i.test(h)) && row.some((h) => /^(step action|action)$/i.test(h)))),
  async extract(full, { rel }) {
    const cases = await orNull(() => qe.readTestCases(full));
    if (!cases || !cases.length) return null;
    const nodes = [], edges = [];
    for (const c of cases) {
      const id = (idOf(c.id, ['TC']) || { id: c.id.trim().toUpperCase() }).id;
      nodes.push(node(id, 'TC', c.title, site(rel, { at: c.at, text: `${id} ${c.title}` })));
      const s = site(rel, { at: c.at, text: `${id} traces to ${c.tracesTo.join(', ')}` });
      for (const t of c.tracesTo) { const hit = idOf(t, ['REQ', 'FD', 'TD', 'US', 'TC', 'ADO', 'TASK']); if (hit) edges.push(edge(id, hit.id, 'traces', 'column', s)); }
    }
    return result(nodes, edges);
  },
};

const backlogEx = {
  name: 'backlog',
  match: (rel, ext, sn) => WORKBOOK.has(ext) && anySheet(sn, (s) => hasHeader(s, /^(work item )?id$/i) && hasHeader(s, /^state$/i)),
  async extract(full, { rel, sniff: sn }) {
    const book = await orNull(() => backlog.readBacklog(full));
    if (!book || !book.items.length) return null;
    const head = (sn.sheets.find((s) => s.name === book.sheet) || { rows: [[]] }).rows[0];
    const idCol = head.findIndex((h) => /^(work item )?id$/i.test(h || ''));
    const nodes = [], edges = [];
    for (const it of book.items) {
      const id = /^\d+$/.test(it.id) ? `ADO-${+it.id}` : (idOf(it.id, ['ADO', 'US']) || { id: it.id.toUpperCase() }).id;
      const family = ids.familyOf(id) || 'ADO';
      const at = `${book.sheet}!${colLetter(idCol > 0 ? idCol : 1)}${it.row}`;
      nodes.push(node(id, family, it.title, site(rel, { at, text: `${it.type} ${it.id} ${it.title}` })));
      if (it.tags) edges.push(...found(it.tags, DEFAULT.filter((f) => f !== 'TASK')).map((m) => edge(id, m.id, 'traces', 'column', site(rel, { at, text: `Tags: ${it.tags}` }))));
      const ref = it.planTask || book.mapping.get(it.id);
      const task = ref ? plainTask(ref) : (found(it.tags, ['TASK'])[0] || found(it.title, ['TASK'])[0] || {}).id;
      if (task) edges.push(edge(id, task, 'depends', 'column', site(rel, { at, text: `${it.title} (plan task ${ref || task})` })));
    }
    return result(nodes, edges);
  },
};

const cia = {
  name: 'cia',
  match: (rel, ext, sn) => WORKBOOK.has(ext) && anySheet(sn, (s) => hasHeader(s, /stakeholder|^group$|audience|business unit/i) && hasHeader(s, /impact level|^level$|rating|severity|^impact/i)),
  async extract(full, { rel }) {
    const book = await orNull(() => change.readImpacts(full));
    if (!book || !book.impacts.length) return null;
    const nodes = [], edges = [];
    for (const i of book.impacts) {
      const at = String(i.at).split(' › ').pop();
      const id = i.id ? i.id.trim().toUpperCase() : null;
      if (id) nodes.push(node(id, 'CIA', i.change, site(rel, { at, text: `${id} ${i.change}` })));
      const text = [i.change, i.process, i.gap, i.type, i.source, i.quote].filter(Boolean).join('\n');
      edges.push(...mentions(id || docId(rel), text, DEFAULT, site(rel, { at, text }), 'text', [id]));
    }
    return result(nodes, edges);
  },
};

const adr = {
  name: 'adr',
  match: (rel, ext) => (ext === '.md' || ext === '.markdown') && (rel.split('/').slice(0, -1).some((d) => /^adrs?$/i.test(d)) || /^ADR[-_ ]?\d/i.test(path.posix.basename(rel))),
  async extract(full, { rel }) {
    const text = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
    const a = governance.parseAdr(text, full);
    if (!a.id) return null;
    const { lines, headings } = governance.scan(text);
    const title = headings.find((h) => h.level === 1) || headings[0];
    const body = lines.filter((l) => !title || l.line !== title.line).map((l) => l.text).join('\n');
    const nodes = [node(a.id, 'ADR', a.title, site(rel, { heading: title && title.text, line: title ? title.line : 1, text: `${a.id} ${a.title}`, body }))];
    const lineOf = (id) => lines.find((l) => found(l.text, ['ADR']).some((m) => m.id === id)) || { line: 1, text: '' };
    const at = (l) => site(rel, { heading: l.heading, line: l.line, text: l.text });
    const edges = a.supersedes.map((s) => edge(a.id, s, 'supersedes', 'field', at(lineOf(s))));
    if (a.supersededBy) edges.push(edge(a.supersededBy, a.id, 'supersedes', 'field', at(lineOf(a.supersededBy))));
    const skip = [a.id, ...a.supersedes, a.supersededBy].filter(Boolean);
    for (const l of lines) edges.push(...mentions(a.id, l.text, DEFAULT, at(l), 'text', skip));
    return result(nodes, edges);
  },
};

const openapiEx = {
  name: 'openapi',
  match: (rel, ext, sn) => ['.yaml', '.yml', '.json'].includes(ext) && /^\s*["']?openapi["']?\s*:/m.test(sn.head || ''),
  async extract(full, { rel }) {
    const parsed = openapi.parseSpecText(fs.readFileSync(full, 'utf8'), path.basename(full));
    const { operations } = openapi.validateSpec(parsed.doc, { lines: parsed.lines });
    const lineOf = (...parts) => parsed.lines.get(openapi.jsonPath(parts));
    const nodes = [], edges = [];
    for (const o of operations) {
      if (!o.operationId) continue;
      const id = `API:${o.operationId}`, m = o.method.toLowerCase();
      const label = `${o.method} ${o.path}`;
      nodes.push(node(id, 'API', o.summary || label, site(rel, { at: label, line: lineOf('paths', o.path, m, 'operationId') || lineOf('paths', o.path, m), text: `${o.operationId}: ${o.summary}` })));
      const s = site(rel, { at: label, line: lineOf('paths', o.path, m, 'x-traces-to') || lineOf('paths', o.path, m), text: `x-traces-to: ${o.tracesTo.join(', ')}` });
      for (const t of o.tracesTo) { const hit = idOf(t, DEFAULT); if (hit) edges.push(edge(id, hit.id, 'traces', 'field', s)); }
    }
    return result(nodes, edges);
  },
};

const ID_HEADER = /^(id|ref|#|key)$/i;
const TITLE_HEADER = /title|name|summary|statement|requirement|description/i;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*$/;
// The body of the heading on lines[i]: the lines after it up to the next heading of the same or a higher level.
function sectionBody(lines, i, level) {
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    const h = HEADING.exec(lines[j].text);
    if (h && h[1].length <= level) break;
    out.push(lines[j].text);
  }
  return out.join('\n');
}

const text = {
  name: 'text',
  match: (rel, ext) => TEXT.has(ext),
  async extract(full, { rel }) {
    const families = familiesFor(rel);
    const { lines } = governance.scan(governance.readText(full));
    const nodes = [], edges = [];
    const stack = []; // [{ level, id }] the headings above the current line
    let table = null; // { header, idCol, titleCol }
    const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    lines.forEach((l, i) => {
      const s = site(rel, { heading: l.heading, line: l.line, text: l.text });
      const h = HEADING.exec(l.text);
      let from = null, own = null;
      if (h) {
        table = null;
        const level = h[1].length;
        while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
        const lead = leadingId(l.heading, families);
        stack.push({ level, id: lead ? lead.id : null });
        if (lead) { own = lead.id; nodes.push(node(lead.id, lead.family, lead.title, site(rel, { heading: l.heading, line: l.line, text: l.text, body: sectionBody(lines, i, level) }))); }
      } else if (/^\s*\|.*\|\s*$/.test(l.text)) {
        const row = cells(l.text);
        if (!table) table = { header: row, idCol: row.findIndex((c) => ID_HEADER.test(c)), titleCol: row.findIndex((c) => TITLE_HEADER.test(c)) };
        else if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(l.text) && table.idCol >= 0) {
          const hit = idOf(row[table.idCol], families);
          if (hit) {
            own = hit.id;
            const title = row[table.titleCol >= 0 && table.titleCol !== table.idCol ? table.titleCol : row.findIndex((c, i) => i !== table.idCol && c)] || '';
            const body = rowText(row.map((c, k) => [table.header[k], c]));
            nodes.push(node(hit.id, hit.family, title, site(rel, { heading: l.heading, line: l.line, text: l.text, body })));
          }
        }
      } else table = null;
      from = own || ([...stack].reverse().find((x) => x.id) || {}).id || docId(rel);
      edges.push(...mentions(from, l.text, families, s, 'text', [from, own]));
    });
    return result(nodes, edges);
  },
};

// A PDF: its headings (text in a larger font than the body) define what they start with, as in a Word document. Word's
// automatic heading numbers are text in a PDF ("2.3 FD-003 Logout"), so a number in front of the ID is passed over.
// Each place is the heading above it with its page ("FD-012 Photo upload (page 3)", or "page 3" above any heading); line
// numbers are not given, since a PDF has none of its own. A section's text is fingerprinted with its lines joined by spaces: the line breaks in a PDF are only where the
// text wrapped, so a change of margins or font alone is not a change of the section.
const HEADING_NUMBER = /^\d+(\.\d+)*\.?\s+(?=\S)/;
const pdfPlace = (heading, page) => (heading ? `${heading} (page ${page})` : `page ${page}`);
const pdfDoc = {
  name: 'pdf',
  match: (rel, ext) => ext === PDF,
  async extract(full, { rel }) {
    const families = familiesFor(rel);
    const lines = await pdf.pdfLines(full);
    const nodes = [], edges = [];
    const stack = []; // [{ level, id, text }] the headings above the current line
    lines.forEach((l, i) => {
      let own = null;
      if (l.level) {
        while (stack.length && stack[stack.length - 1].level >= l.level) stack.pop();
        const lead = leadingId(l.text.replace(HEADING_NUMBER, ''), families);
        stack.push({ level: l.level, id: lead ? lead.id : null, text: l.text });
        if (lead) {
          own = lead.id;
          const body = [];
          for (let j = i + 1; j < lines.length && !(lines[j].level && lines[j].level <= l.level); j++) body.push(lines[j].text);
          nodes.push(node(lead.id, lead.family, lead.title, site(rel, { at: pdfPlace(l.text, l.page), heading: l.text, text: l.text, body: body.join(' ') })));
        }
      }
      const heading = l.level ? l.text : (stack[stack.length - 1] || {}).text;
      const from = own || ([...stack].reverse().find((x) => x.id) || {}).id || docId(rel);
      edges.push(...mentions(from, l.text, families, site(rel, { at: pdfPlace(heading, l.page), heading, text: l.text }), 'text', [from, own]));
    });
    return result(nodes, edges);
  },
};

const sheet = {
  name: 'sheet',
  match: (rel, ext) => WORKBOOK.has(ext),
  async extract(full, { rel, sniff: sn }) {
    const families = familiesFor(rel);
    const nodes = [], edges = [];
    for (const ws of sn.wb.worksheets.filter((w) => w.state !== 'veryHidden')) {
      const peek = sn.sheets.find((s) => s.name === ws.name) || { rows: [] };
      const hr = peek.rows.findIndex((row) => row.filter(Boolean).length >= 2) + 1;
      const head = hr > 0 ? peek.rows[hr - 1] : [];
      const idCol = head.findIndex((h) => ID_HEADER.test(h || ''));
      const titleCol = head.findIndex((h, i) => i !== idCol && TITLE_HEADER.test(h || ''));
      ws.eachRow({ includeEmpty: false }, (row, r) => {
        if (r <= hr) return;
        const textAt = (c) => String(excel.cellText(row.getCell(c))).trim();
        let own = null;
        if (idCol > 0) {
          const hit = idOf(textAt(idCol), families);
          if (hit) {
            own = hit.id;
            const title = titleCol > 0 ? textAt(titleCol) : '';
            nodes.push(node(hit.id, hit.family, title, site(rel, { at: `${ws.name}!${colLetter(idCol)}${r}`, text: `${hit.id} ${title}` })));
          }
        }
        row.eachCell((c, n) => {
          const t = String(excel.cellText(c));
          if (!t || (n === idCol && own)) return;
          edges.push(...mentions(own || docId(rel), t, families, site(rel, { at: `${ws.name}!${colLetter(n)}${r}`, text: t }), 'text', [own]));
        });
      });
    }
    return result(nodes, edges);
  },
};

const EXTRACTORS = [trm, plan, raid, sctm, tests, backlogEx, cia, adr, openapiEx, text, pdfDoc, sheet];

// ------------------------------------------------------------------ workbook row fingerprints
// The other cells of a merged range repeat its text; they are read once, at the range's first cell.
const mergedCopy = (cell) => cell.isMerged && cell.master && cell.master.address !== cell.address;
const cellValue = (cell) => (mergedCopy(cell) ? '' : String(excel.cellText(cell)).replace(/ ⟨=.*⟩$/, '').trim());
// A sheet's header row: the first of its first ten rows with at least two filled cells (as the readers find it).
function headerOf(ws) {
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const cells = [];
    for (let c = 1; c <= ws.columnCount; c++) cells.push(cellValue(ws.getRow(r).getCell(c)));
    if (cells.filter(Boolean).length >= 2) return { r, cells };
  }
  return null;
}

/**
 * Gives each workbook definition that is not fingerprinted yet the fingerprint of the row its cell (Sheet!C5) is on:
 * the row's cells under their headers, ignored columns (Last updated, Reviewer, ...) left out.
 */
function fingerprintRows(nodes, wb) {
  const heads = new Map();
  for (const n of nodes) {
    for (const d of n.defs) {
      const m = d.hash || !d.at ? null : /^(.+)!\$?([A-Z]+)\$?(\d+)$/.exec(d.at);
      const ws = m && wb.getWorksheet(m[1]);
      if (!ws) continue;
      if (!heads.has(ws.name)) heads.set(ws.name, headerOf(ws));
      const head = heads.get(ws.name), r = +m[3];
      if (!head || r <= head.r) continue;
      const row = ws.getRow(r), cells = [];
      for (let c = 1; c <= ws.columnCount; c++) cells.push([head.cells[c - 1], cellValue(row.getCell(c))]);
      Object.assign(d, fingerprint(rowText(cells)));
    }
  }
  return nodes;
}

module.exports = { EXTRACTORS, sniff, site, node, edge, docId, docNode, found, fingerprintRows, KIND, TEXT, PDF, WORKBOOK };
