'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const people = require('../tools/people');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-people-'));
const area = (topic, how = 'raid-owner') => ({ topic, how, site: { file: 'x.xlsx' } });

test('nameVariants: Dana Smith and Smith, Dana merge; D. Smith stays separate', () => {
  const merged = people.mergePeople([
    { name: 'Dana Smith', roles: [], areas: [area('A')] },
    { name: 'Smith, Dana', roles: [], areas: [area('B')] },
    { name: 'D. Smith', roles: [], areas: [area('C')] },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((p) => p.name === 'Dana Smith').areas.length, 2);
  assert.ok(merged.find((p) => p.name === 'D. Smith'));
});

test('noContactDetails: email and phone are stripped from a name', () => {
  assert.equal(people.normaliseName('Dana Smith <dana@contoso.com>, 613-555-0100'), 'Dana Smith');
  assert.equal(people.normaliseName('Dana Smith (fictional)'), 'Dana Smith');
  assert.equal(people.normaliseName('dana@contoso.com'), null);
});

test('roleNotName: an owner line with a role gives a role, not a person', async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'Plan.md'), '# Plan\n\nOwner: Delivery Lead (fictional) · Author: Dana Smith <dana@contoso.com>, 613-555-0100\n');
  const r = await people.readPeople(root);
  assert.ok(!r.people.some((p) => /delivery lead/i.test(p.name)));
  assert.ok(r.roleOwners.some((x) => x.role === 'Delivery Lead'));
  const dana = r.people.find((p) => p.name === 'Dana Smith');
  assert.ok(dana && dana.areas[0].how === 'owner-line');
  assert.ok(!JSON.stringify(r).includes('@'));
});

test('fromTheDemo: reads RAID owners and plan resources, every area has a site.file', async () => {
  const root = tmp();
  fs.cpSync(path.join(__dirname, '..', 'demo'), root, { recursive: true });
  const r = await people.readPeople(root);
  const areas = r.people.flatMap((p) => p.areas);
  assert.ok(areas.some((a) => a.how === 'raid-owner'));
  assert.ok(areas.some((a) => a.how === 'plan-resource'));
  assert.ok(areas.some((a) => a.how === 'capacity'));
  assert.ok(areas.every((a) => a.site && a.site.file && !path.isAbsolute(a.site.file)));
  assert.ok(!JSON.stringify(r).includes('@'));
});

test('whoToAskScores: the RAID owner of the matching item ranks first', () => {
  const list = [
    { name: 'Ben Carter', roles: [], areas: [area('Data migration rehearsal')] },
    { name: 'Priya Shah', roles: [], areas: [{ topic: 'Training', how: 'plan-resource', site: { file: 'p.xml' } }] },
  ];
  const r = people.whoToAsk(list, 'who should I ask about migration?');
  assert.equal(r[0].name, 'Ben Carter');
  assert.equal(r[0].why[0].how, 'raid-owner');
  assert.ok(!r.some((p) => p.name === 'Priya Shah'));
});

test('whoToAsk adds owners of items that define or cite an ID from a program map', () => {
  const list = [
    { name: 'Ben Carter', roles: [], areas: [{ topic: 'Duplicate records', how: 'raid-owner', site: { file: 'RAID.xlsx', at: 'Risks!A3' } }] },
    { name: 'Priya Shah', roles: [], areas: [{ topic: 'Training', how: 'plan-resource', site: { file: 'p.xml', at: 'Task 2' } }] },
  ];
  const map = { nodes: { 'FD-012': { id: 'FD-012', defs: [{ file: 'FDD.md' }] } }, edges: [{ from: 'RISK-3', to: 'FD-012', site: { file: 'RAID.xlsx', at: 'Risks!A3' } }] };
  const r = people.whoToAsk(list, 'who owns FD-012', { map });
  assert.deepEqual(r.map((p) => p.name), ['Ben Carter']);
  assert.equal(r[0].why[0].how, 'map');
});

test('noEmailAnywhere: emails in titles, owners and snippets never come out', async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'Charter.md'), '# Contact dana@contoso.com\n\nOwner: Smith, Dana <dana@contoso.com> 613-555-0100\n');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Risks');
  ws.addRow(['ID', 'Risk', 'Owner', 'Status', 'Probability', 'Impact']);
  ws.addRow(['R1', 'Call ben@contoso.com about the data', 'Ben Carter <ben@contoso.com>', 'Open', 'High', 'High']);
  await wb.xlsx.writeFile(path.join(root, 'RAID Log.xlsx'));
  const r = await people.readPeople(root);
  assert.ok(r.people.length >= 2);
  assert.ok(!/@/.test(JSON.stringify(r)), JSON.stringify(r));
  assert.ok(!/613/.test(JSON.stringify(r)));
});
