// Dates across a clock change. This file runs in New York time (node --test gives each test file its own process, so
// the time zone set here does not reach other test files). It must be set before any tool module is loaded.
process.env.TZ = 'America/New_York';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const project = require('../tools/project');
const capacity = require('../tools/capacity');
const status = require('../tools/status');
const gov = require('../tools/governance');

const DEMO = path.join(__dirname, '..', 'demo');
const PLAN = path.join(DEMO, 'Contoso CRM Migration.xml');
const CAP = path.join(DEMO, 'Team Capacity - Q4 2026.xlsx');
const BACKLOG = path.join(DEMO, 'ADO Backlog Export - 30 Oct 2026.xlsx');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-dst-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('the time zone is in effect: New York clocks go back on 1 November 2026', () => {
  assert.notEqual(new Date(2026, 9, 31).getTimezoneOffset(), new Date(2026, 10, 2).getTimezoneOffset());
});

test('day arithmetic counts calendar days across the clock change', () => {
  const d = project.toDate;
  assert.equal(project.iso(project.addDays(d('2026-10-31'), 2)), '2026-11-02');
  assert.equal(project.iso(project.addDays(d('2026-11-02'), -1)), '2026-11-01');
  assert.equal(project.workdaysBetween(d('2026-10-30'), d('2026-11-02')), 1);
  assert.equal(project.workdaysBetween(d('2026-10-26'), d('2026-11-09')), 10);
  assert.equal(project.workdaysBetween(d('2026-11-09'), d('2026-10-26')), -10);
  assert.equal(project.iso(project.addWorkdays(d('2026-10-30'), 1)), '2026-11-02');
});

test('capacity weeks stay on Mondays with full capacity after the clock change', async () => {
  const r = await capacity.analyzeCapacity(CAP, { plan: PLAN, backlog: BACKLOG });
  const tom = r.people.find((x) => x.person === 'Tom Becker');
  assert.deepEqual(tom.weeks.map((w) => w.week), ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']);
  assert.ok(tom.weeks.every((w) => w.capacityHours === 40));
  assert.deepEqual(tom.weeks.slice(0, 4).map((w) => w.planDemandHours), [60, 68, 64, 16]);
  const over = r.conflicts.overloadedWeeks.map((w) => `${w.person}@${w.week}`);
  assert.ok(over.includes('Aisha Khan@2026-11-02'));
  assert.ok(over.includes('Marcus Lee@2026-11-23'));
});

test('the look-ahead window and over-allocation keep their last day', () => {
  assert.deepEqual(project.lookahead(PLAN, { from: '2026-10-29', days: 7 }).window, { from: '2026-10-29', to: '2026-11-04' });
  const a = project.analyze(PLAN, '2026-10-28');
  const by = Object.fromEntries(a.overallocatedResources_next6Weeks.map((o) => [o.resource, o]));
  assert.deepEqual([by['Tom Becker'].days, by['Tom Becker'].lastDay], [6, '2026-11-04']);
  assert.equal(by['Marcus Lee'].firstDay, '2026-12-09');
});

test('a RAID date from a formula is read as typed, not a day early', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Issues');
  ws.addRow(['ID', 'Issue', 'Raised', 'Due', 'Status']);
  ws.addRow(['I-1', 'Sandbox down', new Date(Date.UTC(2026, 9, 1)), { formula: 'C2+29', result: new Date(Date.UTC(2026, 9, 30)) }, 'Open']);
  const file = path.join(temp, 'RAID formula.xlsx');
  await wb.xlsx.writeFile(file);
  const [item] = await status.readRaid(file);
  assert.equal(item.due, '2026-10-30');
});

test('the gate pack is dated with the local day', async () => {
  const root = fs.mkdtempSync(path.join(temp, 'gate-'));
  const md = require('../tools/md-export');
  fs.writeFileSync(path.join(root, 'FDD v2.docx'), (await md.toDocx('# FDD\n\nBody', { properties: { Approver: 'Grace Lead', 'Approved at': '2026-10-01T00:00:00Z', Version: '2.0' } })).buffer);
  // 22:00 on 6 November in New York is already 7 November in UTC.
  const r = await gov.assembleGatePack({ gate: 'Build gate', artefacts: [{ name: 'FDD', path: 'FDD v2.docx' }] }, { root, now: new Date('2026-11-07T03:00:00Z') });
  assert.match(fs.readFileSync(path.join(root, r.saved.index), 'utf8'), /Assembled 2026-11-06\./);
});
