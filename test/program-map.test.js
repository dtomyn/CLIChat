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
