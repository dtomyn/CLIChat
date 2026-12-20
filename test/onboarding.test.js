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

// ------------------------------------------------------------------ Task 5: tools, skill and agent
const { spawn } = require('node:child_process');
function rpc(root, calls, env = {}) {
  const msgs = [{ jsonrpc: '2.0', id: 0, method: 'tools/list' }, ...calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: c[0], arguments: c[1] } }))];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'office-mcp.js')], { env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_READONLY: '0', OFFICE_MCP_FOLDERS: '[]', LUMEN_DATA: process.env.LUMEN_DATA, LUMEN_SNAPSHOT_DIR: '', ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (out.trim().split('\n').length >= msgs.length) child.stdin.end(); });
    child.on('error', reject);
    child.on('close', () => { try { resolve(out.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id).map((m) => m.result)); } catch (e) { reject(new Error(`${e.message}: ${out}`)); } });
    child.stdin.write(msgs.map((m) => JSON.stringify(m)).join('\n') + '\n');
  });
}
const body = (r) => JSON.parse(r.content[0].text);
const TOOL_NAMES = ['who_to_ask', 'program_terms', 'onboarding_path', 'build_onboarding_pack', 'save_quiz'];

test('tools over stdio', { timeout: 120000 }, async () => {
  const root = tmp();
  fs.cpSync(AIDLC, root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Knowledge', 'Fee Rules.md'), '# Fee rules\n\nOwner: Dana Smith <dana@contoso.com>, 613-555-0100\n\nFees are waived for seniors.\n');
  fs.writeFileSync(path.join(root, 'Knowledge', 'Licensing Notes.md'), '# Licensing notes\n\nOwner: Business Owner, Health Licensing\n');
  const [list, terms, who, pathR, pack, roles] = await rpc(root, [['program_terms', {}], ['who_to_ask', { query: 'fee rules' }], ['onboarding_path', { role: 'tester' }], ['build_onboarding_pack', { role: 'ba' }], ['who_to_ask', { query: 'licensing notes' }]]);
  const names = list.tools.map((t) => t.name);
  for (const n of TOOL_NAMES) assert.ok(names.includes(n), n);
  assert.ok(!terms.isError, terms.content[0].text);
  assert.ok(Array.isArray(body(terms).terms));
  assert.ok(!who.isError, who.content[0].text);
  assert.ok(body(who).results.length > 0 && body(who).results[0].name === 'Dana Smith', who.content[0].text);
  assert.doesNotMatch(who.content[0].text, /@|\d{3}[-. ]\d{3}[-. ]\d{4}|contoso\.com/);
  assert.ok(body(roles).roles.some((r) => r.role === 'Business Owner, Health Licensing' && r.why.site.file === 'Knowledge/Licensing Notes.md'), roles.content[0].text);
  assert.ok(body(pathR).steps.length >= 4);
  assert.ok(!pack.isError, pack.content[0].text);
  const out = body(pack);
  assert.match(out.saved, /^Onboarding\/.+\.md$/);
  assert.match(out.docx, /^Onboarding\/.+\.docx$/);
  assert.match(out.json, /^Onboarding\/.+ - pack\.json$/);
  for (const f of [out.saved, out.docx, out.json]) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.ok(Array.isArray(out.missing));
});

test('paths are confined to the notebook', { timeout: 60000 }, async () => {
  const root = tmp();
  fs.cpSync(AIDLC, root, { recursive: true });
  const outside = path.join(tmp(), 'plan.xml');
  fs.writeFileSync(outside, '<x/>');
  const [, pack, quiz] = await rpc(root, [['build_onboarding_pack', { role: 'ba', plan: outside }], ['save_quiz', { path: outside, questions: [] }]]);
  assert.ok(pack.isError && /outside/.test(pack.content[0].text), pack.content[0].text);
  assert.ok(quiz.isError && /outside/.test(quiz.content[0].text), quiz.content[0].text);
  assert.ok(!fs.existsSync(path.join(root, 'Onboarding')), 'nothing was written');
});

test('save_quiz keeps checked questions, with a folder in the site, and says how many', { timeout: 60000 }, async () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'Knowledge'));
  fs.writeFileSync(path.join(root, 'Knowledge', 'Fee Rules.md'), [
    '# Fee rules', '', '## Renewal', '',
    'The renewal fee is waived for permit holders aged sixty-five or older.',
    'Late renewals incur a penalty of ten percent after thirty days.',
    'Payment is accepted by credit card or by bank transfer only.', ''].join('\n'));
  const q = (text, quote, right) => ({ q: text, choices: [right, 'Cash at the counter', 'A cheque in the post', 'Nothing at all'], answer: 0, quote });
  const questions = [
    q('Who is the renewal fee waived for?', 'The renewal fee is waived for permit holders aged sixty-five or older.', 'Permit holders aged sixty-five or older'),
    q('What happens to late renewals?', 'Late renewals incur a penalty of ten percent after thirty days.', 'A penalty of ten percent after thirty days'),
    q('How is payment accepted?', 'Payment is accepted by credit card or by bank transfer only.', 'Credit card or bank transfer'),
    q('Who pays nothing?', 'This sentence was paraphrased and is not in the file at all.', 'Everyone'),
  ];
  const [, ok, few] = await rpc(root, [['save_quiz', { path: 'Knowledge/Fee Rules.md', questions }], ['save_quiz', { path: 'Knowledge/Fee Rules.md', questions: questions.slice(0, 2) }]]);
  const r = body(ok);
  assert.equal(r.kept, 3);
  assert.equal(r.dropped, 1);
  assert.deepEqual(r.droppedQuestions, [{ n: 4, reason: 'QUOTE_NOT_FOUND' }]);
  assert.equal(r.quiz, 'Onboarding/Quizzes/Fee Rules.json');
  assert.equal(r.saved, undefined, 'no file card that opens the answers');
  assert.match(r.note, /New here\?/);
  const saved = JSON.parse(fs.readFileSync(path.join(root, r.quiz), 'utf8'));
  assert.equal(saved.questions.length, 3);
  assert.ok(saved.questions.every((x) => x.site.file === 'Knowledge/Fee Rules.md'), 'the site carries the folder');
  // Fewer than three kept: nothing replaces the saved quiz, and the reply still carries the counts.
  const f = body(few);
  assert.equal(f.saved, undefined);
  assert.equal(f.kept, 2);
  assert.match(f.note, /at least 3/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, r.quiz), 'utf8')).questions.length, 3);
});

test('read-only refuses writes', { timeout: 60000 }, async () => {
  const root = tmp();
  fs.cpSync(AIDLC, root, { recursive: true });
  const [, quiz, pack, terms] = await rpc(root, [['save_quiz', { path: 'START HERE.md', questions: [] }], ['build_onboarding_pack', { role: 'ba' }], ['program_terms', {}]], { OFFICE_MCP_READONLY: '1' });
  for (const r of [quiz, pack]) assert.ok(r.isError && /turned off/.test(r.content[0].text), r.content[0].text);
  assert.ok(!terms.isError);
  assert.ok(!fs.existsSync(path.join(root, 'Onboarding')));
});

test('skill lists real tools', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'office-mcp.js'), 'utf8');
  const registered = new Set([...src.matchAll(/^\s{4}name: '([a-z_]+)'/gm)].map((m) => m[1]));
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'onboarding', 'SKILL.md'), 'utf8');
  const field = (k) => (new RegExp(`^${k}:(.*)$`, 'm').exec(skill) || [, ''])[1].split(',').map((x) => x.trim()).filter(Boolean);
  const tools = [...field('readTools'), ...field('writeTools')];
  for (const t of TOOL_NAMES) assert.ok(tools.includes(t), `${t} is in the skill`);
  for (const t of tools) assert.ok(registered.has(t), `${t} is registered`);
  const agent = JSON.parse(fs.readFileSync(path.join(ROOT, 'agents', 'program-guide.json'), 'utf8'));
  assert.deepEqual(agent.skills, ['program-knowledge', 'onboarding', 'program-map']);
  assert.equal(agent.access, 'edit');
  assert.equal(agent.category, 'Everyday');
  assert.equal(agent.starters.length, 3);
  for (const s of agent.skills) assert.ok(fs.existsSync(path.join(ROOT, 'skills', s, 'SKILL.md')), s);
});

test('labels', () => {
  const { officeLabel } = require('../lib/tool-labels');
  assert.equal(officeLabel('who_to_ask', { query: 'fees' }).label, 'Finding who knows about fees');
  assert.equal(officeLabel('program_terms', { query: 'HIP' }).label, "Looking up HIP in the program's terms");
  assert.equal(officeLabel('onboarding_path', { role: 'ba' }).label, 'Building a reading path for Business analyst');
  assert.equal(officeLabel('onboarding_path', { role: 'Tester' }).label, 'Building a reading path for Tester');
  assert.equal(officeLabel('build_onboarding_pack', { role: 'Tester' }).label, 'Writing the ten-minute version for Tester');
  assert.equal(officeLabel('save_quiz', { path: 'Knowledge/Fee Rules.md' }).label, 'Checking and saving a quiz on Fee Rules.md');
});

// ------------------------------------------------------------------ Task 7: the ten-minute version as a video
test('the Program guide can make the video of the ten-minute version', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'onboarding', 'SKILL.md'), 'utf8');
  const writeTools = (/^writeTools:(.*)$/m.exec(skill) || [, ''])[1].split(',').map((x) => x.trim());
  assert.ok(writeTools.includes('build_video_briefing'), writeTools.join(', '));
  assert.match(skill, /kind: "onboarding"|kind: onboarding|`kind: 'onboarding'`/);
  const { officeLabel } = require('../lib/tool-labels');
  assert.equal(officeLabel('build_video_briefing', { kind: 'onboarding', role: 'ba' }).label, 'Making a video of the ten-minute version for Business analyst');
  assert.equal(officeLabel('build_video_briefing', { kind: 'onboarding', pack: 'Onboarding/Tester - pack.json' }).label, 'Making a video of the ten-minute version for Tester');
  assert.equal(officeLabel('build_video_briefing', { plan: 'Plan.xml' }).label, 'Making a video briefing for Plan.xml');
});

// ------------------------------------------------------------------ final review fixes
const PROJECT_XML = (name) => `<?xml version="1.0" encoding="UTF-8"?>\n<Project xmlns="http://schemas.microsoft.com/project"><Name>${name}</Name><Tasks></Tasks></Project>\n`;

test("lumenOwnOutput: after saving a pack and a video's notes, the terms and reading paths are unchanged", async () => {
  const root = tmp();
  fs.cpSync(AIDLC, root, { recursive: true });
  const terms = require('../tools/terms');
  const change = PATHS.find((p) => p.id === 'change');
  const before = { terms: await terms.readTerms(root), paths: await Promise.all(PATHS.map((p) => onboarding.resolvePath(root, p))) };
  for (const p of [change, ba()]) {
    const pack = await onboarding.buildPack(root, { role: p.id });
    const rel = onboarding.packPath(p.name);
    fs.mkdirSync(path.join(root, 'Onboarding'), { recursive: true });
    fs.writeFileSync(path.join(root, rel.md), onboarding.renderPackMarkdown(pack));
    fs.writeFileSync(path.join(root, rel.json), JSON.stringify(pack));
  }
  fs.mkdirSync(path.join(root, 'Briefings', '2026-12-01 - Onboarding Tester'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Briefings', '2026-12-01 - Onboarding Tester', 'Training notes.md'), '# Training\n\nThe Housing Intake Process (HIP) and the training plan.\n');
  const after = { terms: await terms.readTerms(root), paths: await Promise.all(PATHS.map((p) => onboarding.resolvePath(root, p))) };
  assert.deepEqual(after.terms, before.terms);
  assert.deepEqual(after.paths, before.paths);
  assert.ok(!JSON.stringify(after.paths).includes('Onboarding/'), 'no step picks or offers a pack');
});

test('planStep: only a Microsoft Project XML is the plan, not any XML file', async () => {
  const d = tmp();
  touch(path.join(d, 'Plan.xml'), 600);
  fs.writeFileSync(path.join(d, 'Plan.xml'), PROJECT_XML('Plan'));
  fs.utimesSync(path.join(d, 'Plan.xml'), new Date(Date.now() - 600000), new Date(Date.now() - 600000));
  fs.writeFileSync(path.join(d, 'web.config.xml'), '<?xml version="1.0"?>\n<configuration><appSettings/></configuration>\n');
  const delivery = PATHS.find((p) => p.id === 'delivery');
  const s = step(await onboarding.resolvePath(d, delivery), 'plan');
  assert.equal(s.file, 'Plan.xml');
  assert.ok(!s.alternatives.includes('web.config.xml'), s.alternatives.join(', '));
  fs.rmSync(path.join(d, 'Plan.xml'));
  assert.equal(step(await onboarding.resolvePath(d, delivery), 'plan').status, 'missing');
  // A .mpp file is still a plan.
  touch(path.join(d, 'Schedule.mpp'));
  assert.equal(step(await onboarding.resolvePath(d, delivery), 'plan').file, 'Schedule.mpp');
});

test('pack terms: a term with two meanings gives one fact per meaning, each citing its own source', async () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'Glossary.md'), '## Glossary\n\n| Term | Definition |\n|---|---|\n| HIP | Housing Intake Process |\n');
  fs.writeFileSync(path.join(d, 'Design.md'), 'The Hybrid Integration Platform (HIP) carries every interface.\n');
  const facts = (await onboarding.buildPack(d, { role: 'ba' })).sections.find((s) => s.id === 'terms').facts;
  const hip = facts.filter((f) => /^HIP:/.test(f.text));
  assert.equal(hip.length, 2, JSON.stringify(facts));
  assert.ok(hip.some((f) => /Housing Intake Process/.test(f.text) && f.site.file === 'Glossary.md'));
  assert.ok(hip.some((f) => /Hybrid Integration Platform/.test(f.text) && f.site.file === 'Design.md'));
  assert.ok(hip.every((f) => /one of 2 meanings/.test(f.text)));
});
