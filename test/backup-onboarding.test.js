'use strict';
// Intent 100 / 79: New here? progress (data/onboarding.json) and the reading paths (data/onboarding-paths.json) are in a
// backup, and both Replace and Add bring them back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const JSZip = require('jszip');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-backup-onboarding-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const store = require('../lib/store');
const backup = require('../lib/backup');
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const MINE = { id: 'mine', name: 'My own path', emoji: '⭐', steps: [{ id: 'brd', title: 'The BRD', why: 'Mine', minutes: 5, find: { kind: 'brd', patterns: ['\\bBRD\\b'] } }] };

test('a backup holds New here? progress and the reading paths, and Replace brings them back', async () => {
  for (const ok of ['onboarding.json', 'onboarding-paths.json', 'onboarding-paths.removed.json']) assert.ok(backup.entryKind(ok).kind, ok);
  const rec = store.onboarding.upsert({ workspace: temp, person: 'Pat', role: 'ba', steps: { pid: { doneAt: '2026-12-01T10:00:00.000Z', file: 'PID.docx', hashAtDone: 'abc' } }, quizzes: {} });
  store.onboardingPaths.upsert(MINE);
  const buffer = await backup.build();
  const names = Object.keys((await JSZip.loadAsync(buffer)).files);
  assert.ok(names.includes('onboarding.json'), names.join(', '));
  assert.ok(names.includes('onboarding-paths.json'), names.join(', '));

  const target = path.join(temp, 'empty');
  const zipFile = path.join(temp, 'b.zip');
  fs.writeFileSync(zipFile, buffer);
  const script = "require('./lib/backup').apply(require('fs').readFileSync(process.argv[1]), 'replace').then((r) => console.log(JSON.stringify(r)), (e) => { console.error(e.message); process.exit(1); })";
  execFileSync(process.execPath, ['-e', script, zipFile], { cwd: path.join(__dirname, '..'), env: { ...process.env, LUMEN_DATA: target }, encoding: 'utf8' });
  const restored = JSON.parse(fs.readFileSync(path.join(target, 'onboarding.json'), 'utf8'));
  assert.deepEqual(restored, [rec]);
  const paths = JSON.parse(fs.readFileSync(path.join(target, 'onboarding-paths.json'), 'utf8'));
  assert.ok(paths.some((p) => p.id === 'mine' && p.name === 'My own path'));
});

test('Add brings back a progress record that is not here and keeps one that is', async () => {
  const kept = store.onboarding.all()[0];
  const buffer = await backup.build();
  const other = store.onboarding.upsert({ workspace: path.join(temp, 'x'), person: 'Pat', role: 'tester', steps: {}, quizzes: {} });
  store.onboarding.replace([other]);
  const r = await backup.apply(buffer, 'add');
  const ids = store.onboarding.all().map((x) => x.id).sort();
  assert.deepEqual(ids, [kept.id, other.id].sort());
  assert.equal(r.added.onboarding, 1);
});
