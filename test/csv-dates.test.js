// CSV dates east of UTC. This file runs in Paris time (node --test gives each test file its own process, so the time
// zone set here does not reach other test files). It must be set before any tool module is loaded.
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const status = require('../tools/status');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-csv-dates-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

test('the time zone is in effect: Paris is ahead of UTC', () => {
  assert.ok(new Date(2026, 10, 15).getTimezoneOffset() < 0);
});

test('a RAID log saved as CSV keeps its dates and numbers', async () => {
  const file = path.join(temp, 'RAID export.csv');
  fs.writeFileSync(file, 'ID,Type,Title,Owner,Status,Due,Score\nR-1,Risk,Vendor late,Ana,Open,2026-11-15,9\nI-1,Issue,Sandbox down,Ben,Open,2026-11-02T00:00:00,\n');
  const items = await status.readRaid(file);
  assert.deepEqual(items.map((x) => [x.id, x.kind, x.due, x.score]), [['R-1', 'risk', '2026-11-15', 9], ['I-1', 'issue', '2026-11-02', null]]);
});
