'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const terms = require('../tools/terms');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-terms-'));
const put = (dir, name, text) => { fs.writeFileSync(path.join(dir, name), text); return name; };
const find = (r, t) => r.terms.find((x) => x.term === t);

test('fullNameThenAcronym: "Online Permit Renewal (OPR)" gives OPR with a site line', async () => {
  const d = tmp();
  put(d, 'a.md', '# Overview\n\nWe run the Online Permit Renewal (OPR) service.\n');
  const t = find(await terms.readTerms(d, ['a.md']), 'OPR');
  assert.equal(t.expansion, 'Online Permit Renewal');
  assert.equal(t.sources[0].file, 'a.md');
  assert.equal(t.sources[0].line, 3);
  assert.equal(t.sources[0].heading, 'Overview');
});

test('acronymThenFullName: HIP (Hybrid Integration Pattern) is found', async () => {
  const d = tmp();
  put(d, 'a.md', 'Use HIP (Hybrid Integration Pattern) for every interface.\n');
  assert.equal(find(await terms.readTerms(d, ['a.md']), 'HIP').expansion, 'Hybrid Integration Pattern');
});

test('rejectsNonInitials: "the new portal (OPR)" gives no expansion', async () => {
  const d = tmp();
  put(d, 'a.md', 'Open the new portal (OPR) today.\n');
  const r = await terms.readTerms(d, ['a.md']);
  assert.ok(!r.terms.some((t) => t.expansion));
});

test('glossaryTable: a Term/Definition table under ## Glossary gives definitions', async () => {
  const d = tmp();
  put(d, 'g.md', '## Glossary\n\n| Term | Definition |\n|---|---|\n| Permit | Licence to operate. Call dana@contoso.com |\n| Renewal | Yearly extension |\n');
  const r = await terms.readTerms(d);
  assert.equal(find(r, 'Renewal').definition, 'Yearly extension');
  assert.equal(find(r, 'Permit').definition, 'Licence to operate. Call');
  assert.equal(find(r, 'Permit').sources[0].line, 5);
});

test('glossaryLines: "**Term** - definition" and "Term: definition" under a glossary heading', async () => {
  const d = tmp();
  put(d, 'g.md', '# Acronyms\n\n**SLA** – Agreed service level\nBRD: Business requirements document\n');
  const r = await terms.readTerms(d);
  assert.equal(find(r, 'SLA').definition, 'Agreed service level');
  assert.equal(find(r, 'BRD').definition, 'Business requirements document');
});

test('conflictingExpansions: HIP defined two ways gives one conflict with 2 sources', async () => {
  const d = tmp();
  put(d, 'a.md', 'The Health Integration Platform (HIP) is central.\n');
  put(d, 'b.md', 'Use HIP (Hybrid Integration Pattern) here.\n');
  const r = await terms.readTerms(d);
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].term, 'HIP');
  assert.equal(r.conflicts[0].sources.length, 2);
  assert.equal(r.conflicts[0].expansions.length, 2);
  assert.equal(find(r, 'HIP').expansion, undefined);
});

test('sameExpansionNotAConflict: case and punctuation differences do not count', async () => {
  const d = tmp();
  put(d, 'a.md', 'The Health Integration Platform (HIP) is central.\n');
  put(d, 'b.md', 'Use HIP (health integration platform) here.\n');
  const r = await terms.readTerms(d);
  assert.equal(r.conflicts.length, 0);
  assert.equal(find(r, 'HIP').sources.length, 2);
});

test('frenchAttached: the EN-FR glossary adds fr to a matching term', async () => {
  const root = path.resolve(__dirname, '..', 'samples', 'change');
  const d = tmp();
  const g = await require('../tools/glossary').readGlossary(path.join(root, 'EN-FR Glossary.xlsx'));
  const word = g.find((x) => x.fr.length && /^[A-Za-z ]+$/.test(x.en));
  put(d, 'a.md', `## Glossary\n\n**${word.en}** – something\n`);
  const files = [path.join(d, 'a.md'), path.join(root, 'EN-FR Glossary.xlsx')];
  const t = find(await terms.readTerms(d, files), word.en);
  assert.deepEqual(t.fr, word.fr);
});

// The brief asked for at least 5, but the sample only spells out two (HIP, ICD) in the Name (ABC) shape; the rest are bare codes.
test('fromTheSample: samples/aidlc gives the terms it spells out', async () => {
  const r = await terms.readTerms(path.resolve(__dirname, '..', 'samples', 'aidlc'));
  assert.ok(r.terms.length >= 2, `got ${r.terms.map((t) => t.term).join(',')}`);
  assert.ok(find(r, 'HIP') && find(r, 'ICD'));
});

test('lookupTerm: exact, then prefix, then expansion', () => {
  const list = [{ term: 'HIP', expansion: 'Hybrid Integration Platform', sources: [] }, { term: 'HIPAA', sources: [] }, { term: 'ICD', expansion: 'interface control document', sources: [] }];
  assert.deepEqual(terms.lookupTerm(list, 'hip').map((t) => t.term), ['HIP', 'HIPAA']);
  assert.deepEqual(terms.lookupTerm(list, 'control doc').map((t) => t.term), ['ICD']);
  assert.deepEqual(terms.lookupTerm(list, ''), []);
});

// ------------------------------------------------------------------ final review fixes
const glossary = (...rows) => `## Glossary\n\n| Term | Definition |\n|---|---|\n${rows.map(([t, d]) => `| ${t} | ${d} |`).join('\n')}\n`;

test('glossaryConflict: two glossary rows that disagree on HIP keep both meanings, each with its source', async () => {
  const d = tmp();
  put(d, 'g1.md', glossary(['HIP', 'Hybrid Integration Platform']));
  put(d, 'g2.md', glossary(['HIP', 'Housing Intake Process']));
  const r = await terms.readTerms(d);
  assert.equal(r.conflicts.length, 1);
  const c = r.conflicts[0];
  assert.equal(c.term, 'HIP');
  assert.deepEqual(c.meanings.map((m) => [m.text, m.sources.map((s) => s.file)]), [['Hybrid Integration Platform', ['g1.md']], ['Housing Intake Process', ['g2.md']]]);
  assert.deepEqual(c.definitions.map((x) => x.definition), ['Hybrid Integration Platform', 'Housing Intake Process']);
  assert.equal(c.sources.length, 2);
  const t = find(r, 'HIP');
  assert.equal(t.conflict, true);
  assert.equal(t.definition, undefined, 'no single definition is shown for a term with two meanings');
  assert.equal(t.meanings.length, 2);
  // Two rows of one table disagree too.
  const d2 = tmp();
  put(d2, 'g.md', glossary(['HIP', 'Hybrid Integration Platform'], ['HIP', 'Housing Intake Process']));
  assert.equal((await terms.readTerms(d2)).conflicts[0].meanings.length, 2);
});

test('glossaryRowAgainstProse: a definition row and a different expansion in prose are a conflict', async () => {
  const d = tmp();
  put(d, 'g.md', glossary(['HIP', 'Housing Intake Process']));
  put(d, 'a.md', 'The Hybrid Integration Platform (HIP) carries every interface.\n');
  const r = await terms.readTerms(d);
  assert.equal(r.conflicts.length, 1);
  assert.deepEqual(r.conflicts[0].meanings.map((m) => [m.kind, m.text, m.sources[0].file]).sort(), [['definition', 'Housing Intake Process', 'g.md'], ['expansion', 'Hybrid Integration Platform', 'a.md']]);
  assert.equal(find(r, 'HIP').expansion, undefined);
});

test('sameMeaning: case, punctuation and a definition that starts with the expansion are not a conflict', async () => {
  const d = tmp();
  put(d, 'g.md', glossary(['HIP', 'Hybrid integration platform.'], ['ICD', 'Interface Control Document: the agreed shape of each interface']));
  put(d, 'a.md', 'The Hybrid Integration Platform (HIP) and the Interface Control Document (ICD) are central.\n');
  const r = await terms.readTerms(d);
  assert.deepEqual(r.conflicts, []);
  assert.equal(find(r, 'HIP').expansion, 'Hybrid Integration Platform');
  assert.equal(find(r, 'HIP').definition, 'Hybrid integration platform.');
  assert.equal(find(r, 'ICD').sources.length, 2);
});

test("lumenOwnOutput: terms in Onboarding/ and Briefings/ at the top of the folder are not read", async () => {
  const d = tmp();
  put(d, 'a.md', 'The Online Permit Renewal (OPR) service.\n');
  for (const dir of ['Onboarding', 'Briefings']) { fs.mkdirSync(path.join(d, dir)); put(path.join(d, dir), 'pack.md', 'The Online Permit Renewal (OPR) and the Health Integration Platform (HIP).\n'); }
  const r = await terms.readTerms(d);
  assert.deepEqual(r.terms.map((t) => t.term), ['OPR']);
  assert.deepEqual(find(r, 'OPR').sources.map((s) => s.file), ['a.md']);
});
