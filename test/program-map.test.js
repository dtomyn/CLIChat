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
  assert.deepEqual(EXTRACTORS.map((e) => e.name), ['trm', 'plan', 'raid', 'sctm', 'tests', 'backlog', 'cia', 'adr', 'openapi', 'text', 'sheet']);
});

test('builds from the aidlc sample', async () => {
  const { root, first: { index } } = await fixtureFolder();
  assert.equal(index.version, 1);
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
  assert.deepEqual(to('Security design.md'), ['AC-2', 'DEC-4']);
  assert.equal(index.nodes['AC-2'].kind, 'Security control');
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
