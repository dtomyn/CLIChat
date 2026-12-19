'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');

const ROOT = path.join(__dirname, '..');
const PATHS = JSON.parse(fs.readFileSync(path.join(ROOT, 'defaults', 'onboarding-paths.json'), 'utf8'));

// The store must point at a throw-away folder before anything loads it. An older install saved the BA path with stale
// steps, and the person has a path of their own.
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-onboarding-data-'));
const CUSTOM = { id: 'mine', name: 'My own path', emoji: '⭐', steps: [{ id: 'brd', title: 'The BRD', why: 'Mine', minutes: 5, find: { kind: 'brd', patterns: ['\\bBRD\\b'] } }] };
fs.writeFileSync(path.join(process.env.LUMEN_DATA, 'onboarding-paths.json'), JSON.stringify([
  { ...PATHS[0], steps: PATHS[0].steps.slice(0, 2).map((st) => ({ ...st, title: 'Old title' })) }, CUSTOM,
]));
const store = require('../lib/store');
const onboarding = require('../tools/onboarding');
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

test('the store seeds the reading paths, refreshes stale built-ins and starts progress empty', () => {
  const saved = store.onboardingPaths.all();
  assert.deepEqual(saved.map((p) => p.id).sort(), [...PATHS.map((p) => p.id), 'mine'].sort());
  assert.deepEqual(saved.find((p) => p.id === 'ba'), PATHS[0], 'the stale built-in is refreshed from defaults');
  assert.deepEqual(saved.find((p) => p.id === 'mine'), CUSTOM, 'a path of the person\'s own is left alone');
  assert.deepEqual(store.onboarding.all(), []);
});

test('the saved paths are the source: a path of the person\'s own resolves by id', async () => {
  assert.deepEqual(onboarding.storedPaths().map((p) => p.id), store.onboardingPaths.all().map((p) => p.id));
  const d = tmp();
  touch(path.join(d, 'BRD.docx'));
  assert.equal((await onboarding.resolvePath(d, 'mine')).steps[0].file, 'BRD.docx');
  assert.equal((await onboarding.buildPack(d, { role: 'mine' })).roleName, 'My own path');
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

test('neverPicksProposed: a lone BRD (proposed).docx is not picked, only offered', async () => {
  const d = tmp();
  touch(path.join(d, 'BRD (proposed).docx'));
  const s = step(await onboarding.resolvePath(d, ba()), 'brd');
  assert.equal(s.status, 'missing');
  assert.equal(s.file, undefined);
  assert.deepEqual(s.alternatives, ['BRD (proposed).docx']);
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

  // A proposed update of the inventory beside it (governance.diffInventory writes one) is never read.
  const prop = new ExcelJS.Workbook();
  const pws = prop.addWorksheet('Inventory');
  pws.addRow(['Document', 'Status']);
  pws.addRow(['BRD v1.3 draft.docx', 'Approved']);
  await prop.xlsx.writeFile(path.join(d, 'Knowledge Inventory (proposed).xlsx'));
  assert.equal((await onboarding.readInventory(d)).file, 'Knowledge Inventory.xlsx');
  assert.equal(step(await onboarding.resolvePath(d, ba()), 'brd').file, 'Knowledge/BRD v1.2.docx');
});

test('an inventory that cannot be read gives a warning in the pack', async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'Knowledge Inventory.xlsx'), 'not a workbook');
  const warnings = [];
  assert.equal(await onboarding.readInventory(d, { warnings }), null);
  assert.match(warnings[0], /Knowledge Inventory\.xlsx couldn't be read/);
  const pack = await onboarding.buildPack(d, { role: 'ba' });
  assert.ok(pack.warnings.some((w) => /Knowledge Inventory\.xlsx/.test(w)), JSON.stringify(pack.warnings));
});

test('people facts: each site supports its text when a person\'s topics come from two files', async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'Fee rules.md'), '# Fee rules\n\nOwner: Dana Smith\n');
  fs.writeFileSync(path.join(d, 'Photo upload.md'), '# Photo upload\n\nOwner: Dana Smith\n');
  const people = (await onboarding.buildPack(d, { role: 'ba' })).sections.find((s) => s.id === 'people').facts;
  const fee = people.find((f) => /Fee rules/.test(f.text)), photo = people.find((f) => /Photo upload/.test(f.text));
  assert.ok(fee && photo, JSON.stringify(people));
  assert.equal(fee.site.file, 'Fee rules.md');
  assert.equal(photo.site.file, 'Photo upload.md');
  assert.ok(people.every((f) => !(/Fee rules/.test(f.text) && /Photo upload/.test(f.text))), 'no fact joins topics from two files');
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
  assert.ok(people.length > 0 && people.every((f) => f.site && f.site.file));
  assert.ok(new Set(people.map((f) => f.text.split(':')[0])).size <= 8, 'the top 8 people');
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

// ------------------------------------------------------------------ quizzes
const DOC = '# Fees\n\n## Renewals\n\nRenewal fees are waived for applicants over 65.\nStudents pay the standard rate.\n';
const quizDoc = () => { const root = tmp(); const file = path.join(root, 'Knowledge', 'Fee Rules.md'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, DOC); return { root, file }; };
const QUOTE = 'Renewal fees are waived for applicants over 65.';
const ask = (over = {}) => ({ q: 'Who has renewal fees waived?', choices: ['Applicants over 65', 'Students', 'Everyone', 'Nobody'], answer: 0, quote: QUOTE, ...over });

test('keepsSupported', async () => {
  const { root, file } = quizDoc();
  const r = await onboarding.checkQuiz(file, [ask()], { root });
  assert.deepEqual(r.dropped, []);
  assert.equal(r.kept.length, 1);
  assert.deepEqual(r.kept[0].site, { file: 'Knowledge/Fee Rules.md', heading: 'Renewals', line: 5 });
});

test('paraphraseDropped', async () => {
  const { root, file } = quizDoc();
  const r = await onboarding.checkQuiz(file, [ask({ quote: "People older than 65 don't pay" })], { root });
  assert.deepEqual(r, { kept: [], dropped: [{ n: 1, reason: 'QUOTE_NOT_FOUND' }] });
});

test('answerNotSupported', async () => {
  const { root, file } = quizDoc();
  const r = await onboarding.checkQuiz(file, [ask({ answer: 1 }), ask({ q: 'Another?', choices: ['Applicants over 70', 'Students', 'Everyone', 'Nobody'] })], { root });
  assert.deepEqual(r.dropped, [{ n: 1, reason: 'ANSWER_NOT_SUPPORTED' }, { n: 2, reason: 'ANSWER_NOT_SUPPORTED' }], 'a number that is not in the quote fails too');
});

test('badShape and duplicates', async () => {
  const { root, file } = quizDoc();
  const r = await onboarding.checkQuiz(file, [
    ask({ choices: ['Applicants over 65', 'Students', 'Everyone'] }), ask({ answer: 4 }), ask({ choices: ['Applicants over 65', 'applicants over 65!', 'Everyone', 'Nobody'] }),
    ask(), ask({ q: ' who has renewal fees waived ' }),
  ], { root });
  assert.deepEqual(r.dropped.map((d) => d.reason), ['BAD_SHAPE', 'BAD_SHAPE', 'BAD_SHAPE', 'DUPLICATE']);
  assert.equal(r.kept.length, 1);
});

test('contact details are not saved with a question', async () => {
  const { root, file } = quizDoc();
  const r = await onboarding.checkQuiz(file, [ask({ q: 'Who has renewal fees waived? Ask dana@contoso.com or 613-555-0100' })], { root });
  assert.equal(r.kept.length, 1);
  assert.doesNotMatch(JSON.stringify(r.kept), /@|555/);
});

test('needsThree', async () => {
  const { root, file } = quizDoc();
  const { kept } = await onboarding.checkQuiz(file, [ask(), ask({ q: 'Q2?' })], { root });
  assert.equal(kept.length, 2);
  assert.throws(() => onboarding.saveQuiz(root, file, kept), (e) => e.friendly && /Only 2 questions could be checked against the document; a quiz needs at least 3\./.test(e.message));
  assert.ok(!fs.existsSync(path.join(root, 'Onboarding')), 'nothing is written');
});

test('savesUnderOnboarding', async () => {
  const { root, file } = quizDoc();
  const { kept } = await onboarding.checkQuiz(file, [ask(), ask({ q: 'Q2?' }), ask({ q: 'Q3?' })], { root });
  const r = onboarding.saveQuiz(root, file, kept);
  assert.deepEqual(r, { saved: 'Onboarding/Quizzes/Fee Rules.json' });
  const saved = JSON.parse(fs.readFileSync(path.join(root, r.saved), 'utf8'));
  assert.equal(saved.questions.length, 3);
  assert.equal(saved.source, 'Knowledge/Fee Rules.md');
  // A second save replaces the first, in place.
  assert.deepEqual(onboarding.saveQuiz(root, file, [...kept, ask({ q: 'Q4?' })]), r);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, r.saved), 'utf8')).questions.length, 4);
  assert.deepEqual(fs.readdirSync(path.join(root, 'Onboarding', 'Quizzes')), ['Fee Rules.json']);
});

test('findQuiz tells apart two documents with the same stem', async () => {
  const { root, file } = quizDoc();
  const other = path.join(root, 'Knowledge', 'Fee Rules.txt');
  fs.writeFileSync(other, DOC);
  assert.equal(onboarding.findQuiz(root, file), null);
  const qs = (n) => Array.from({ length: 3 }, (_, i) => ask({ q: `Q${n}.${i}?` }));
  const a = onboarding.saveQuiz(root, file, (await onboarding.checkQuiz(file, qs('a'), { root })).kept);
  const b = onboarding.saveQuiz(root, other, (await onboarding.checkQuiz(other, qs('b'), { root })).kept);
  assert.equal(a.saved, 'Onboarding/Quizzes/Fee Rules.json');
  assert.equal(b.saved, 'Onboarding/Quizzes/Fee Rules (txt).json');
  assert.equal(onboarding.findQuiz(root, file).questions[0].q, 'Qa.0?');
  assert.equal(onboarding.findQuiz(root, other).questions[0].q, 'Qb.0?');
  assert.equal(onboarding.findQuiz(root, other).path, b.saved);
  assert.equal(onboarding.saveQuiz(root, other, qs('c')).saved, b.saved, 'saving again keeps each in its own file');
  assert.equal(onboarding.findQuiz(root, file).questions[0].q, 'Qa.0?');
});

test('polarity, negation and plurals', async () => {
  const { root, file } = quizDoc();
  const dir = path.join(root, 'Knowledge');
  const doc2 = path.join(dir, 'Other.md');
  fs.writeFileSync(doc2, 'We ship releases and notes every month.\nOur policies are reviewed yearly.\nFees are not waived for students.\n');
  const reasons = async (f, qs) => (await onboarding.checkQuiz(f, qs, { root })).dropped.map((d) => d.reason);
  assert.deepEqual(await reasons(file, [ask({ choices: ['Applicants under 65', 'Students', 'Everyone', 'Nobody'] })]), ['ANSWER_NOT_SUPPORTED']);
  assert.deepEqual(await reasons(doc2, [{ q: 'Who pays?', choices: ['Students are waived', 'Staff', 'Everyone', 'Nobody'], answer: 0, quote: 'Fees are not waived for students.' }]), ['ANSWER_NOT_SUPPORTED']);
  assert.deepEqual(await reasons(doc2, [{ q: 'Who is waived?', choices: ['Students', 'Staff', 'Everyone', 'Nobody'], answer: 1, quote: 'Fees are not waived for students.' }]), ['ANSWER_NOT_SUPPORTED']);
  assert.deepEqual(await reasons(doc2, [{ q: 'Who is not waived?', choices: ['Students are not waived', 'Staff', 'Everyone', 'Nobody'], answer: 0, quote: 'Fees are not waived for students.' }]), []);
  assert.deepEqual(await reasons(doc2, [
    { q: 'What do we ship?', choices: ['Release notes', 'Staff', 'Everyone', 'Nobody'], answer: 0, quote: 'We ship releases and notes every month.' },
    { q: 'What is reviewed?', choices: ['Each policy', 'Staff', 'Everyone', 'Nobody'], answer: 0, quote: 'Our policies are reviewed yearly.' },
  ]), []);
  await assert.rejects(onboarding.checkQuiz(file, [ask()]), /root/);
});
