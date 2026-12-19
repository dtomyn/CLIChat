'use strict';
// Plan 29 Task 1: definition fingerprints, change detection and what refers to a changed definition.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { refresh } = require('../tools/program-map/build');
const changes = require('../tools/program-map/changes');

const REQS = '## BR-1 Fees\nFee is $10.\n';
const DESIGN = '## FD-1 Pay\nImplements BR-1.\n';

function folder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-changes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'Reqs.md'), REQS);
  fs.writeFileSync(path.join(root, 'Design.md'), DESIGN);
  return root;
}
const stale = (r, root) => changes.staleLinks(r.index, changes.loadChecks(root));
const editReqs = (root, text) => fs.writeFileSync(path.join(root, 'Reqs.md'), text);

test('normalise trims lines, collapses spaces and drops empty lines', () => {
  assert.equal(changes.normalise('  a   b \r\n\r\n\tc\n'), 'a b\nc');
  for (const h of ['Last updated', 'last modified', 'Modified by', 'Updated on', 'Reviewer', 'Reviewed by']) assert.match(h, changes.IGNORED_HEADERS);
  assert.doesNotMatch('Description', changes.IGNORED_HEADERS);
});

test('firstBuildNoAlerts', async (t) => {
  const root = folder(t);
  const r = await refresh(root);
  assert.deepEqual(r.definitionChanges, []);
  const def = r.index.nodes['BR-1'].defs[0];
  assert.match(def.hash, /^[0-9a-f]{16}$/);
  assert.equal(def.body, 'Fee is $10.');
  assert.deepEqual(stale(r, root), []);
  assert.ok(changes.loadChecks(root)['FD-1→BR-1'], 'the link is recorded as checked');
});

test('editRaisesAlert', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  const r = await refresh(root);
  assert.equal(r.definitionChanges.length, 1);
  const { id, oldBody, newBody, file, oldHash, newHash } = r.definitionChanges[0];
  assert.deepEqual({ id, oldBody, newBody, file }, { id: 'BR-1', oldBody: 'Fee is $10.', newBody: 'Fee is $12.', file: 'Reqs.md' });
  assert.ok(oldHash && newHash && oldHash !== newHash);
  const links = stale(r, root);
  assert.equal(links.length, 1);
  assert.equal(links[0].from, 'FD-1');
  assert.equal(links[0].to, 'BR-1');
  assert.equal(links[0].editedSince, false);
  assert.equal(links[0].change.id, 'BR-1');
  assert.equal(links[0].change.newBody, 'Fee is $12.');
  assert.equal(links[0].site.file, 'Design.md');
});

test('whitespaceIgnored', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\n\n    Fee   is $10.   \n\n\n');
  const r = await refresh(root);
  assert.deepEqual(r.changed, ['Reqs.md'], 'the file itself was read again');
  assert.deepEqual(r.definitionChanges, []);
  assert.deepEqual(stale(r, root), []);
});

test('ignoredColumnsDontCount', async (t) => {
  const root = folder(t);
  const file = path.join(root, 'RTM.xlsx');
  const book = async (description, updated) => {
    const wb = new ExcelJS.Workbook();
    const br = wb.addWorksheet('Business Requirements');
    br.addRow(['ID', 'Title', 'Description', 'Last updated']);
    br.addRow(['BR-7', 'Renewal', description, updated]);
    const fd = wb.addWorksheet('Functional Design');
    fd.addRow(['ID', 'Title', 'Traces To']);
    fd.addRow(['FD-7', 'Renewal screen', 'BR-7']);
    await wb.xlsx.writeFile(file);
  };
  await book('Renew online', '2026-12-01');
  const first = await refresh(root);
  assert.equal(first.index.nodes['BR-7'].defs[0].body, 'ID: BR-7\nTitle: Renewal\nDescription: Renew online');
  await book('Renew online', '2026-12-18');
  const second = await refresh(root);
  assert.deepEqual(second.changed, ['RTM.xlsx']);
  assert.deepEqual(second.definitionChanges, []);
  await book('Renew online or by post', '2026-12-18');
  const third = await refresh(root);
  assert.deepEqual(third.definitionChanges.map((c) => c.id), ['BR-7']);
  assert.deepEqual(stale(third, root).map((l) => `${l.from}→${l.to}`), ['FD-7→BR-7']);
});

test('editedSince', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  await refresh(root);
  fs.writeFileSync(path.join(root, 'Design.md'), '## FD-1 Pay\nImplements BR-1, with a receipt.\n');
  const r = await refresh(root);
  const link = stale(r, root).find((l) => l.from === 'FD-1' && l.to === 'BR-1');
  assert.ok(link, 'still out of date: editing the citing section is not a review');
  assert.equal(link.editedSince, true);
});

test('markCheckedClears', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  const r = await refresh(root);
  assert.equal(stale(r, root).length, 1);
  changes.markChecked(root, ['FD-1→BR-1'], { by: 'Dana', how: 'reviewed' });
  assert.deepEqual(stale(r, root), []);
  const entry = changes.loadChecks(root)['FD-1→BR-1'];
  assert.equal(entry.by, 'Dana');
  assert.equal(entry.how, 'reviewed');
  assert.equal(entry.hash, r.index.nodes['BR-1'].defs[0].hash);
  assert.equal(entry.fromHash, r.index.nodes['FD-1'].defs[0].hash);
  assert.ok(entry.checkedAt);
});

test('renamedFileNoAlerts', async (t) => {
  const root = folder(t);
  await refresh(root);
  fs.renameSync(path.join(root, 'Reqs.md'), path.join(root, 'Requirements.md'));
  const r = await refresh(root);
  assert.ok(!r.definitionChanges.some((c) => c.oldHash && c.newHash), JSON.stringify(r.definitionChanges));
  assert.deepEqual(stale(r, root), []);
});

test('changesAreAppended', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $15.\n');
  await refresh(root);
  const lines = fs.readFileSync(path.join(root, '.lumen', 'program-map', 'changes.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  const list = changes.readChanges(root, { id: 'BR-1' });
  assert.deepEqual(list.map((c) => c.newBody), ['Fee is $12.', 'Fee is $15.']);
  assert.ok(list.every((c) => c.detectedAt));
  assert.deepEqual(changes.readChanges(root, { id: 'FD-1' }), []);
});

test('missing, empty or broken state counts as a first build', async (t) => {
  const root = folder(t);
  await refresh(root);
  const dir = path.join(root, '.lumen', 'program-map');
  fs.writeFileSync(path.join(dir, 'checks.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'changes.jsonl'), 'garbage\n\n{"id":');
  assert.deepEqual(changes.loadChecks(root), {});
  assert.deepEqual(changes.readChanges(root), []);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  const r = await refresh(root);
  assert.deepEqual(stale(r, root), [], 'no record of what was checked: everything is checked now');
  assert.deepEqual(changes.readChanges(root, { id: 'BR-1' }).map((c) => c.newBody), ['Fee is $12.'], 'a damaged last line does not swallow the next');
  fs.writeFileSync(path.join(dir, 'checks.json'), '');
  assert.deepEqual(changes.loadChecks(root), {});
});
