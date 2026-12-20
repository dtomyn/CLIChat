'use strict';
// Plan 29 Task 1: definition fingerprints, change detection and what refers to a changed definition.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { build, refresh, LIMIT } = require('../tools/program-map/build');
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
  for (const h of ['Last updated', 'last modified', 'Last Changed', 'Last edited', 'Modified by', 'Updated on', 'Date modified', 'Changed by', 'Reviewer', 'Reviewed by']) assert.match(h, changes.IGNORED_HEADERS);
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

// ------------------------------------------------------------------ review fixes
test('another folder coming and going raises nothing', async (t) => {
  const root = folder(t);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-other-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  fs.writeFileSync(path.join(other, 'Shared.md'), '## BR-5 Shared fee\nFee is $3.\n');
  fs.writeFileSync(path.join(root, 'Design.md'), `${DESIGN}## FD-2 Share\nUses BR-5.\n`);
  const withOther = await refresh(root, { folders: [other] });
  assert.equal(withOther.index.nodes['BR-5'].defs.length, 1);
  const without = await refresh(root); // the map page builds the folder alone
  assert.deepEqual(without.definitionChanges, []);
  assert.deepEqual(stale(without, root), []);
  assert.deepEqual(changes.readChanges(root), []);
  const again = await refresh(root, { folders: [other] });
  assert.deepEqual(again.definitionChanges, []);
  assert.deepEqual(stale(again, root), []);
  // What is out of date is about the notebook's own items: an item defined only in another folder is not tracked.
  await refresh(root);
  fs.writeFileSync(path.join(other, 'Shared.md'), '## BR-5 Shared fee\nFee is $4.\n');
  const later = await refresh(root, { folders: [other] });
  assert.equal(later.index.nodes['BR-5'].defs[0].body, 'Fee is $4.', 'the answer still reads the other folder');
  assert.deepEqual(changes.staleLinks(later.own, changes.loadChecks(root)), []);
  assert.deepEqual(changes.readChanges(root), []);
});

// ------------------------------------------------------------------ final review fixes
function otherFolder(t, files) {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-other-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(other, name), text);
  return other;
}
const savedText = (root) => ['index.json', 'checks.json', 'changes.jsonl']
  .map((f) => { try { return fs.readFileSync(path.join(root, '.lumen', 'program-map', f), 'utf8'); } catch { return ''; } }).join('\n');

test('files from the chat\'s other folders never reach the notebook\'s saved map', async (t) => {
  const root = folder(t);
  fs.writeFileSync(path.join(root, 'Design.md'), `${DESIGN}## FD-2 Staff\nUses BR-5.\n`);
  const other = otherFolder(t, { 'HR private.md': '## BR-5 Salaries\nDana earns 123456 a year.\n' });
  const r = await refresh(root, { folders: [other] });
  assert.equal(r.index.nodes['BR-5'].defs.length, 1, 'the answer includes the other folder');
  assert.ok(path.isAbsolute(r.index.nodes['BR-5'].defs[0].file));
  assert.equal(r.own.nodes['BR-5'].defs.length, 0, 'the notebook\'s own map does not');
  fs.writeFileSync(path.join(other, 'HR private.md'), '## BR-5 Salaries\nDana earns 654321 a year.\n');
  await refresh(root, { folders: [other] });
  const text = savedText(root);
  for (const leak of ['123456', '654321', 'HR private', 'Salaries', path.basename(other)]) assert.ok(!text.includes(leak), `${leak} is not saved`);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, '.lumen', 'program-map', 'index.json'), 'utf8')).files).sort(), ['Design.md', 'Reqs.md']);
});

test('an item defined in the notebook and in another folder: builds with and without that folder agree', async (t) => {
  const root = folder(t);
  const other = otherFolder(t, { 'Shared.md': '## BR-1 Fees\nFee is $99.\n' });
  const a = await refresh(root, { folders: [other] });
  assert.equal(a.index.nodes['BR-1'].defs.length, 2);
  assert.equal(changes.currentHash(a.index, 'BR-1'), changes.currentHash(a.own, 'BR-1'), 'only the notebook\'s definition counts');
  const b = await refresh(root);
  const c = await refresh(root, { folders: [other] });
  for (const r of [b, c]) { assert.deepEqual(r.definitionChanges, []); assert.deepEqual(stale(r, root), []); }
  assert.deepEqual(changes.readChanges(root), []);
  assert.deepEqual(c.own.nodes, b.own.nodes, 'the same saved map either way');
  // A change in the other folder's copy is not the notebook's change.
  fs.writeFileSync(path.join(other, 'Shared.md'), '## BR-1 Fees\nFee is $98.\n');
  const d = await refresh(root, { folders: [other] });
  assert.deepEqual(changes.staleLinks(d.own, changes.loadChecks(root)), []);
  assert.deepEqual(changes.staleLinks(d.index, changes.loadChecks(root)), []);
  // The notebook's own change shows with and without the other folder.
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  const e = await refresh(root, { folders: [other] });
  assert.deepEqual(changes.staleLinks(e.own, changes.loadChecks(root)).map((l) => `${l.from}→${l.to}`), ['FD-1→BR-1']);
  const f = await refresh(root);
  assert.deepEqual(stale(f, root).map((l) => `${l.from}→${l.to}`), ['FD-1→BR-1']);
});

test('a second "(updated) (2)" copy counts as the same file', async (t) => {
  const root = folder(t);
  await refresh(root);
  fs.writeFileSync(path.join(root, 'Reqs (updated) (2).md'), '## BR-1 Fees\nFee is $12.\n');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(root, 'Reqs (updated) (2).md'), later, later);
  const r = await refresh(root);
  assert.equal(r.index.files['Reqs.md'].superseded, 'Reqs (updated) (2).md');
  assert.deepEqual(r.definitionChanges.map((c) => [c.id, c.oldBody, c.newBody]), [['BR-1', 'Fee is $10.', 'Fee is $12.']], 'a change, not a removal');
});

test('an unchanged file is not read again when its size and time match', async (t) => {
  const root = folder(t);
  const old = new Date(Date.now() - 3600000);
  for (const f of ['Reqs.md', 'Design.md']) fs.utimesSync(path.join(root, f), old, old);
  const first = await refresh(root);
  const snapshot = require('../tools/snapshot');
  const real = snapshot.fingerprint;
  const read = [];
  snapshot.fingerprint = async (f) => { read.push(path.basename(f)); return real(f); };
  t.after(() => { snapshot.fingerprint = real; });
  const second = await build(root, { previous: first.own });
  assert.deepEqual(read, [], 'nothing hashed');
  assert.deepEqual(second.changed, []);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n'); // changed just now: read again
  const third = await build(root, { previous: second.own });
  assert.deepEqual(read, ['Reqs.md']);
  assert.deepEqual(third.changed, ['Reqs.md']);
});

test('a file that cannot be read keeps its items', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, `${REQS}## Notes\n${'x'.repeat(200)}\n`);
  const r = await refresh(root, { limit: { files: LIMIT.files, bytes: 100 } });
  assert.deepEqual(r.errors.map((e) => e.file), ['Reqs.md']);
  assert.equal(r.index.nodes['BR-1'].defs[0].body, 'Fee is $10.', 'what it held last time');
  assert.deepEqual(r.definitionChanges, []);
  assert.deepEqual(stale(r, root), []);
  const back = await refresh(root); // readable again: read afresh
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.definitionChanges, []);
});

test('files past the file limit keep their items', async (t) => {
  const root = folder(t);
  await refresh(root);
  const r = await refresh(root, { limit: { files: 1, bytes: LIMIT.bytes } });
  assert.match(r.errors[0].message, /Only the first 1 of 2 files/);
  assert.deepEqual(require('../tools/program-map/query').summary(r.index).capped, { read: 1, total: 2 }, 'the page can say so');
  assert.equal(require('../tools/program-map/query').summary((await refresh(root)).index).capped, undefined);
  assert.ok(r.index.nodes['BR-1'].defs.length && r.index.nodes['FD-1'].defs.length);
  assert.deepEqual(r.definitionChanges, []);
  assert.deepEqual(stale(r, root), []);
});

test('a deleted definition still makes what refers to it out of date', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, 'Nothing here yet.\n');
  const r = await refresh(root);
  assert.deepEqual(r.definitionChanges.map((c) => [c.id, c.newHash]), [['BR-1', null]]);
  const links = stale(r, root);
  assert.deepEqual(links.map((l) => `${l.from}→${l.to}`), ['FD-1→BR-1']);
  assert.equal(links[0].change.newHash, null);
});

test('an item with no definition counts only when it was removed from a walked file', () => {
  const index = { root: path.resolve('nb'), folders: [], nodes: { 'FD-1': { id: 'FD-1', defs: [] }, 'BR-1': { id: 'BR-1', defs: [] } }, edges: [{ from: 'FD-1', to: 'BR-1', type: 'mentions', site: { file: 'Design.md' } }] };
  const checks = { 'FD-1→BR-1': { hash: 'aaaaaaaaaaaaaaaa', fromHash: null } };
  assert.deepEqual(changes.staleLinks(index, checks, []), [], 'in a file that could not be read, or another folder');
  const elsewhere = { id: 'BR-1', file: path.resolve('elsewhere', 'Shared.md'), oldHash: 'aaaaaaaaaaaaaaaa', newHash: null };
  assert.deepEqual(changes.staleLinks(index, checks, [elsewhere]), []);
  assert.equal(changes.staleLinks(index, checks, [{ ...elsewhere, file: 'Reqs.md' }]).length, 1);
});

test('the same change is recorded once', (t) => {
  const root = folder(t);
  const c = { id: 'BR-1', file: 'Reqs.md', oldHash: 'a', newHash: 'b', oldBody: 'x', newBody: 'y' };
  assert.equal(changes.appendChanges(root, [c]).length, 1);
  assert.deepEqual(changes.appendChanges(root, [c]), []);
  changes.appendChanges(root, [{ ...c, oldHash: 'b', newHash: 'c' }]);
  assert.equal(changes.readChanges(root, { id: 'BR-1' }).length, 2);
});

test('build alone records nothing; refresh records after saving', async (t) => {
  const root = folder(t);
  await refresh(root);
  editReqs(root, '## BR-1 Fees\nFee is $12.\n');
  const r = await build(root);
  assert.equal(r.definitionChanges.length, 1);
  assert.deepEqual(changes.readChanges(root), []);
  await refresh(root);
  assert.equal(changes.readChanges(root).length, 1);
});

// ---- Task 2: the watcher ----
const mapWatch = require('../lib/server/map-watch');
const mapBuild = require('../lib/server/map-build');
const mapStore = require('../tools/program-map/store');

const fakeStore = (workspace, chats = []) => ({
  settings: { get: () => ({ workspace }) },
  conversations: { list: () => chats.map((c, i) => ({ id: `c${i}`, ...c })) },
});

test('firstTickBaselines', async (t) => {
  const root = folder(t);
  const w = mapWatch.start({ store: fakeStore(root) });
  t.after(() => w.stop());
  await w.tick();
  assert.ok(fs.existsSync(path.join(root, '.lumen', 'program-map', 'index.json')));
  assert.ok(Object.keys(changes.loadChecks(root)).length, 'checks.json holds the baseline');
  assert.deepEqual(changes.staleLinks(mapStore.load(root), changes.loadChecks(root)), []);
});

test('watchesRecentFoldersOnly', async (t) => {
  const [home, recent, old, gone] = [folder(t), folder(t), folder(t), path.join(os.tmpdir(), 'pm-no-such-folder')];
  const day = 86400000, now = Date.now();
  const built = [];
  const w = mapWatch.start({
    store: fakeStore(home, [{ workspace: old, updatedAt: now - 8 * day }, { workspace: recent, updatedAt: now - day }, { workspace: gone, updatedAt: now }]),
    build: async (ws) => { built.push(ws); },
  });
  t.after(() => w.stop());
  await w.tick();
  assert.deepEqual(built, [home, recent]);
  assert.ok(!built.includes(old) && !built.includes(gone));
});

test('at most ten folders are watched', async (t) => {
  const dirs = Array.from({ length: 12 }, () => folder(t));
  const built = [];
  const w = mapWatch.start({ store: fakeStore(dirs[0], dirs.slice(1).map((d) => ({ workspace: d, updatedAt: Date.now() }))), build: async (ws) => { built.push(ws); } });
  t.after(() => w.stop());
  await w.tick();
  assert.equal(built.length, 10);
});

test('refreshIsSerial', async (t) => {
  let active = 0, peak = 0, calls = 0;
  const w = mapWatch.start({
    store: fakeStore('x'),
    build: async () => { calls++; active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 20)); active--; },
  });
  t.after(() => w.stop());
  await Promise.all([w.refresh('/a'), w.refresh('/a'), w.tick()]);
  assert.equal(calls >= 2, true);
  assert.equal(peak, 1);
});

test('a failing build never throws out of the watcher', async (t) => {
  const root = folder(t);
  const w = mapWatch.start({ store: fakeStore(root), build: async () => { throw new Error('boom'); } });
  t.after(() => w.stop());
  await w.tick();
  await w.refresh(root);
});

test('the route guard and the watcher share one build per folder', async (t) => {
  const root = folder(t);
  const [a, b] = [mapBuild.rebuild(root), mapBuild.rebuild(root)];
  assert.equal(a, b);
  await a;
  assert.equal(mapBuild.running(root), undefined);
});
