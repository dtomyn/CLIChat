'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

// The store must point at a throw-away folder before anything loads it.
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-onboarding-data-'));
const store = require('../lib/store');
const onboarding = require('../tools/onboarding');

const ROOT = path.join(__dirname, '..');
const PATHS = JSON.parse(fs.readFileSync(path.join(ROOT, 'defaults', 'onboarding-paths.json'), 'utf8'));
const AIDLC = path.join(ROOT, 'samples', 'aidlc');
const DEMO = path.join(ROOT, 'demo');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-onboarding-'));
const touch = (file, secondsAgo = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  const t = new Date(Date.now() - secondsAgo * 1000);
  fs.utimesSync(file, t, t);
};
const ba = () => PATHS.find((p) => p.id === 'ba');
const step = (r, id) => r.steps.find((s) => s.id === id);

test('paths are valid', () => {
  assert.equal(PATHS.length, 7);
  const ids = PATHS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'path ids are unique');
  for (const p of PATHS) {
    assert.ok(p.name && p.emoji && p.builtin === true, `${p.id} has a name, an emoji and builtin`);
    assert.ok(p.steps.length >= 4, `${p.id} has at least 4 steps`);
    assert.equal(new Set(p.steps.map((s) => s.id)).size, p.steps.length, `${p.id} step ids are unique`);
    for (const s of p.steps) {
      assert.ok(s.title && s.why, `${p.id}/${s.id} has a title and a why`);
      assert.ok(s.minutes > 0, `${p.id}/${s.id} has minutes`);
      assert.ok(s.find && s.find.kind && s.find.patterns.length, `${p.id}/${s.id} has find patterns`);
      for (const re of s.find.patterns) assert.doesNotThrow(() => new RegExp(re, 'i'), `${p.id}/${s.id} pattern ${re}`);
      const text = `${s.title} ${s.why}`;
      assert.doesNotMatch(text, /\bCLI\b/, `${p.id}/${s.id} says CLI`);
      assert.doesNotMatch(text, /session|token/i, `${p.id}/${s.id} says session or token`);
    }
  }
  assert.deepEqual(PATHS.map((p) => p.name), ['Business analyst', 'Delivery lead / PM', 'Developer', 'Tester', 'Change and training', 'Security', 'Executive sponsor']);
});

test('the store seeds the reading paths and starts progress empty', () => {
  assert.deepEqual(store.onboardingPaths.all().map((p) => p.id), PATHS.map((p) => p.id));
  assert.deepEqual(store.onboarding.all(), []);
});

test('resolves the BA path on the sample', async () => {
  const r = await onboarding.resolvePath(AIDLC, ba());
  for (const id of ['pid', 'brd']) {
    const s = step(r, id);
    assert.equal(s.status, 'found', `${id} found`);
    assert.match(s.file, /^Knowledge\//, `${id} under Knowledge/: ${s.file}`);
  }
  assert.match(step(r, 'pid').file, /PID/);
  assert.match(step(r, 'brd').file, /BRD/);
  assert.equal(step(r, 'decisions').status, 'found');
  assert.equal(step(r, 'decisions').file, 'Architecture/ADRs');
  assert.ok(r.steps.every((s) => Array.isArray(s.alternatives)));
  // The same folder written with forward slashes finds the same files and folders.
  const fwd = await onboarding.resolvePath(AIDLC.split(path.sep).join('/'), ba());
  assert.deepEqual(fwd.steps.map((s) => s.file), r.steps.map((s) => s.file));
});

test('neverPicksProposed: BRD.docx is picked over a newer BRD (proposed).docx', async () => {
  const d = tmp();
  touch(path.join(d, 'BRD.docx'), 600);
  touch(path.join(d, 'BRD (proposed).docx'));
  touch(path.join(d, 'BRD (updated).docx'));
  const s = step(await onboarding.resolvePath(d, ba()), 'brd');
  assert.equal(s.file, 'BRD.docx');
  assert.ok(!s.alternatives.some((a) => /\((proposed|updated)\)/.test(a)), s.alternatives.join(', '));
});

test('inventoryWins: the Approved row of a Knowledge Inventory beats a newer draft', async () => {
  const d = tmp();
  touch(path.join(d, 'Knowledge', 'BRD v1.2.docx'), 600);
  touch(path.join(d, 'Knowledge', 'BRD v1.3 draft.docx'));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inventory');
  ws.addRow(['Document', 'Status', 'Owner', 'Version']);
  ws.addRow(['BRD v1.3 draft.docx', 'Draft', 'Dana Smith', '1.3']);
  ws.addRow(['BRD v1.2.docx', 'Approved', 'Dana Smith', '1.2']);
  await wb.xlsx.writeFile(path.join(d, 'Knowledge Inventory.xlsx'));

  const inv = await onboarding.readInventory(d);
  assert.equal(inv.length, 2);
  assert.deepEqual(inv[1], { document: 'BRD v1.2.docx', status: 'Approved', owner: 'Dana Smith', version: '1.2', at: 'Inventory!A3' });
  assert.equal(inv.file, 'Knowledge Inventory.xlsx');

  const s = step(await onboarding.resolvePath(d, ba()), 'brd');
  assert.equal(s.file, 'Knowledge/BRD v1.2.docx');
  assert.deepEqual(s.inventory, { file: 'Knowledge Inventory.xlsx', at: 'Inventory!A3', status: 'Approved' });
  assert.ok(s.alternatives.includes('Knowledge/BRD v1.3 draft.docx'));
  // Without the inventory the newest file wins.
  assert.equal(step(await onboarding.resolvePath(d, ba(), { inventory: null }), 'brd').file, 'Knowledge/BRD v1.3 draft.docx');
});

test('missingDocsListed: an empty folder gives every step missing and the pack lists what is missing', async () => {
  const d = tmp();
  const r = await onboarding.resolvePath(d, ba());
  assert.ok(r.steps.every((s) => s.status === 'missing' && !s.file), JSON.stringify(r.steps));
  const pack = await onboarding.buildPack(d, { role: 'ba' });
  assert.ok(pack.missing.includes('purpose'));
  assert.ok(pack.missing.includes('architecture'));
  const purpose = pack.sections.find((s) => s.id === 'purpose');
  assert.deepEqual(purpose.facts.map((f) => f.text), ['Not found in this notebook']);
  assert.equal(pack.path.length, ba().steps.length);
  assert.ok(pack.path.every((s) => s.status === 'missing'));
});

test('packFactsHaveSites: the CRM demo pack cites a site for every date, risk and decision', async () => {
  const pack = await onboarding.buildPack(DEMO, { role: 'ba' });
  assert.equal(pack.schemaVersion, 1);
  assert.equal(pack.role, 'ba');
  assert.equal(pack.project, 'Contoso CRM Migration');
  assert.deepEqual(pack.sections.map((s) => s.id), ['purpose', 'dates', 'how-we-work', 'architecture', 'decisions', 'risks', 'people', 'terms', 'path']);
  for (const id of ['dates', 'risks', 'decisions']) {
    const sec = pack.sections.find((s) => s.id === id);
    assert.ok(sec.facts.length > 0, `${id} has facts`);
    for (const f of sec.facts) assert.ok(f.site && f.site.file, `${id}: "${f.text}" has a site`);
  }
  const dates = pack.sections.find((s) => s.id === 'dates').facts;
  assert.ok(dates.some((f) => /Go-live.*2027-01-05/.test(f.text) && f.site.file === 'Contoso CRM Migration.xml' && f.site.at === 'Task 39'), JSON.stringify(dates));
  assert.ok(dates.length <= 8);
  const risks = pack.sections.find((s) => s.id === 'risks').facts;
  assert.ok(risks.length <= 5);
  assert.match(risks[0].text, /R-02/, 'highest score first');
  for (const s of pack.sections) for (const f of s.facts) assert.doesNotMatch(f.text, /\S+@\S+/, 'no email addresses');
  const people = pack.sections.find((s) => s.id === 'people').facts;
  assert.ok(people.length > 0 && people.length <= 8 && people.every((f) => f.site && f.site.file));
  assert.ok(pack.missing.includes('purpose'));
  const md = onboarding.renderPackMarkdown(pack);
  assert.match(md, /^# /);
  assert.match(md, /Contoso CRM Migration\.xml/);
  assert.match(md, /Not found in this notebook/);
});

test('narrativeLabelled: a narrative becomes a labelled summary', async () => {
  const pack = await onboarding.buildPack(tmp(), { role: 'ba', narrative: { purpose: 'In short…' } });
  assert.equal(pack.sections[0].id, 'purpose');
  assert.deepEqual(pack.sections[0].summary, { text: 'In short…', label: 'Summary written by Lumen' });
  assert.equal(pack.sections[1].summary, undefined);
  assert.match(onboarding.renderPackMarkdown(pack), /Summary written by Lumen/);
});
