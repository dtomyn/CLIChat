'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const trm = require('../tools/traceability');
const qe = require('../tools/tests');
const status = require('../tools/status');

const SAMPLES = path.join(__dirname, '..', 'samples', 'aidlc');
const CELL = /^[^!]+![A-Z]+\d+$/;

test('readTrm returns nodes and links with cells', async () => {
  const { nodes, links } = await trm.readTrm(path.join(SAMPLES, 'Requirements Traceability (sample).xlsx'));
  const layers = new Set(nodes.map((n) => n.layer));
  assert.ok(nodes.length > 0 && layers.size >= 4, `layers: ${[...layers]}`);
  for (const n of nodes) assert.match(n.at, CELL, n.id);
  const ids = new Set(nodes.map((n) => n.id));
  assert.ok(links.length > 0);
  for (const l of links) { assert.ok(ids.has(l.from) && ids.has(l.to), `${l.from} -> ${l.to}`); assert.match(l.at, CELL); }
});

test('readTestCases rows cite their cell', async () => {
  const cases = await qe.readTestCases(path.join(SAMPLES, 'Quality', 'Test cases - Photo upload (SIT).xlsx'));
  assert.ok(cases.length > 0);
  for (const c of cases) assert.match(c.at, CELL, c.id);
});

test('readRaid cites the ID column', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-raid-'));
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('RAID');
    ws.addRow(['Type', 'Owner', 'ID', 'Title', 'Status']);
    ws.addRow(['Risk', 'Sam', 'R-001', 'Vendor slips', 'Open']);
    const file = path.join(dir, 'raid.xlsx');
    await wb.xlsx.writeFile(file);
    const items = await status.readRaid(file);
    assert.equal(items[0].id, 'R-001');
    assert.equal(items[0].source.ref, 'RAID!C2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ Task 3: extractors, build and store
const { build } = require('../tools/program-map/build');
const store = require('../tools/program-map/store');
const { EXTRACTORS } = require('../tools/program-map/extractors');

const touch = (file, ms) => { const t = new Date(ms); fs.utimesSync(file, t, t); };
async function trmBook(file, rows) {
  const wb = new ExcelJS.Workbook();
  const br = wb.addWorksheet('Business Requirements');
  br.addRow(['ID', 'Title']);
  for (const r of rows) br.addRow(r);
  const fd = wb.addWorksheet('Functional Design');
  fd.addRow(['ID', 'Title', 'Traces To']);
  fd.addRow(['FD-1', 'Upload screen', 'BR-1']);
  await wb.xlsx.writeFile(file);
}

let fixture = null;
async function fixtureFolder() {
  if (fixture) return fixture;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-build-'));
  fs.cpSync(SAMPLES, root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Design.md'), '## FD-900 Upload\nImplements BR-900.\nRisk R-5 and AC-2 are noted, decision DEC-4.\n');
  fs.writeFileSync(path.join(root, 'Security design.md'), '## Access\nAC-2 is met; see A-2 and DEC-4.\n');
  await trmBook(path.join(root, 'RTM.xlsx'), [['BR-1', 'Old wording']]);
  await trmBook(path.join(root, 'RTM (updated).xlsx'), [['BR-1', 'New wording']]);
  touch(path.join(root, 'RTM.xlsx'), Date.now() - 86400000);
  const raid = new ExcelJS.Workbook();
  raid.addWorksheet('Risks').addRow(['ID', 'Risk']).worksheet.addRow(['R-900', 'Proposed risk']);
  await raid.xlsx.writeFile(path.join(root, 'RAID (proposed).xlsx'));
  fs.writeFileSync(path.join(root, 'Broken.docx'), 'not a zip');
  fs.mkdirSync(path.join(root, '.lumen'), { recursive: true });
  fs.writeFileSync(path.join(root, '.lumen', 'Hidden.md'), '## FD-901 Hidden\n');
  const first = await build(root, { previous: null });
  fixture = { root, first };
  return fixture;
}
test.after(() => { if (fixture) fs.rmSync(fixture.root, { recursive: true, force: true }); });

test('EXTRACTORS are tried in the planned order', () => {
  assert.deepEqual(EXTRACTORS.map((e) => e.name), ['trm', 'plan', 'raid', 'sctm', 'tests', 'backlog', 'cia', 'adr', 'openapi', 'text', 'pdf', 'sheet']);
});

test('builds from the aidlc sample', async () => {
  const { root, first: { index } } = await fixtureFolder();
  assert.equal(index.version, 2);
  assert.equal(index.root, root);
  const byKind = {};
  for (const n of Object.values(index.nodes)) if (n.defs.length) byKind[n.kind] = (byKind[n.kind] || 0) + 1;
  for (const k of ['Requirement', 'Functional design', 'Technical design', 'Decision record']) assert.ok(byKind[k] > 0, `${k}: ${JSON.stringify(byKind)}`);
  assert.deepEqual(Object.keys(index.files).filter((f) => f.startsWith('.lumen')), []);
  assert.ok(!index.nodes['FD-901']);
  for (const e of index.edges) assert.ok(e.site && e.site.file && (e.site.at || e.site.line || e.site.heading), JSON.stringify(e));
});

test('text definitions and mentions', async () => {
  const { first: { index } } = await fixtureFolder();
  const fd = index.nodes['FD-900'];
  assert.equal(fd.kind, 'Functional design');
  assert.equal(fd.title, 'Upload');
  assert.equal(fd.defs[0].heading, 'FD-900 Upload');
  assert.equal(fd.defs[0].file, 'Design.md');
  const e = index.edges.find((x) => x.from === 'FD-900' && x.to === 'BR-900');
  assert.ok(e, 'edge FD-900 -> BR-900');
  assert.equal(e.how, 'text');
  assert.equal(e.type, 'mentions');
  assert.equal(e.site.line, 2);
  assert.ok(index.nodes['DOC:Design.md']);
});

test('IDs are read by the context of the file', async () => {
  const { first: { index } } = await fixtureFolder();
  const to = (file) => index.edges.filter((e) => e.site.file === file).map((e) => e.to).sort();
  assert.deepEqual(to('Design.md'), ['BR-900', 'DEC-4']); // no R-5 (RAID letter outside a RAID log), no AC-2 (not a security document)
  // AC-2 in a security document counts only when a controls matrix lists it; this folder has none.
  assert.deepEqual(to('Security design.md'), ['DEC-4']);
  assert.ok(!index.nodes['AC-2']);
});

async function sctmBook(file, controlsList) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SCTM');
  ws.addRow(['Control ID', 'Control title', 'Implementation statement', 'Status']);
  for (const c of controlsList) ws.addRow([c, `Title of ${c}`, 'Done.', 'Implemented']);
  await wb.xlsx.writeFile(file);
}

test('security documents: only controls a matrix lists count, and the file name decides', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ctrl-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const doc = '# Security design\n\n## AES-256 at rest\nData uses AES-256 and SHA-256 hashing on Win-10 hosts (top-10 risks). FD-1 applies.\n\n## Access\nAC-2 is met.\n';
  fs.writeFileSync(path.join(root, 'Security design.md'), doc);
  fs.mkdirSync(path.join(root, 'Security'));
  fs.writeFileSync(path.join(root, 'Security', 'Notes.md'), 'AC-3 is mentioned here.\n');
  const none = (await build(root, { previous: null })).index;
  const controlsIn = (index) => Object.values(index.nodes).filter((n) => n.family === 'CTRL').map((n) => n.id).sort();
  assert.deepEqual(controlsIn(none), [], 'AES-256, SHA-256, Win-10 and top-10 are not controls');
  assert.deepEqual(query.findings(none).dangling.map((d) => d.id), ['FD-1']);
  assert.ok(none.edges.some((e) => e.from === 'DOC:Security design.md' && e.to === 'FD-1'), 'what a dropped section cites is cited by the document');

  await sctmBook(path.join(root, 'SCTM.xlsx'), ['AC-2', 'AC-3']);
  const listed = (await build(root, { previous: null })).index;
  assert.deepEqual(controlsIn(listed), ['AC-2', 'AC-3']);
  const to = (file) => listed.edges.filter((e) => e.site.file === file).map((e) => e.to).sort();
  assert.deepEqual(to('Security design.md'), ['AC-2', 'FD-1']);
  assert.deepEqual(to('Security/Notes.md'), [], 'a folder named Security does not make every file in it a security document');
  assert.ok(!query.findings(listed).dangling.some((d) => /^(AES|SHA|WIN|TOP)-/.test(d.id)));
});

test('"(updated) (2)": of CIA.xlsx, CIA (updated).xlsx and CIA (updated) (2).xlsx only the newest is read', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-upd-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const book = async (name, title) => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Impacts').addRow(['ID', 'Title']).worksheet.addRow(['BR-7', title]);
    await wb.xlsx.writeFile(path.join(root, name));
  };
  await book('CIA.xlsx', 'First'); await book('CIA (updated).xlsx', 'Second'); await book('CIA (updated) (2).xlsx', 'Third');
  const at = Date.now() - 60000;
  for (const f of ['CIA.xlsx', 'CIA (updated).xlsx', 'CIA (updated) (2).xlsx']) touch(path.join(root, f), at); // a tie: the later copy wins
  const { index } = await build(root, { previous: null });
  assert.equal(index.nodes['BR-7'].defs.length, 1);
  assert.equal(index.nodes['BR-7'].defs[0].file, 'CIA (updated) (2).xlsx');
  assert.equal(index.nodes['BR-7'].title, 'Third');
  assert.equal(index.files['CIA.xlsx'].superseded, 'CIA (updated) (2).xlsx');
  assert.equal(index.files['CIA (updated).xlsx'].superseded, 'CIA (updated) (2).xlsx');
  assert.deepEqual(query.findings(index).duplicates, []);
  touch(path.join(root, 'CIA (updated).xlsx'), at + 30000); // the newest by time wins over the copy number
  assert.equal((await build(root, { previous: null })).index.nodes['BR-7'].title, 'Second');
});

test('supersededCopy', async () => {
  const { first: { index } } = await fixtureFolder();
  assert.equal(index.nodes['BR-1'].defs.length, 1);
  assert.equal(index.nodes['BR-1'].defs[0].file, 'RTM (updated).xlsx');
  assert.equal(index.nodes['BR-1'].title, 'New wording');
  assert.equal(index.files['RTM.xlsx'].superseded, 'RTM (updated).xlsx');
  assert.equal(index.files['RTM (updated).xlsx'].extractor, 'trm');
});

test('proposedNeverIndexed', async () => {
  const { first: { index } } = await fixtureFolder();
  assert.equal(index.files['RAID (proposed).xlsx'], undefined);
  assert.ok(!index.nodes['R-900']);
});

test('unreadableFile', async () => {
  const { first } = await fixtureFolder();
  const { index, errors } = first;
  assert.ok(index.files['Broken.docx'].error, 'error recorded');
  assert.ok(errors.some((e) => e.file === 'Broken.docx' && e.message));
  assert.ok(!index.files['Design.md'].error);
  assert.ok(index.nodes['FD-900']);
});

// ------------------------------------------------------------------ PDFs
const { makePdf } = require('./helpers/make-pdf');
const { markdownToDocx: toDocx } = require('../tools/md-export');
const { LIMIT } = require('../tools/program-map/build');
const pdfFolder = (t) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-pdf-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; };

test('PDF: headings in a larger font define, every link has its page', async (t) => {
  const root = pdfFolder(t);
  fs.writeFileSync(path.join(root, 'Functional design.pdf'), makePdf([
    [{ text: 'Functional design', size: 20 }, { text: 'Covers BR-001 overall.' }, { text: 'FD-012 Photo upload', size: 15 }, { text: 'Lets a field worker attach a photo.' }, { text: 'Traces to BR-001 and BR-002.' }],
    [{ text: 'US-031 Upload story', size: 15 }, { text: 'Built on FD-012 and tested by TC-101.' }],
  ]));
  const { index, errors } = await build(root, { previous: null });
  assert.deepEqual(errors, []);
  assert.equal(index.files['Functional design.pdf'].extractor, 'pdf');
  const fd = index.nodes['FD-012'];
  assert.equal(fd.kind, 'Functional design');
  assert.equal(fd.title, 'Photo upload');
  assert.equal(fd.defs[0].at, 'FD-012 Photo upload (page 1)');
  assert.equal(fd.defs[0].heading, 'FD-012 Photo upload');
  assert.ok(fd.defs[0].hash, 'a definition carries its fingerprint');
  assert.match(fd.defs[0].body, /field worker/);
  const link = (from, to) => index.edges.find((e) => e.from === from && e.to === to);
  assert.equal(link('FD-012', 'BR-002').site.at, 'FD-012 Photo upload (page 1)');
  assert.equal(link('DOC:Functional design.pdf', 'BR-001').site.heading, 'Functional design', 'text above any ID heading is the document\'s');
  const story = link('US-031', 'FD-012');
  assert.equal(story.site.at, 'US-031 Upload story (page 2)');
  assert.equal(story.site.heading, 'US-031 Upload story');
  assert.ok(link('US-031', 'TC-101'));
});

test('PDF: a copy saved beside its Word document is not read, so nothing is defined twice', async (t) => {
  const root = pdfFolder(t);
  fs.writeFileSync(path.join(root, 'Design.docx'), await toDocx('## FD-012 Photo upload\n\nTraces to BR-001.\n'));
  fs.writeFileSync(path.join(root, 'Design.pdf'), makePdf([[{ text: 'FD-012 Photo upload', size: 15 }, { text: 'Traces to BR-001.' }]]));
  fs.writeFileSync(path.join(root, 'Notes.txt'), 'Notes: FD-020 needs a look.\n');
  fs.writeFileSync(path.join(root, 'Notes.pdf'), makePdf([[{ text: 'FD-020 Sign in', size: 15 }, { text: 'People sign in with their work account.' }]]));
  const { index } = await build(root, { previous: null });
  assert.equal(index.files['Design.pdf'].superseded, 'Design.docx');
  assert.equal(index.nodes['FD-012'].defs.length, 1);
  assert.equal(index.nodes['FD-012'].defs[0].file, 'Design.docx');
  assert.equal(index.files['Notes.pdf'].extractor, 'pdf', 'a text file of the same name is no source of a PDF');
  assert.ok(index.nodes['FD-020'].defs.length);
});

test('PDF: moving between a Word document and its PDF is not a change', async (t) => {
  const root = pdfFolder(t);
  const pdfFile = path.join(root, 'Design.pdf'), wordFile = path.join(root, 'Design.docx');
  fs.writeFileSync(pdfFile, makePdf([[{ text: 'FD-012 Photo upload', size: 15 }, { text: 'Lets a field worker attach a photo,', size: 11 }, { text: 'up to 10 MB.' }]]));
  const first = await build(root, { previous: null });
  assert.equal(first.index.nodes['FD-012'].defs[0].file, 'Design.pdf');
  fs.writeFileSync(wordFile, await toDocx('## FD-012 Photo upload\n\nLets a field worker attach a photo, up to 10 MB.\n'));
  const second = await build(root, { previous: first.index });
  assert.equal(second.index.files['Design.pdf'].superseded, 'Design.docx');
  assert.deepEqual(second.definitionChanges, [], 'the Word document added: FD-012 is not reported as changed or gone');
  fs.rmSync(wordFile);
  const third = await build(root, { previous: second.index });
  assert.equal(third.index.files['Design.pdf'].extractor, 'pdf');
  assert.deepEqual(third.definitionChanges, [], 'the Word document removed: FD-012 is read from the PDF again, not gone');
});

test('PDF: Word heading sizes and numbers', async (t) => {
  // Word's own styles: 11 pt body, 16 pt Heading 1, 13 pt Heading 2, 12 pt Heading 3; numbered headings keep their number.
  const root = pdfFolder(t);
  fs.writeFileSync(path.join(root, 'FRD.pdf'), makePdf([[
    { text: '1 Functional design', size: 16 }, { text: 'Covers the portal.', size: 11 },
    { text: '1.1 FD-001 Sign in', size: 13 }, { text: 'Users sign in with their account.', size: 11 },
    { text: '1.1.1 FD-002 Password reset', size: 12 }, { text: 'Implements REQ-002.', size: 11 },
    { text: '2.3. FD-003 Logout', size: 13 }, { text: 'Ends the visit.', size: 11 },
  ]]));
  const { index } = await build(root, { previous: null });
  for (const id of ['FD-001', 'FD-002', 'FD-003']) assert.equal(index.nodes[id]?.defs.length, 1, id);
  assert.equal(index.nodes['FD-002'].title, 'Password reset');
  assert.ok(index.edges.some((e) => e.from === 'FD-002' && e.to === 'REQ-002'), 'REQ-002 is FD-002\'s, not FD-001\'s');
  assert.ok(!index.edges.some((e) => e.from === 'FD-001' && e.to === 'FD-002'), 'a Heading 3 is a definition, not a mention');
});

test('PDF: running headers, footers and page numbers are left out', async (t) => {
  const root = pdfFolder(t);
  const footer = (n, of) => ({ text: `FD design v1.3 - Page ${n} of ${of}`, size: 9, y: 40 });
  const write = (pages) => fs.writeFileSync(path.join(root, 'Design.pdf'), makePdf(pages));
  write([
    [{ text: 'FD-012 Photo upload', size: 15 }, { text: 'Lets a field worker attach a photo.' }, footer(1, 2)],
    [{ text: 'Traces to BR-001.' }, { text: '2', size: 9, y: 20 }, footer(2, 2)],
  ]);
  const first = await build(root, { previous: null });
  const def = first.index.nodes['FD-012'].defs[0];
  assert.doesNotMatch(def.body, /Page|v1\.3/);
  assert.match(def.body, /Traces to BR-001/);
  write([
    [{ text: 'FD-012 Photo upload', size: 15 }, { text: 'Lets a field worker attach a photo.' }, footer(1, 3)],
    [{ text: 'Traces to BR-001.' }, { text: '2', size: 9, y: 20 }, footer(2, 3)],
    [{ text: 'FD-013 Payment', size: 15 }, { text: 'Takes the fee.' }, footer(3, 3)],
  ]);
  const second = await build(root, { previous: first.index });
  assert.equal(second.index.nodes['FD-012'].defs[0].hash, def.hash, 'a new page changes no section by its footer');
});

test('PDF: the reader lets the server answer between pages', async (t) => {
  const root = pdfFolder(t);
  const pages = Array.from({ length: 300 }, (_, i) => Array.from({ length: 30 }, (__, j) => ({ text: `Line ${j} of page ${i} mentions FD-${i}.` })));
  const file = path.join(root, 'Long.pdf');
  fs.writeFileSync(file, makePdf(pages));
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 1);
  try { await require('../tools/pdf').readLines(file); } finally { clearInterval(timer); }
  assert.ok(ticks > 10, `timers ran ${ticks} times while 300 pages were read`);
});

test('a folder with very many files: the walk stops and says so, and keeps what it read before', async (t) => {
  const root = pdfFolder(t);
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(root, `n${String(i).padStart(2, '0')}.md`), `## FD-${100 + i} Item\n`);
  const limit = { ...LIMIT, walk: 10 };
  const first = await build(root, { previous: null, limit });
  assert.equal(first.index.capped.stopped, 10);
  assert.ok(first.errors.some((e) => /stopped looking after the first 10/.test(e.message)));
  const all = await build(root, { previous: null });
  const second = await build(root, { previous: all.index, limit });
  assert.deepEqual(second.removed, [], 'files the stopped walk did not reach are not counted as removed');
  assert.equal(Object.keys(second.index.files).length, 30);
});

test('PDF: one with no text (a scanned image) is listed as unreadable', async (t) => {
  const root = pdfFolder(t);
  fs.writeFileSync(path.join(root, 'Scan.pdf'), makePdf([[]]));
  fs.writeFileSync(path.join(root, 'Not really.pdf'), 'not a pdf');
  const { index, errors } = await build(root, { previous: null });
  assert.match(index.files['Scan.pdf'].error, /no text to read/);
  assert.match(index.files['Not really.pdf'].error, /could not be read as a PDF/);
  assert.equal(errors.length, 2);
});

test('index survives a reload', async () => {
  const { root, first: { index } } = await fixtureFolder();
  store.save(root, index);
  assert.equal(store.indexPath(root), path.join(root, '.lumen', 'program-map', 'index.json'));
  assert.deepEqual(store.load(root), index);
  fs.writeFileSync(store.indexPath(root), JSON.stringify({ version: 0 }));
  assert.equal(store.load(root), null);
  store.save(root, index);
});

test('incremental', async () => {
  const { root, first: { index } } = await fixtureFolder();
  fs.appendFileSync(path.join(root, 'Design.md'), 'More detail on the upload.\n');
  const second = await build(root, { previous: index });
  assert.deepEqual(second.changed, ['Design.md']);
  assert.deepEqual(second.removed, []);
  assert.equal(Object.keys(second.index.nodes).length, Object.keys(index.nodes).length);
  assert.ok(!second.index.files['.lumen/program-map/index.json']);
  fs.rmSync(path.join(root, 'Broken.docx'));
  const third = await build(root, { previous: second.index });
  assert.deepEqual(third.changed, []);
  assert.deepEqual(third.removed, ['Broken.docx']);
});

test('SCTM links follow design and evidence changes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sctm-'));
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('SCTM');
    ws.addRow(['Control ID', 'Control title', 'Implementation statement', 'Design reference', 'Evidence references', 'Status']);
    ws.addRow(['SC-28', 'Protection at rest', 'Storage is encrypted.', 'Technical Design - Security > Encryption at rest', 'SC-28 - storage settings.md', 'Implemented']);
    await wb.xlsx.writeFile(path.join(root, 'SCTM.xlsx'));
    const design = path.join(root, 'Technical Design - Security.md');
    fs.writeFileSync(design, '# Technical Design - Security\n\n## Encryption at rest\nAES-256.\n');
    fs.mkdirSync(path.join(root, 'Evidence'));
    const evidence = path.join(root, 'Evidence', 'SC-28 - storage settings.md');
    fs.writeFileSync(evidence, 'Encryption is on.\n');
    const sctmEdges = (index) => index.edges.filter((e) => e.site.file === 'SCTM.xlsx').map((e) => `${e.type} ${e.from} -> ${e.to}`).sort();

    const first = await build(root, { previous: null });
    assert.equal(first.index.files['SCTM.xlsx'].extractor, 'sctm');
    assert.deepEqual(sctmEdges(first.index), ['evidences DOC:Evidence/SC-28 - storage settings.md -> SC-28', 'traces SC-28 -> DOC:Technical Design - Security.md']);

    // Nothing changed: the SCTM is reused as it is.
    const same = await build(root, { previous: first.index });
    assert.deepEqual(same.changed, []);

    // The heading is renamed and the evidence file deleted; the SCTM itself is unchanged.
    fs.writeFileSync(design, '# Technical Design - Security\n\n## Key storage\nAES-256.\n');
    fs.rmSync(evidence);
    const second = await build(root, { previous: same.index });
    assert.deepEqual(sctmEdges(second.index), []);
    assert.ok(!second.index.nodes['DOC:Evidence/SC-28 - storage settings.md']);
    assert.deepEqual(second.changed.sort(), ['SCTM.xlsx', 'Technical Design - Security.md']);
    assert.deepEqual(second.removed, ['Evidence/SC-28 - storage settings.md']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- Task 4: queries on a hand-built index ----
const query = require('../tools/program-map/query');
const KINDS = { REQ: 'Requirement', FD: 'Functional design', US: 'Story', TC: 'Test case', TASK: 'Plan task', ADO: 'Work item', TD: 'Technical design' };
function mkIndex(nodeSpecs, edgeSpecs, files = {}) {
  const nodes = {};
  for (const [id, defs, extra] of nodeSpecs) {
    const family = id.startsWith('BR-') ? 'REQ' : id.split('-')[0];
    nodes[id] = { id, family, kind: KINDS[family] || family, title: `Title of ${id}`, defs: defs.map((file) => ({ file, text: id })), ...extra };
  }
  const edges = edgeSpecs.map(([from, to]) => ({ from, to, type: 'traces', how: 'text', site: { file: 'a.md', text: `${from} cites ${to}` } }));
  return { version: 1, root: 'x', builtAt: 't', files, nodes, edges };
}
const fx = (extractor, extra) => ({ extractor, nodes: 0, edges: 0, ...extra });

test('lookup by id is case-insensitive', () => {
  const ix = mkIndex([['FD-12', ['a.md']], ['US-1', ['b.md']]], [['US-1', 'FD-12']]);
  const r = query.lookup(ix, 'fd-12');
  assert.equal(r.node.id, 'FD-12');
  assert.deepEqual(r.citedBy.map((e) => e.from), ['US-1']);
  assert.equal(query.lookup(ix, 'title of us').node.id, 'US-1');
  assert.equal(query.lookup(ix, 'nothing here').node, null);
});

test('ripple down follows citers; up follows citations', () => {
  const ix = mkIndex([['FD-12', ['a.md']], ['US-1', ['a.md']], ['TC-1', ['a.md']], ['TC-2', ['a.md']]],
    [['US-1', 'FD-12'], ['TC-1', 'US-1'], ['TC-2', 'US-1']]);
  const down = query.ripple(ix, 'FD-12');
  assert.deepEqual(down.layers.map((l) => ({ depth: l.depth, items: l.items.map((i) => i.id) })),
    [{ depth: 1, items: ['US-1'] }, { depth: 2, items: ['TC-1', 'TC-2'] }]);
  assert.ok(down.layers[0].items[0].via.site.file);
  const up = query.ripple(ix, 'TC-1', { direction: 'up' });
  assert.deepEqual(up.layers.map((l) => l.items.map((i) => i.id)), [['US-1'], ['FD-12']]);
  assert.equal(up.layers[1].depth, 2);
  assert.equal(down.truncated, false);
});

test('rippleCycle', () => {
  const ix = mkIndex([['TASK-5', ['p.xml']], ['TASK-6', ['p.xml']]], [['TASK-5', 'TASK-6'], ['TASK-6', 'TASK-5']]);
  const r = query.ripple(ix, 'TASK-5');
  assert.deepEqual(r.layers.map((l) => l.items.map((i) => i.id)), [['TASK-6']]);
});

test('ripple stops at 500', () => {
  const specs = [['FD-1', ['a.md']]];
  const edges = [];
  for (let i = 0; i < 600; i++) { specs.push([`US-${i}`, ['a.md']]); edges.push([`US-${i}`, 'FD-1']); }
  const r = query.ripple(mkIndex(specs, edges), 'FD-1');
  assert.equal(r.truncated, true);
  assert.equal(r.layers.reduce((n, l) => n + l.items.length, 0), 500);
});

test('findings', () => {
  const ix = mkIndex([
    ['BR-77', []], ['ADO-5', [], { external: true }], ['BR-1', ['a.md', 'b.md']], ['FD-3', ['a.md']],
    ['US-1', ['a.md']], ['BR-2', ['a.md']],
  ], [['US-1', 'BR-77'], ['US-1', 'ADO-5'], ['US-1', 'BR-1'], ['US-1', 'BR-2']],
  { 'a.md': fx('text'), 'b.md': fx('text') });
  const f = query.findings(ix);
  assert.deepEqual(f.dangling.map((d) => d.id), ['BR-77']);
  assert.ok(f.dangling[0].sites[0].file);
  assert.deepEqual(f.duplicates.map((d) => d.id), ['BR-1']);
  assert.deepEqual(f.uncited.map((u) => u.id), ['FD-3']);
  assert.deepEqual(query.summary(ix).findings, { dangling: 1, duplicates: 1, uncited: 1 });
  assert.equal(query.summary(ix).byKind.Requirement, 3);
});

test('findings: restatements in a traceability matrix are not duplicates; superseded files never count', () => {
  const ix = mkIndex([['BR-1', ['a.md', 'rtm.xlsx']], ['BR-2', ['a.md', 'old.md']], ['BR-3', ['a.md', 'sctm.xlsx']], ['BR-4', ['a.md', 'b.md']]],
    [['BR-1', 'BR-2'], ['BR-1', 'BR-3'], ['BR-1', 'BR-4'], ['BR-2', 'BR-1']],
    { 'a.md': fx('text'), 'b.md': fx('text'), 'rtm.xlsx': fx('trm'), 'sctm.xlsx': fx('sctm'), 'old.md': fx(null, { superseded: 'a.md' }) });
  assert.deepEqual(query.findings(ix).duplicates.map((d) => d.id), ['BR-4']);
});

test('tools answer over stdio, and a read-only chat still keeps the map up to date', () => {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-'));
  fs.cpSync(SAMPLES, root, { recursive: true });
  const run = (name, args) => {
    const input = [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }].map((x) => JSON.stringify(x)).join('\n') + '\n';
    const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'office-mcp.js')], { input, encoding: 'utf8', env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_READONLY: '1' } });
    return out.stdout.trim().split('\n').map((l) => JSON.parse(l));
  };
  const idx = path.join(root, '.lumen', 'program-map', 'index.json');
  assert.ok(!fs.existsSync(idx));
  const [list, ripple] = run('map_ripple', { id: 'BR-001', depth: 99 });
  for (const n of ['map_lookup', 'map_ripple', 'map_findings']) assert.ok(list.result.tools.some((t) => t.name === n), n);
  assert.ok(!ripple.result.isError, ripple.result.content[0].text);
  const r = JSON.parse(ripple.result.content[0].text);
  assert.ok(Array.isArray(r.layers) && r.layers.length > 0);
  assert.ok(fs.existsSync(idx), 'the cache is written even in a read-only chat (D3)');
  const [, look] = run('map_lookup', { query: 'BR-001' });
  assert.equal(JSON.parse(look.result.content[0].text).node.id, 'BR-001');
  const [, fin] = run('map_findings', {});
  const f = JSON.parse(fin.result.content[0].text);
  assert.ok(f.counts && Array.isArray(f.dangling) && f.dangling.length <= 50);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the tools answer from the chat\'s other folders without saving them into the notebook', (t) => {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-root-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-tools-other-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(root, 'Design.md'), '## FD-1 Staff screen\nShows BR-5.\n');
  fs.writeFileSync(path.join(other, 'HR private.md'), '## BR-5 Salaries\nDana earns 123456 a year.\n');
  const input = [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'map_lookup', arguments: { query: 'BR-5' } } }].map((x) => JSON.stringify(x)).join('\n') + '\n';
  const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'office-mcp.js')], { input, encoding: 'utf8', env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_FOLDERS: JSON.stringify([other]) } });
  const reply = JSON.parse(out.stdout.trim().split('\n')[0]);
  const look = JSON.parse(reply.result.content[0].text);
  assert.equal(look.node.defs.length, 1, 'the answer reads the other folder');
  assert.match(look.node.defs[0].file, /HR private\.md$/);
  const saved = fs.readFileSync(path.join(root, '.lumen', 'program-map', 'index.json'), 'utf8');
  for (const leak of ['123456', 'HR private', 'Salaries', path.basename(other)]) assert.ok(!saved.includes(leak), `${leak} is not saved`);
});

test('ripple depth: 1 to 6, and 6 only when no number is given', () => {
  for (const [v, d] of [[0, 1], [-3, 1], [1, 1], ['3', 3], [2.7, 2], [99, 6], [undefined, 6], [null, 6], ['', 6], ['abc', 6]]) assert.equal(query.clampDepth(v), d, String(v));
  const ix = mkIndex([['FD-12', ['a.md']], ['US-1', ['a.md']], ['TC-1', ['a.md']]], [['US-1', 'FD-12'], ['TC-1', 'US-1']]);
  assert.equal(query.ripple(ix, 'FD-12', { maxDepth: query.clampDepth(0) }).layers.length, 1);
});

test('program-map skill: every tool is registered; labels read plainly', () => {
  const skill = require('../lib/skills').all().find((s) => s.id === 'program-map');
  assert.ok(skill);
  assert.deepEqual(skill.readTools, ['list_office_files', 'map_lookup', 'map_ripple', 'map_findings', 'map_stale']);
  const { TOOLS } = require('../tools/office-mcp');
  for (const t of [...skill.readTools, ...skill.writeTools]) assert.ok(TOOLS.some((x) => x.name === t), `${t} exists`);
  const { officeLabel } = require('../lib/tool-labels');
  assert.equal(officeLabel('map_ripple', { id: 'FD-12' }).label, 'Following what depends on FD-12');
  assert.equal(officeLabel('map_lookup', { query: 'FD-12' }).label, 'Checking the program map for FD-12');
  assert.equal(officeLabel('map_findings', {}).label, 'Checking the program map for gaps');
  const agents = require('../lib/builtin-agents').all();
  for (const id of ['lumen', 'project-partner', 'traceability-analyst', 'change-impact-analyst']) assert.ok(agents.find((a) => a.id === id).skills.includes('program-map'), id);
});
