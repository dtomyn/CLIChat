// Onboarding (plan 31): reading paths per role through the program's own documents, and the ten-minute version.
// Paths come from defaults/onboarding-paths.json (seeded into the store as `onboarding-paths`). Which file a step means
// follows D5: a Knowledge Inventory workbook first (Approved or Current rows preferred), else file names per step, with the
// Knowledge/ folder first and the newest first. A "(proposed)" or "(updated)" copy is never picked (it may be listed as an
// alternative when its original is missing).
// The ten-minute version is a computed skeleton (D6): every fact is read by code and carries its site; the AI only
// supplies the optional "In short" text per section, labelled "Summary written by Lumen".

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const governance = require('./governance');
const project = require('./project');
const status = require('./status');
const release = require('./release');
const { readPeople, scrub, isLumenOutput } = require('./people');
const raid = require('./raid');
const { readTerms } = require('./terms');
const { citePath } = require('./confine');

const PATHS_FILE = path.join(__dirname, '..', 'defaults', 'onboarding-paths.json');
const DOC_EXT = /\.(md|markdown|txt|docx|doc|pdf|pptx|xlsx|xlsm|csv|xml|mpp|vtt)$/i;
const COPY = /\s*\((proposed|updated)\)/i;
const TEMPLATES = /(^|\/)templates?\//i;
const KNOWLEDGE = /(^|\/)knowledge\//i;
const INVENTORY_NAME = /knowledge inventory|source register/i;
const PREFERRED = /\b(approved|current|final|published|baselined?|signed[- ]off)\b/i;
const RETIRED = /\b(superseded|retired|withdrawn|archived|obsolete|deprecated|replaced)\b/i;
const NOT_FOUND = 'Not found in this notebook';
const LABEL = 'Summary written by Lumen';
const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });

// ------------------------------------------------------------------ paths
/** The built-in reading paths, as shipped. */
const loadPaths = () => JSON.parse(fs.readFileSync(PATHS_FILE, 'utf8'));

/**
 * The reading paths Lumen has saved: the store collection `onboarding-paths` (data/onboarding-paths.json, kept up to
 * date with the shipped built-ins by lib/store.js), or the shipped ones when it is missing or empty. tools/ must not
 * require lib/store.js (it runs inside the office tool server), so the collection's file is read directly, as
 * tools/lumen-mcp.js does.
 */
function storedPaths() {
  const data = path.resolve(process.env.LUMEN_DATA || path.join(__dirname, '..', 'data'));
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'onboarding-paths.json'), 'utf8'));
    const ok = Array.isArray(saved) ? saved.filter((p) => p && p.id && p.name && Array.isArray(p.steps)) : [];
    if (ok.length) return ok;
  } catch { /* missing or unreadable: the shipped paths */ }
  return loadPaths();
}

/** A path by id or name (case-insensitive), from `paths` or the saved ones. */
function findPath(role, paths = storedPaths()) {
  const q = String(role || '').trim().toLowerCase();
  return paths.find((p) => p.id.toLowerCase() === q || p.name.toLowerCase() === q) || null;
}

const compile = (patterns) => (patterns || []).map((p) => { try { return new RegExp(p, 'i'); } catch { return null; } }).filter(Boolean);
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const versionOf = (name) => { const m = /\bv(?:ersion)?\s*(\d+(?:\.\d+)*)/i.exec(name); return m ? m[1].split('.').map(Number) : []; };
const cmpVersion = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };

/**
 * The notebook's documents and the folders that hold them: { files: [{ abs, rel, name, mtime, copy }], dirs: [...] }.
 * Templates and Lumen's own outputs (Onboarding/ and Briefings/ at the top) are left out.
 */
function catalogue(root) {
  const all = governance.listFiles(root, DOC_EXT).map((abs) => ({ abs, rel: citePath(root, abs), name: path.basename(abs) }))
    .filter((f) => !TEMPLATES.test(f.rel) && !isLumenOutput(f.rel));
  const have = new Set(all.map((f) => f.abs.toLowerCase()));
  const files = [];
  for (const f of all) {
    const copy = COPY.test(f.name);
    // A "(proposed)" or "(updated)" copy is never picked; it is dropped altogether when its original is there.
    if (copy && have.has(path.join(path.dirname(f.abs), f.name.replace(COPY, '')).toLowerCase())) continue;
    let mtime = 0;
    try { mtime = Math.floor(fs.statSync(f.abs).mtimeMs / 1000); } catch { /* gone */ }
    files.push({ ...f, mtime, copy });
  }
  const dirs = new Map();
  for (const f of all) {
    for (let d = path.dirname(f.abs); d.length > root.length && d.startsWith(root + path.sep); d = path.dirname(d)) {
      if (!dirs.has(d)) dirs.set(d, { abs: d, rel: citePath(root, d), name: path.basename(d), mtime: 0, copy: false });
    }
  }
  return { files, dirs: [...dirs.values()] };
}

const byPreference = (a, b) => (a.copy - b.copy) || ((KNOWLEDGE.test(a.rel) ? 0 : 1) - (KNOWLEDGE.test(b.rel) ? 0 : 1))
  || (b.mtime - a.mtime) || cmpVersion(versionOf(b.name), versionOf(a.name)) || a.rel.split('/').length - b.rel.split('/').length || a.rel.localeCompare(b.rel);

// A Microsoft Project XML file: its root element is <Project>, in the Microsoft Project namespace (the first 4 KB are read).
const PROJECT_NS = /<Project\b[^>]*\bxmlns\s*=\s*["']http:\/\/schemas\.microsoft\.com\/project/i;
function isProjectXml(abs) {
  let fd;
  try {
    fd = fs.openSync(abs, 'r');
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2, n).toString('utf16le') : buf.subarray(0, n).toString('utf8');
    return PROJECT_NS.test(head);
  } catch { return false; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ } }
}
/** Whether a file can be the step's document: for the plan, an .xml file must be a Microsoft Project XML. */
const usable = (find, f) => (find && find.kind) !== 'plan' || !/\.xml$/i.test(f.name) || isProjectXml(f.abs);

/** Files (or folders, for a `*-folder` kind) whose name matches the step's patterns, best first. */
function nameMatches(cat, find, ext) {
  const res = compile(find && find.patterns);
  const pool = /-folder$/.test((find && find.kind) || '') ? cat.dirs : cat.files.filter((f) => !ext || ext.test(f.name));
  return pool.filter((f) => res.some((re) => re.test(f.name)) && usable(find, f)).sort(byPreference);
}
const picks = (list) => list.filter((f) => !f.copy);

/** The catalogue entry an inventory row points at, or null. */
function inventoryTarget(root, cat, row, invDir) {
  if (row.file) {
    for (const base of [root, invDir]) {
      const abs = path.resolve(base, row.file);
      const hit = picks(cat.files).find((f) => f.abs.toLowerCase() === abs.toLowerCase());
      if (hit) return hit;
    }
  }
  for (const want of [row.file && path.basename(row.file), row.document].filter(Boolean)) {
    const w = want.toLowerCase(), n = norm(want);
    const files = picks(cat.files);
    const hit = files.find((f) => f.name.toLowerCase() === w) || files.find((f) => norm(f.name.replace(/\.[^.]+$/, '')) === n)
      || (n.length >= 6 ? files.filter((f) => norm(f.name).startsWith(n)).sort(byPreference)[0] : null);
    if (hit) return hit;
  }
  return null;
}

const statusRank = (s) => (PREFERRED.test(s) ? 0 : RETIRED.test(s) ? 2 : 1);

/** One step resolved against the catalogue and the inventory. */
function resolveStep(root, cat, step, inventory, ext) {
  const find = step.find || {};
  const byName = nameMatches(cat, find, ext);
  let chosen = null, via = null;
  if (inventory && inventory.length && !/-folder$/.test(find.kind || '')) {
    const res = compile(find.patterns);
    const rows = inventory.map((r, i) => ({ r, i })).filter(({ r }) => res.some((re) => re.test(r.document) || (r.file && re.test(path.basename(r.file)))))
      .sort((a, b) => statusRank(a.r.status) - statusRank(b.r.status) || a.i - b.i);
    const invDir = path.dirname(path.resolve(root, inventory.file || '.'));
    for (const { r } of rows) {
      const hit = inventoryTarget(root, cat, r, invDir);
      if (hit && (!ext || ext.test(hit.name)) && usable(find, hit)) { chosen = hit; via = { file: inventory.file, at: r.at, status: r.status }; break; }
    }
  }
  if (!chosen) chosen = picks(byName)[0] || null;
  const alternatives = byName.filter((f) => f !== chosen).map((f) => f.rel).slice(0, 5);
  return { ...step, ...(chosen ? { file: chosen.rel } : {}), status: chosen ? 'found' : 'missing', alternatives, ...(via ? { inventory: via } : {}), _abs: chosen && chosen.abs };
}

const INV_FIELDS = {
  document: [/^(document|document name|title|artefact|artifact|name)$/i, /document|artefact|artifact/i],
  file: [/^(file|file name|filename|path|location|link)$/i, /\b(file|path|location|link)\b/i],
  status: [/status/i],
  owner: [/owner/i],
  version: [/^(version|ver\.?)$/i],
};
const cellString = (v) => (v instanceof Date ? project.iso(v) : String(v ?? '').trim());

/**
 * The first workbook named like a Knowledge Inventory or source register: [{ document, file?, status, owner?, version?, at }],
 * with the workbook's own path as the (non-enumerable) `file` of the list. Null when there is none or it can't be read.
 */
async function readInventory(root, { warnings } = {}) {
  root = path.resolve(root);
  // Never a "(proposed)" or "(updated)" copy of the inventory (governance.diffInventory writes one beside the real one).
  const book = governance.listFiles(root, /\.xlsx$/i).filter((f) => INVENTORY_NAME.test(path.basename(f)) && !COPY.test(path.basename(f)))
    .sort((a, b) => citePath(root, a).localeCompare(citePath(root, b)))[0];
  if (!book) return null;
  const unreadable = (why) => { if (warnings) warnings.push(scrub(`${citePath(root, book)} ${why}, so the reading path goes by file names.`)); return null; };
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(book);
    const sheet = release.readSheet(wb, INV_FIELDS, ['document', 'status']) || release.readSheet(wb, INV_FIELDS, ['file', 'status']);
    if (!sheet) return unreadable('has no sheet with a document (or file) column and a status column');
    const rows = [];
    for (const o of sheet.rows) {
      const file = cellString(o.fileLink || o.file);
      const document = cellString(o.document) || (file ? path.basename(file) : '');
      if (!document) continue;
      const row = { document: scrub(document) };
      if (file) row.file = file;
      row.status = scrub(cellString(o.status));
      const owner = scrub(cellString(o.owner)), version = cellString(o.version);
      if (owner) row.owner = owner;
      if (version) row.version = version;
      row.at = o.at;
      rows.push(row);
    }
    Object.defineProperty(rows, 'file', { value: citePath(root, book), enumerable: false });
    return rows;
  } catch (e) { return unreadable(`couldn't be read (${e.message || e})`); }
}

/**
 * A role's reading path with a file for each step: { steps: [{ ...step, file?, status: 'found'|'missing', alternatives,
 * inventory? }] }. `inventory` is read from the folder when not given; pass null to go by file names only.
 */
async function resolvePath(root, rolePath, { inventory } = {}) {
  if (rolePath && typeof rolePath !== 'object') rolePath = findPath(rolePath);
  if (!rolePath || !Array.isArray(rolePath.steps)) throw friendly('Choose a role for the reading path.');
  root = path.resolve(root);
  if (inventory === undefined) inventory = await readInventory(root);
  const cat = catalogue(root);
  return { steps: rolePath.steps.map((s) => { const { _abs, ...step } = resolveStep(root, cat, s, inventory); return step; }) };
}

// ------------------------------------------------------------------ the ten-minute version
const SECTIONS = [
  ['purpose', 'Why the program exists'], ['dates', 'Key dates'], ['how-we-work', 'How we work'], ['architecture', 'How it is built'],
  ['decisions', 'Decisions already made'], ['risks', 'Top risks'], ['people', "Who's who"], ['terms', "Terms you'll hear"], ['path', 'Your reading path'],
];

/** The find spec the shipped paths use for a kind (so the pack and the paths agree on what "the PID" is). */
const specFor = (paths, kind) => (paths.concat(loadPaths()).flatMap((p) => p.steps || []).find((s) => s.find && s.find.kind === kind) || {}).find;

const clean = (site) => Object.fromEntries(Object.entries(site).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, k === 'heading' ? scrub(v) : v]));
const fact = (text, site) => ({ text: scrub(text), ...(site ? { site: clean(site) } : {}) });

function headingFacts(root, abs, maxLevel = 2) {
  const file = citePath(root, abs);
  let text;
  try { text = governance.readText(abs); } catch { return { text: '', facts: [fact(`See ${path.basename(abs)}`, { file })] }; }
  const facts = governance.scan(text).headings.filter((h) => h.level <= maxLevel).map((h) => fact(h.text.replace(/[*_`]/g, ''), { file, heading: h.text, line: h.line }));
  return { text, facts: facts.length ? facts : [fact(`See ${path.basename(abs)}`, { file })] };
}

/** "Definition of Ready" and "Definition of Done" items under their headings. */
function readinessFacts(root, abs, text) {
  const file = citePath(root, abs);
  const out = [];
  const scanned = governance.scan(text);
  for (const h of scanned.headings.filter((x) => /definition of (ready|done)/i.test(x.text))) {
    const items = scanned.lines.filter((l) => l.heading === h.text && l.line > h.line).map((l) => ({ l, m: /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(l.text) })).filter((x) => x.m).slice(0, 6);
    for (const { l, m } of items) out.push(fact(`${h.text}: ${m[1].replace(/[*_`]/g, '')}`, { file, heading: h.text, line: l.line }));
  }
  return out;
}

function dateFacts(root, abs, warnings) {
  let plan;
  try { plan = project.readPlan(abs); } catch (e) { warnings.push(scrub(`${path.basename(abs)}: ${e.message || e}`)); return { facts: [] }; }
  const file = citePath(root, abs);
  const today = plan.statusDate || project.iso(new Date());
  const milestones = plan.tasks.filter((t) => t.type === 'milestone' && t.finish).sort((a, b) => a.finish.localeCompare(b.finish));
  const next = milestones.filter((t) => t.finish >= today && t.percentComplete < 100).slice(0, 6);
  const goLive = milestones.find((t) => /go[- ]?live|launch|cut-?over/i.test(t.name));
  if (goLive && !next.includes(goLive)) next.push(goLive);
  const facts = next.map((t) => fact(`${t.name}: ${t.finish}${t.baselineFinish && t.baselineFinish !== t.finish ? ` (baseline ${t.baselineFinish})` : ''}${t === goLive && !/go[- ]?live/i.test(t.name) ? ' (go-live)' : ''}`, { file, at: `Task ${t.id}` }));
  if (plan.finish) {
    const last = plan.tasks.filter((t) => t.finish === plan.finish).pop();
    facts.push(fact(`Forecast finish: ${plan.finish}`, { file, at: last ? `Task ${last.id}` : undefined }));
  }
  return { project: plan.project, facts };
}

function decisionFacts(root, adrDir, raidFile, raidItems, warnings) {
  const facts = [];
  if (adrDir) {
    try {
      const accepted = governance.readAdrs(adrDir, { root }).index.filter((a) => a.status === 'Accepted')
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.id).localeCompare(String(a.id))).slice(0, 5);
      for (const a of accepted) facts.push(fact(`${a.id ? `${a.id}: ` : ''}${a.title} (accepted${a.date ? ` ${a.date}` : ''})`, { file: a.file, heading: a.title }));
    } catch (e) { warnings.push(scrub(`${path.basename(adrDir)}: ${e.message || e}`)); }
  }
  const decisions = raidItems.filter((x) => x.kind === 'decision');
  const dated = decisions.some((d) => d.date);
  const last = (dated ? [...decisions].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) : [...decisions].reverse()).slice(0, 5);
  for (const d of last) facts.push(fact(`${d.id}: ${d.title}${d.date || d.owner ? ` (${[d.date, d.owner && `by ${d.owner}`].filter(Boolean).join(' ')})` : ''}`, { file: citePath(root, raidFile), at: d.source && d.source.ref }));
  return facts;
}

function riskFacts(root, raidFile, raidItems) {
  return raidItems.filter((x) => x.kind === 'risk' && x.open).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, 5).map((r) => fact(`${r.id}: ${r.title} (${r.score != null ? `score ${r.score}` : `${r.severity.toLowerCase()} severity`}, owner ${r.owner || 'not named'})`, { file: citePath(root, raidFile), at: r.source && r.source.ref }));
}

const resolveOpt = (root, p, what) => {
  const abs = path.resolve(root, p);
  if (!fs.existsSync(abs)) throw friendly(`Can't find the ${what} "${p}" in this notebook.`);
  return abs;
};

/**
 * The ten-minute version for a role: { schemaVersion: 1, role, roleName, project, builtAt, sections, path, missing, warnings }.
 * opts: { role (id, name or a path object), plan?, raid? (files to use instead of the ones found), narrative?: { <section id>: text } }.
 */
async function buildPack(root, { role, plan, raid, narrative = {}, paths = storedPaths() } = {}) {
  const rolePath = role && typeof role === 'object' ? role : findPath(role, paths);
  if (!rolePath) throw friendly(`There is no reading path for "${role}". Choose one of: ${paths.map((p) => p.name).join(', ')}.`);
  root = path.resolve(root);
  const warnings = [];
  const inventory = await readInventory(root, { warnings });
  const cat = catalogue(root);
  const source = (kind, ext) => { const spec = specFor(paths, kind); return spec ? resolveStep(root, cat, { find: spec }, inventory, ext)._abs : null; };
  const pathSteps = rolePath.steps.map((s) => { const { _abs, ...step } = resolveStep(root, cat, s, inventory); return step; });

  const facts = {};
  const pid = source('pid');
  let pidTitle = null;
  if (pid) { facts.purpose = headingFacts(root, pid).facts; pidTitle = ((facts.purpose.find((f) => f.site && f.site.line === 1) || {}).text || '').replace(/\s*[—–-]\s*(project initiation document|PID|(project )?charter)\s*$/i, '') || null; }

  const planFile = plan ? resolveOpt(root, plan, 'plan') : source('plan', /\.(xml|mpp)$/i);
  let projectName = null;
  if (planFile) { const r = dateFacts(root, planFile, warnings); projectName = r.project || null; if (r.facts.length) facts.dates = r.facts; }

  const wow = source('wow');
  if (wow) { const r = headingFacts(root, wow); facts['how-we-work'] = [...r.facts, ...readinessFacts(root, wow, r.text)]; }

  const blueprint = source('blueprint');
  if (blueprint) facts.architecture = headingFacts(root, blueprint).facts;

  const raidFile = raid ? resolveOpt(root, raid, 'RAID log') : source('raid', /\.(xlsx|xlsm|csv)$/i);
  let raidItems = [];
  if (raidFile) { try { raidItems = await status.readRaid(raidFile); warnings.push(...(raidItems.warnings || [])); } catch (e) { warnings.push(scrub(`${path.basename(raidFile)}: ${e.message || e}`)); } }
  const adrDir = source('adr-folder');
  const dec = decisionFacts(root, adrDir, raidFile, raidItems, warnings);
  if (dec.length) facts.decisions = dec;
  const risks = raidFile ? riskFacts(root, raidFile, raidItems) : [];
  if (risks.length) facts.risks = risks;

  try {
    const r = await readPeople(root);
    warnings.push(...(r.warnings || []));
    const top = r.people.filter((p) => p.areas.length).sort((a, b) => b.areas.length - a.areas.length || a.name.localeCompare(b.name)).slice(0, 8);
    // One fact per area (up to 3 per person), each citing the site of that area alone, so every site supports its text.
    const peopleFacts = top.flatMap((p) => {
      const seen = new Set();
      return p.areas.filter((a) => { const k = String(a.topic || '').toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3)
        .map((a) => fact(!a.topic ? `${p.name}: named in ${path.basename(a.site.file)}` : a.how === 'capacity' ? `${p.name}: ${a.topic} (role on the team)` : `${p.name}: ${a.topic}`, a.site));
    });
    if (peopleFacts.length) facts.people = peopleFacts;
  } catch (e) { warnings.push(scrub(`People: ${e.message || e}`)); }

  try {
    const { terms, warnings: termWarnings } = await readTerms(root);
    warnings.push(...(termWarnings || []));
    const top = terms.filter((t) => t.sources.length).sort((a, b) => b.sources.length - a.sources.length || a.term.localeCompare(b.term)).slice(0, 25);
    // A term with more than one meaning gives one fact per meaning, each citing where that meaning was found.
    if (top.length) {
      facts.terms = top.flatMap((t) => (t.conflict && Array.isArray(t.meanings) && t.meanings.length
        ? t.meanings.map((m) => fact(`${t.term}: ${m.text} (one of ${t.meanings.length} meanings in this notebook)`, m.sources[0]))
        : [fact(`${t.term}: ${t.expansion || t.definition || ''}`, t.sources[0])]));
    }
  } catch (e) { warnings.push(scrub(`Terms: ${e.message || e}`)); }

  if (pathSteps.some((s) => s.status === 'found')) {
    facts.path = pathSteps.map((s, i) => (s.file ? fact(`${i + 1}. ${s.title} (${s.minutes} min)`, { file: s.file }) : fact(`${i + 1}. ${s.title} (${s.minutes} min): Not in this notebook yet`)));
  }

  const missing = [];
  const sections = SECTIONS.map(([id, title]) => {
    const has = facts[id] && facts[id].length;
    if (!has) missing.push(id);
    const sec = { id, title, facts: has ? facts[id] : [fact(NOT_FOUND)] };
    const text = narrative && typeof narrative[id] === 'string' ? scrub(narrative[id]) : '';
    if (text) sec.summary = { text, label: LABEL };
    return sec;
  });
  return {
    schemaVersion: 1, role: rolePath.id, roleName: rolePath.name, project: projectName || pidTitle || path.basename(root), builtAt: new Date().toISOString(),
    sections, path: pathSteps, missing, warnings,
  };
}

/**
 * Where the ten-minute version for a role is saved, notebook-relative with forward slashes: { md, docx, json }
 * ("Onboarding/Delivery lead PM - pack.md"). `name` is the role's name (or id when it has none).
 */
function packPath(name) {
  const stem = `Onboarding/${String(name || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Onboarding'} - pack`;
  return { md: `${stem}.md`, docx: `${stem}.docx`, json: `${stem}.json` };
}

const cite = (s) => (s && s.file ? ` (${[s.file, s.at, s.line ? `line ${s.line}` : ''].filter(Boolean).join(', ')})` : '');

/** The ten-minute version as Markdown: one heading per section, each fact with where it was found. */
function renderPackMarkdown(pack) {
  const out = [`# The ten-minute version: ${pack.project}`, '', `For: ${pack.roleName || pack.role} · Built ${String(pack.builtAt || '').slice(0, 10)}`, '',
    "Every fact below was read from the program's own files and says where it was found.", ''];
  for (const s of pack.sections) {
    out.push(`## ${s.title}`, '');
    if (s.summary) out.push(`> **In short** (${s.summary.label}): ${s.summary.text}`, '');
    for (const f of s.facts) out.push(`- ${f.text}${cite(f.site)}`);
    out.push('');
  }
  if (pack.missing && pack.missing.length) {
    const titles = new Map(pack.sections.map((s) => [s.id, s.title]));
    out.push(`## ${NOT_FOUND}`, '', ...pack.missing.map((id) => `- ${titles.get(id) || id}`), '');
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ quizzes
// D3: the AI drafts questions, code checks every one. A question is kept only when its quote is found in the document
// (raid.locateQuote: case, whitespace and quote marks don't matter, at least 4 words) and the correct choice is supported by it.
const QUIZ_MIN = 3;
const QUIZ_STOP = new Set(['about', 'after', 'also', 'and', 'any', 'are', 'because', 'been', 'before', 'both', 'but', 'can', 'could', 'does', 'each', 'for', 'from', 'had', 'has', 'have', 'into', 'its', 'may', 'must', 'some', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with', 'would', 'you', 'your']);
const wordsIn = (s) => String(s || '').toLowerCase().replace(/[’‘]/g, "'").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A word and its singular forms (rules/rule, releases/release, policies/policy); two words match when their forms overlap. */
const forms = (w) => {
  const out = new Set([w]);
  if (/\d/.test(w) || w.length < 4) return out;
  if (/ies$/.test(w)) out.add(`${w.slice(0, -3)}y`);
  if (/es$/.test(w)) out.add(w.slice(0, -2));
  if (/s$/.test(w)) out.add(w.slice(0, -1));
  return out;
};
const NEGATION = /\b(not|no|never|without|except|cannot)\b|n['’]t\b/i;

/**
 * The key words of a choice: its words lower-cased, without stop words and without very short words (under 4 letters).
 * Numbers always count ("65"), and so do comparatives and prepositions such as over/under/more/only/most/other, because
 * they carry the meaning. Every key word must appear in the quote (singular and plural forms match). Negation is checked
 * separately: a choice and its quote must agree on whether they negate (not/no/never/without/except). A choice with no key
 * words at all can't be checked and is dropped.
 */
function keyWords(choice) {
  return wordsIn(choice).filter((w) => /\d/.test(w) || (w.length >= 4 && !QUIZ_STOP.has(w)));
}

const sameChoices = (c) => Array.isArray(c) && c.length === 4 && c.every((x) => typeof x === 'string' && x.trim()) && new Set(c.map((x) => norm(x))).size === 4;

/**
 * Check a quiz's questions against the document they are about. Returns { kept, dropped: [{ n, reason }] } (n is the question's
 * number, from 1). Reasons: BAD_SHAPE, DUPLICATE, QUOTE_NOT_FOUND, ANSWER_NOT_SUPPORTED. A kept question has a `site`
 * ({ file, heading?, line? }); opts.root (required) makes `file` notebook-relative. Quote, question and choices are
 * stripped of contact details in what is kept; the match itself is on the quote exactly as given.
 */
async function checkQuiz(sourceFile, questions, { root } = {}) {
  if (!root) throw new Error('checkQuiz needs the notebook folder (root) so each site can be opened.');
  const text = governance.readText(path.resolve(root, sourceFile));
  const segments = governance.scan(text).lines.filter((l) => l.text.trim());
  const file = citePath(path.resolve(root), path.resolve(root, sourceFile));
  const kept = [], dropped = [], seen = new Set();
  (Array.isArray(questions) ? questions : []).forEach((x, i) => {
    const n = i + 1, drop = (reason) => dropped.push({ n, reason });
    if (!x || typeof x.q !== 'string' || !x.q.trim() || !sameChoices(x.choices) || !Number.isInteger(x.answer) || x.answer < 0 || x.answer > 3) return drop('BAD_SHAPE');
    const key = norm(x.q);
    if (seen.has(key)) return drop('DUPLICATE');
    seen.add(key);
    const seg = typeof x.quote === 'string' ? raid.locateQuote(segments, x.quote) : null;
    if (!seg) return drop('QUOTE_NOT_FOUND');
    const have = new Set(wordsIn(x.quote).flatMap((w) => [...forms(w)]));
    const pick = x.choices[x.answer], need = keyWords(pick);
    if (!need.length || NEGATION.test(pick) !== NEGATION.test(x.quote) || !need.every((w) => [...forms(w)].some((f) => have.has(f)))) return drop('ANSWER_NOT_SUPPORTED');
    kept.push({
      q: scrub(x.q), choices: x.choices.map(scrub), answer: x.answer, quote: scrub(x.quote),
      site: { file, ...(seg.heading ? { heading: scrub(seg.heading) } : {}), line: seg.line },
    });
  });
  return { kept, dropped };
}

const QUIZ_DIR = path.join('Onboarding', 'Quizzes');
const readQuizFile = (abs) => { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return null; } };
const quizStem = (abs) => path.basename(abs, path.extname(abs)).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Quiz';
const quizNames = (abs) => [`${quizStem(abs)}.json`, `${quizStem(abs)} (${path.extname(abs).slice(1).toLowerCase() || 'file'}).json`];
const sameSource = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/**
 * Where a document's quiz lives: Onboarding/Quizzes/<stem>.json, or "<stem> (<ext>).json" when that file belongs to a
 * different document with the same stem (Fee Rules.md vs Fee Rules.docx). Notebook-relative.
 */
function quizPath(root, sourceFile) {
  root = path.resolve(root);
  const abs = path.resolve(root, sourceFile), source = citePath(root, abs);
  const [plain, withExt] = quizNames(abs);
  const existing = readQuizFile(path.join(root, QUIZ_DIR, plain));
  return citePath(root, path.join(root, QUIZ_DIR, existing && existing.source && !sameSource(existing.source, source) ? withExt : plain));
}

/** The saved quiz for a document (with its notebook-relative `path`), or null. */
function findQuiz(root, sourceFile) {
  root = path.resolve(root);
  const abs = path.resolve(root, sourceFile), source = citePath(root, abs);
  for (const name of quizNames(abs)) {
    const rel = citePath(root, path.join(root, QUIZ_DIR, name));
    const quiz = readQuizFile(path.join(root, rel));
    if (quiz && sameSource(quiz.source, source)) return { ...quiz, path: rel };
  }
  return null;
}

/**
 * Save checked questions to Onboarding/Quizzes/<source stem>.json under the notebook (see quizPath). Refused with fewer than
 * 3. The quiz is Lumen's own generated content, so a new one for the same document replaces the old. Returns { saved }.
 */
function saveQuiz(root, sourceFile, kept) {
  const questions = Array.isArray(kept) ? kept : [];
  if (questions.length < QUIZ_MIN) {
    throw friendly(`Only ${questions.length} question${questions.length === 1 ? '' : 's'} could be checked against the document; a quiz needs at least ${QUIZ_MIN}.`);
  }
  root = path.resolve(root);
  const saved = quizPath(root, sourceFile);
  fs.mkdirSync(path.join(root, QUIZ_DIR), { recursive: true });
  fs.writeFileSync(path.join(root, saved), JSON.stringify({ schemaVersion: 1, source: citePath(root, path.resolve(root, sourceFile)), savedAt: new Date().toISOString(), questions }, null, 2));
  return { saved };
}

module.exports = { INVENTORY_NAME, packPath, loadPaths, storedPaths, findPath, readInventory, resolvePath, buildPack, renderPackMarkdown, SECTIONS, checkQuiz, saveQuiz, quizPath, findQuiz, keyWords };
