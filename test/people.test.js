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

test('publishedLog: the Approver column of Published/publishing-log.xlsx is read', async () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'Published'));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Log');
  ws.addRow(['Source', 'Revision', 'Published at', 'Approver', 'Version', 'Destination', 'Library', 'Format']);
  ws.addRow(['Knowledge/PID.md', 'abc', '2026-10-30', 'Dana Smith <dana@contoso.com>', '1.0', 'Published/Knowledge/PID.docx', 'Knowledge', 'docx']);
  await wb.xlsx.writeFile(path.join(root, 'Published', 'publishing-log.xlsx'));
  const r = await people.readPeople(root);
  const a = r.people.find((p) => p.name === 'Dana Smith').areas.find((x) => x.how === 'published');
  assert.ok(a && a.site.file === 'Published/publishing-log.xlsx');
});

test('roleAndNameValues: a name with a role keeps the person; a bare role stays a role', async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'A.md'), 'Owner: Dana Smith, Delivery Lead\n');
  fs.writeFileSync(path.join(root, 'B.md'), 'Owner: Ben Carter - Team Lead\n');
  fs.writeFileSync(path.join(root, 'C.md'), 'Owner: Priya Shah Lead\n');
  fs.writeFileSync(path.join(root, 'D.md'), 'Owner: Delivery Lead (fictional)\n');
  const r = await people.readPeople(root);
  const by = (n) => r.people.find((p) => p.name === n);
  assert.deepEqual(by('Dana Smith').roles, ['Delivery Lead']);
  assert.deepEqual(by('Ben Carter').roles, ['Team Lead']);
  assert.deepEqual(by('Priya Shah').roles, ['Lead']);
  assert.equal(r.people.length, 3);
  assert.ok(r.roleOwners.some((x) => x.role === 'Delivery Lead'));
});

test('scrubKeepsFacts: dates, IDs, versions and file names survive; phones and obfuscated emails go', async () => {
  const s = people.scrub;
  for (const keep of ['Go-live 2026-10-30', 'Phase 10 20 30 40', 'BR-001', 'Release 1.2.3']) assert.equal(s(keep), keep);
  for (const v of ['613-555-0100', '+1 (613) 555-0100', '613.555.0100', '(613) 555-0100']) assert.equal(s(`Call ${v} now`), 'Call now', v);
  assert.equal(people.normaliseName('Dana Smith 613-555-0100 ext 12'), 'Dana Smith');
  assert.equal(people.normaliseName('Dana Smith 613-555-0100 x123'), 'Dana Smith');
  assert.equal(people.normaliseName('Dana Smith dana [at] contoso.com'), 'Dana Smith');
  assert.equal(people.normaliseName('Dana Smith dana (at) contoso (dot) com'), 'Dana Smith');
  assert.equal(people.normaliseName('Dana Smith dana at contoso dot com'), 'Dana Smith');

  const root = tmp();
  fs.writeFileSync(path.join(root, 'Status 2026-10-30.md'), '# Go-live 2026-10-30\n\nOwner: Dana Smith\n');
  const r = await people.readPeople(root);
  const a = r.people[0].areas[0];
  assert.equal(a.site.file, 'Status 2026-10-30.md');
  assert.equal(a.topic, 'Go-live 2026-10-30');
});

test('phoneFormats: every phone shape goes, with country digit and extension; facts stay', () => {
  const s = people.scrub;
  const gone = ['613 555 0100', '+44 20 7946 0958', '+16135550100', '+44 (0)20 7946 0958', '(613)555-0100', '123-456-7890', '613.555.0100', '+1 (613) 555-0100',
    '6135550100', '020 7946 0958', '1-800-555-0199', '1 613 555 0100', '555-0100', '613-555-0100, ext 12', '613-555-0100 ext. 12', '613-555-0100 x123'];
  for (const v of gone) assert.equal(s(`Call ${v} now`), 'Call now', v);
  for (const keep of ['2026-10-30', 'Phase 10 20 30 40', 'BR-001', 'Release 1.2.3', 'FD-012 and TD-0345', 'Sprint 12 of 2026']) assert.equal(s(keep), keep, keep);
  assert.equal(s('Write dana@ contoso.com today'), 'Write today');
  assert.equal(s('meet at the office'), 'meet at the office');
});

test('roleOnlyOwners: a value of role words with a domain qualifier is a role, not a person', async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'A.md'), 'Owner: Licensing Business Owner\n');
  fs.writeFileSync(path.join(root, 'B.md'), 'Owner: Program Director\n');
  fs.writeFileSync(path.join(root, 'C.md'), 'Owner: Dana Smith, Business Owner\n');
  fs.writeFileSync(path.join(root, 'E.md'), 'Owner: Business Owner, Licensing (fictional)\n');
  fs.writeFileSync(path.join(root, 'F.md'), 'Owner: Business Owner, Health Licensing\n');
  fs.writeFileSync(path.join(root, 'G.md'), 'Owner: Health Licensing Business Owner\n');
  fs.writeFileSync(path.join(root, 'H.md'), 'Owner: Delivery Lead, Dana\n');
  const r = await people.readPeople(root);
  assert.deepEqual(r.people.map((p) => p.name), ['Dana', 'Dana Smith']);
  assert.deepEqual(r.people.find((p) => p.name === 'Dana').roles, ['Delivery Lead']);
  assert.ok(r.roleOwners.some((x) => x.role === 'Health Licensing Business Owner'));
  assert.ok(r.roleOwners.some((x) => x.role === 'Business Owner, Health Licensing'));
  assert.ok(r.roleOwners.some((x) => x.role === 'Licensing Business Owner'));
  assert.ok(r.roleOwners.some((x) => x.role === 'Program Director'));
  const aidlc = await people.readPeople(path.join(__dirname, '..', 'samples', 'aidlc'));
  assert.ok(!aidlc.people.some((p) => /^(Licensing Business Owner|Program Director)$/.test(p.name)));
});

// ------------------------------------------------------------------ final review fixes
const ownerFile = (root, name, value) => fs.writeFileSync(path.join(root, name), `# ${name.replace(/\.md$/, '')}\n\nOwner: ${value}\n`);

test('noContactDetails: phone numbers and emails after a comma never end up in a name', async () => {
  const probes = [
    ['Dana Smith, 07700 900123', 'Dana Smith', /07700|900123/],
    ['Jo Brown, 06 12 34 56 78', 'Jo Brown', /06 12|56 78/],
    ['Ann Lee, dana at contoso.com', 'Ann Lee', /contoso|dana at/i],
    ['Kim Park, tel. 613.555.0100', 'Kim Park', /tel|613/i],
  ];
  for (const [raw, name] of probes) assert.equal(people.normaliseName(raw), name, raw);
  const root = tmp();
  probes.forEach(([raw], i) => ownerFile(root, `Doc ${'ABCD'[i]}.md`, raw));
  const r = await people.readPeople(root);
  assert.deepEqual(r.people.map((p) => p.name).sort(), ['Ann Lee', 'Dana Smith', 'Jo Brown', 'Kim Park']);
  for (const [, , bad] of probes) assert.doesNotMatch(JSON.stringify(r), bad);
  const s = people.scrub;
  for (const v of ['07700 900123', '07700900123', '06 12 34 56 78', '06.12.34.56.78']) assert.equal(s(`Call ${v} now`), 'Call now', v);
  for (const keep of ['Phase 10 20 30 40', '2026-10-30', 'Release 1.2.3', 'Sprint 12 of 2026', 'meet at the office']) assert.equal(s(keep), keep, keep);
});

test('twoOwnersOnOneLine: "A, B" is two people unless one side is a single word; RAID owners too', async () => {
  const root = tmp();
  ownerFile(root, 'A.md', 'Dana Smith, Jo Brown');
  ownerFile(root, 'B.md', 'Priya Shah, Version 1.2');
  ownerFile(root, 'C.md', 'Carter, Ben');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Risks');
  ws.addRow(['ID', 'Risk', 'Owner', 'Status', 'Probability', 'Impact']);
  ws.addRow(['R1', 'Data migration slips', 'Lee Wong, Ann Lee', 'Open', 'High', 'High']);
  await wb.xlsx.writeFile(path.join(root, 'RAID Log.xlsx'));
  const r = await people.readPeople(root);
  assert.deepEqual(r.people.map((p) => p.name), ['Ann Lee', 'Ben Carter', 'Dana Smith', 'Jo Brown', 'Lee Wong', 'Priya Shah']);
  assert.ok(r.people.find((p) => p.name === 'Ann Lee').areas.some((a) => a.how === 'raid-owner'));
});

test('whoToAsk: a match on a role gives a reason with the site; every result has one', async () => {
  const root = tmp();
  ownerFile(root, 'Test strategy.md', 'Dana Smith, Test Lead');
  const r = await people.readPeople(root);
  const res = people.whoToAsk(r.people, 'who is the test lead');
  assert.equal(res[0].name, 'Dana Smith');
  for (const p of res) assert.ok(p.why.length && p.why.every((w) => w.site && w.site.file), JSON.stringify(p));
  assert.ok(res[0].why.some((w) => w.how === 'role' && w.topic === 'Test Lead' && w.site.file === 'Test strategy.md'), JSON.stringify(res[0].why));
  // A person record with roles but nowhere they were found is never returned for a role match alone.
  assert.deepEqual(people.whoToAsk([{ name: 'Ghost', roles: ['Test Lead'], areas: [] }], 'test lead'), []);
});

test('groupsAndPlaceholders: groups, C-level roles and placeholders are never people; "Name - Role" and "Name (Role)" split', async () => {
  const root = tmp();
  const values = ['Steering Committee', 'Change Advisory Board', 'PMO', 'Licensing SMEs', 'Integration Team', 'Service Desk', 'Programme Office', 'Contoso Group',
    'Vendor', 'CIO', 'Head of Licensing', 'TBD', 'TBC', 'N/A', 'Unassigned', 'None', 'Dana Smith - Lead BA', 'Lee Wong (Tester)'];
  values.forEach((v, i) => ownerFile(root, `Doc ${i}.md`, v));
  const r = await people.readPeople(root);
  assert.deepEqual(r.people.map((p) => p.name), ['Dana Smith', 'Lee Wong']);
  assert.deepEqual(r.people.find((p) => p.name === 'Dana Smith').roles, ['Lead BA']);
  assert.deepEqual(r.people.find((p) => p.name === 'Lee Wong').roles, ['Tester']);
  assert.ok(!r.roleOwners.some((x) => /^(TBD|TBC|N\/A|Unassigned|None)$/i.test(x.role)), JSON.stringify(r.roleOwners));
  assert.ok(r.roleOwners.some((x) => x.role === 'Steering Committee'));
});

test('whoToAsk: the same reason is given once', () => {
  const site = { file: 'RAID.xlsx', at: 'Risks!A3' };
  const list = [{ name: 'Ben Carter', roles: [], areas: [{ topic: 'Data migration', how: 'raid-owner', site }, { topic: 'data migration', how: 'raid-owner', site: { ...site, at: 'Risks!A4' } }] }];
  assert.equal(people.whoToAsk(list, 'migration')[0].why.length, 1);
});

test("lumenOwnOutput: Onboarding/ and Briefings/ at the top of the folder are not read as program documents", async () => {
  const root = tmp();
  ownerFile(root, 'Plan.md', 'Dana Smith');
  for (const dir of ['Onboarding', 'Briefings']) { fs.mkdirSync(path.join(root, dir)); ownerFile(path.join(root, dir), 'Pack.md', 'Jo Brown'); }
  const r = await people.readPeople(root);
  assert.deepEqual(r.people.map((p) => p.name), ['Dana Smith']);
  assert.equal(people.isLumenOutput('Onboarding/Tester - pack.md'), true);
  assert.equal(people.isLumenOutput('briefings/2026-01-01/x.md'), true);
  assert.equal(people.isLumenOutput('Knowledge/Onboarding guide.md'), false);
});
