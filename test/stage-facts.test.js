// Facts counted in code from lifecycle stage outputs (plan 20), and the conditions and gates that read them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { countFacts, findIds, idPatternError, stageFacts, DEFAULT_ID_PATTERN } = require('../lib/server/stage-facts');
const { conditionRulesOut, conditionStages, describeWhen, evaluateWhen, gateBlockers, validateBlockOn, validateWhen } = require('../lib/server/conditions');
const { passGate, recordGate, clearGateOverride } = require('../lib/server/gate-override');

const FIXTURES = path.join(__dirname, 'fixtures', 'stage-facts');
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');
const REQUIREMENTS = { name: 'Lifecycle/Run/requirements.md', text: read('requirements.md') };
const DESIGN = { name: 'Lifecycle/Run/functional-design.md', text: read('functional-design.md') };

test('a functional design that misses REQ-07 reports it with the file and line where the inputs have it', () => {
  const { values, refs } = countFacts({ inputs: [REQUIREMENTS], output: DESIGN });
  assert.equal(values.uncoveredIds, 1);
  assert.deepEqual(refs.uncoveredIds, [{ id: 'REQ-07', at: ['Lifecycle/Run/requirements.md:11'] }]);
});

test('an output ID is new only when neither its line nor its heading section names an input ID', () => {
  const { values, refs } = countFacts({ inputs: [REQUIREMENTS], output: DESIGN });
  // FD-01..06 share a table row with a REQ; FD-10 is a heading whose section cites REQ-03; FD-09 cites nothing.
  // Line numbers are the file's own, although the approval stamp at the top isn't counted.
  assert.deepEqual(refs.newIds, [{ id: 'FD-09', at: ['Lifecycle/Run/functional-design.md:15'] }]);
  assert.equal(values.newIds, 1);
});

test('open questions are the lines under an Open questions / Assumptions / TBD heading, and lines with TBD or TODO', () => {
  const { values, refs } = countFacts({ inputs: [REQUIREMENTS], output: DESIGN });
  // The table header and rule, "None." and the TODO inside a code block don't count.
  assert.deepEqual(refs.openQuestions, [
    { text: 'The search results page is TBD.', at: 'Lifecycle/Run/functional-design.md:21' },
    { text: '1 | Who owns the email wording?', at: 'Lifecycle/Run/functional-design.md:31' },
    { text: '2 | Is BR-4 still in scope?', at: 'Lifecycle/Run/functional-design.md:32' },
  ]);
  assert.equal(values.openQuestions, 3);
  const list = countFacts({ output: { name: 'a.md', text: '# A\n\n## Assumptions\n\n- Users have an account.\n- Payments use the existing gateway.\n\n## Next\n\nDone.\n\n### TBD\n\nOwner of reports\n' } });
  assert.deepEqual(list.refs.openQuestions.map((q) => q.at), ['a.md:5', 'a.md:6', 'a.md:14']);
  // A deeper heading inside the section keeps it open; a heading of the same level ends it.
  const nested = countFacts({ output: { name: 'b.md', text: '## Open questions\n\n### Scope\n\n- Is export in scope?\n\n## Design\n\nText\n' } });
  assert.equal(nested.values.openQuestions, 1);
});

test('word and heading counts ignore the approval stamp and code blocks', () => {
  const { values } = countFacts({ output: { name: 'c.md', text: '> Approved by Ann on 2026-01-01T00:00:00.000Z\n> Decision: Go. Because: ready.\n\n# Title\n\nOne two three.\n\n```\nnot counted here\n```\n\n## Next\n' } });
  assert.equal(values.sections, 2);
  assert.equal(values.wordCount, 5); // Title, One, two, three, Next
  const labelled = countFacts({ output: { name: 'd.md', text: '> Based on unapproved inputs\n\n# Only\n' } });
  assert.deepEqual([labelled.values.sections, labelled.values.wordCount], [1, 1]);
});

test("a workflow's own ID pattern is used, and IDs are compared without case", () => {
  const inputs = [{ name: 'in.md', text: 'CR-1 and CR-2\nREQ-1\n' }];
  const facts = countFacts({ inputs, output: { name: 'out.md', text: 'cr-1 is done.\n' }, idPattern: '\\b[Cc][Rr]-\\d+\\b' });
  assert.deepEqual(facts.refs.uncoveredIds, [{ id: 'CR-2', at: ['in.md:1'] }]);
  assert.equal(facts.values.newIds, 0);
  assert.deepEqual(findIds(inputs, DEFAULT_ID_PATTERN), [{ id: 'REQ-1', at: ['in.md:2'] }]);
  // Word documents have no line numbers, so their refs name the file only.
  assert.deepEqual(findIds([{ name: 'brief.docx', text: 'BR-1', lines: false }]), [{ id: 'BR-1', at: ['brief.docx'] }]);
});

test('long runs of spaces in headings, tables, questions and stamps are counted quickly', () => {
  const S = ' '.repeat(20000);
  const outputs = [
    `# a${S}b\n`, `#${S}x${S}#${S}y\n`, `## Open questions\n|${S}x\n| a${S}b |\n--${S}x\n-${S}x\n`,
    `> Approved by ${'on '.repeat(7000)}\n## open${S}x\n`,
  ];
  for (const text of outputs) {
    const started = process.hrtime.bigint();
    countFacts({ inputs: [{ name: 'in.md', text }], output: { name: 'a.md', text } });
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 200, `took ${ms.toFixed(0)} ms`);
  }
  // Headings still read as before: closing #s go, a # inside the text stays.
  const { values } = countFacts({ output: { name: 'h.md', text: '## Title ##\n### C#\n#NotAHeading\n####### Too deep\n' } });
  assert.equal(values.sections, 2);
});

test('a custom ID pattern must compile, be short, and not match empty text', () => {
  assert.equal(idPatternError('\\bCR-\\d+\\b'), '');
  assert.match(idPatternError('(CR-'), /not a valid regular expression/);
  assert.match(idPatternError('x'.repeat(201)), /200 characters/);
  assert.match(idPatternError('a*'), /empty text/);
  assert.match(idPatternError('\\b'), /empty text/);
  assert.match(idPatternError('  '), /Enter an ID pattern/);
});

test('stageFacts reads the files, gives refs relative to the project folder, and adds a pinned traceability workbook', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-stage-facts-'));
  try {
    const dir = path.join(temp, 'Lifecycle', 'Run');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'requirements.md'), REQUIREMENTS.text);
    fs.writeFileSync(path.join(dir, 'functional-design.md'), DESIGN.text);
    const wb = new ExcelJS.Workbook();
    const add = (name, rows) => { const ws = wb.addWorksheet(name); rows.forEach((r) => ws.addRow(r)); };
    add('Business Requirements', [['Req ID', 'Requirement', 'Status'], ['BR-1', 'Renew online', 'Approved'], ['BR-2', 'Pay by card', 'Approved']]);
    add('Functional Design', [['FD ID', 'Title', 'Traces To', 'Status'], ['FD-1', 'Renew screen', 'BR-1', 'Approved'], ['FD-2', 'Orphan screen', '', 'Approved']]);
    const book = path.join(temp, 'trace.xlsx');
    await wb.xlsx.writeFile(book);
    const facts = await stageFacts({ workspace: temp, inputPaths: [path.join(dir, 'requirements.md')], outputPath: path.join(dir, 'functional-design.md'), workbookPaths: [book] });
    assert.equal(typeof facts.computedAt, 'number');
    assert.deepEqual(facts.refs.uncoveredIds[0], { id: 'REQ-07', at: ['Lifecycle/Run/requirements.md:11'] });
    assert.equal(facts.values.traceGaps, 1); // BR-2 has no design
    assert.equal(facts.values.traceOrphans, 1); // FD-2 traces to nothing
    assert.equal(facts.refs.trace.workbook, 'trace.xlsx');
    assert.deepEqual(facts.refs.trace.gaps.map((g) => [g.id, g.at]), [['BR-2', 'Business Requirements!A3']]);
    assert.deepEqual(facts.refs.trace.orphans.map((g) => [g.id, g.at]), [['FD-2', 'Functional Design!A3']]);
    // Without a workbook there are no trace facts, and a missing output throws (the caller logs it and stores none).
    const plain = await stageFacts({ workspace: temp, inputPaths: [], outputPath: path.join(dir, 'functional-design.md') });
    assert.equal(plain.values.traceGaps, undefined);
    await assert.rejects(stageFacts({ workspace: temp, outputPath: path.join(dir, 'missing.md') }));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

// ---- conditions

const STAGES = [
  { id: 'triage', name: 'Triage', choices: ['Minor', 'Major', 'Unsure'] },
  { id: 'design', name: 'Design' },
];

test('validateWhen keeps the decision-only shape exactly as before and checks the new forms', () => {
  assert.deepEqual(validateWhen({ stage: 'triage', is: ['Major'] }, STAGES, 'Fix'), { when: { stage: 'triage', is: ['Major'] } });
  assert.deepEqual(validateWhen({ stage: 'triage', otherwise: true, is: ['Minor'] }, STAGES, 'Fix'), { when: { stage: 'triage', otherwise: true } });
  assert.deepEqual(validateWhen({ fact: 'uncoveredIds', of: 'design', op: '>', value: 0, extra: 1 }, STAGES, 'Fix'), { when: { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 } });
  assert.deepEqual(validateWhen({ any: [{ stage: 'triage', is: ['Major'] }, { fact: 'openQuestions', of: 'design', op: '>', value: 2 }] }, STAGES, 'Fix').when.any.length, 2);
  // A group of one is stored as that condition.
  assert.deepEqual(validateWhen({ all: [{ stage: 'triage', is: ['Minor'] }] }, STAGES, 'Fix'), { when: { stage: 'triage', is: ['Minor'] } });
  const error = (when) => validateWhen(when, STAGES, 'Fix').error;
  assert.match(error({ stage: 'nope', is: ['Major'] }), /decision of a stage listed above/);
  assert.match(error({ stage: 'design', is: ['Major'] }), /no decision choices/);
  assert.match(error({ fact: 'pages', of: 'design', op: '>', value: 0 }), /Choose a fact/);
  assert.match(error({ fact: 'newIds', of: 'design', op: '>=', value: 0 }), /more than/);
  assert.match(error({ fact: 'newIds', of: 'design', op: '>', value: -1 }), /whole number/);
  assert.match(error({ fact: 'newIds', of: 'design', op: '>', value: 1.5 }), /whole number/);
  assert.match(error({ fact: 'newIds', of: 'later', op: '>', value: 0 }), /counts from a stage listed above/);
  assert.match(error({ fact: 'newIds', op: '>', value: 0 }), /counts from a stage listed above/);
  assert.match(error({ all: [] }), /between 1 and 8/);
  assert.match(error({ all: [{ any: [{ stage: 'triage', is: ['Major'] }] }] }), /grouped inside each other/);
});

test('conditionStages names every stage a condition reads', () => {
  assert.deepEqual(conditionStages({ stage: 'triage', is: ['Major'] }), ['triage']);
  assert.deepEqual(conditionStages({ all: [{ stage: 'triage', otherwise: true }, { fact: 'newIds', of: 'design', op: '>', value: 0 }, { fact: 'newIds', of: 'design', op: '<', value: 9 }] }), ['triage', 'design']);
  assert.deepEqual(conditionStages(undefined), []);
});

test('conditions are settled only by approved (or skipped) stages, combine with all/any, and an unknown count never skips', () => {
  const defs = [
    ...STAGES,
    { id: 'major', when: { stage: 'triage', is: ['Major'] } },
    { id: 'else', when: { stage: 'triage', otherwise: true } },
    { id: 'fix', when: { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 } },
    { id: 'both', when: { all: [{ stage: 'triage', is: ['Major'] }, { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 }] } },
    { id: 'either', when: { any: [{ stage: 'triage', is: ['Major'] }, { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 }] } },
  ];
  const run = (triage, design) => ({ stages: [{ id: 'triage', ...triage }, { id: 'design', ...design }] });
  const at = (r, id) => evaluateWhen(r, defs, defs.find((d) => d.id === id));
  const covered = { status: 'approved', facts: { values: { uncoveredIds: 0 } } }, missing = { status: 'approved', facts: { values: { uncoveredIds: 2 } } };

  const pending = run({ status: 'review', decision: 'Minor' }, { status: 'review', facts: { values: { uncoveredIds: 0 } } });
  assert.deepEqual(['major', 'else', 'fix', 'both', 'either'].map((id) => at(pending, id)), [null, null, null, null, null]);

  const minorCovered = run({ status: 'approved', decision: 'Minor' }, covered);
  assert.deepEqual(['major', 'else', 'fix', 'both', 'either'].map((id) => at(minorCovered, id)), [false, true, false, false, false]);
  // "Otherwise" runs on any choice other stages don't name ("Unsure" here), and not on one they do.
  assert.equal(at(run({ status: 'approved', decision: 'Unsure' }, covered), 'else'), true);
  assert.equal(at(run({ status: 'approved', decision: 'Major' }, covered), 'else'), false);

  const majorMissing = run({ status: 'approved', decision: 'Major' }, missing);
  assert.deepEqual(['major', 'fix', 'both', 'either'].map((id) => at(majorMissing, id)), [true, true, true, true]);
  // All is false as soon as one part is; any is true as soon as one part is, while the other is still open.
  const half = run({ status: 'approved', decision: 'Minor' }, { status: 'review' });
  assert.deepEqual([at(half, 'both'), at(half, 'either')], [false, null]);
  assert.equal(at(run({ status: 'approved', decision: 'Major' }, { status: 'review' }), 'either'), true);
  // A skipped stage settles its conditions as false; an approved stage whose facts couldn't be counted settles nothing.
  assert.equal(at(run({ status: 'skipped' }, covered), 'major'), false);
  assert.equal(at(run({ status: 'approved', decision: 'Minor' }, { status: 'approved' }), 'fix'), null);
  assert.equal(conditionRulesOut(minorCovered, defs.find((d) => d.id === 'fix'), defs), true);
  assert.equal(conditionRulesOut(minorCovered, defs.find((d) => d.id === 'else'), defs), false);
});

test('describeWhen says a condition in plain words', () => {
  const defs = [{ id: 'triage', name: 'Triage' }, { id: 'design', name: 'Design' }];
  assert.equal(describeWhen({ stage: 'triage', is: ['Major', 'Unsure'] }, defs), 'Triage decides Major or Unsure');
  assert.equal(describeWhen({ any: [{ stage: 'triage', otherwise: true }, { fact: 'openQuestions', of: 'design', op: '>', value: 2 }] }, defs),
    'Triage decides anything else, or Design has more than 2 open questions, assumptions or TBDs in the output');
});

// ---- gates

test('a gate check blocks approval of the stages it names while its fact holds; counts not made never block', () => {
  assert.deepEqual(validateBlockOn(undefined, STAGES), { blockOn: [] });
  assert.deepEqual(validateBlockOn([{ fact: 'uncoveredIds', op: '>', value: 0 }, { fact: 'openQuestions', of: 'design', op: '>', value: 3 }], STAGES).blockOn,
    [{ fact: 'uncoveredIds', op: '>', value: 0 }, { fact: 'openQuestions', of: 'design', op: '>', value: 3 }]);
  assert.match(validateBlockOn([{ fact: 'uncoveredIds', of: 'nope', op: '>', value: 0 }], STAGES).error, /name a stage in this workflow/);
  assert.match(validateBlockOn([{ stage: 'triage', is: ['Major'] }], STAGES).error, /needs a fact/);
  assert.match(validateBlockOn(new Array(11).fill({ fact: 'newIds', op: '>', value: 0 }), STAGES).error, /up to 10/);

  const pipeline = { gateCheck: { blockOn: [{ fact: 'uncoveredIds', op: '>', value: 0 }, { fact: 'openQuestions', of: 'design', op: '>', value: 3 }] } };
  const stage = (id, values) => ({ id, facts: values && { values } });
  assert.deepEqual(gateBlockers(pipeline, stage('triage', { uncoveredIds: 0, openQuestions: 9 })), []);
  const blocked = gateBlockers(pipeline, stage('design', { uncoveredIds: 3, openQuestions: 4 }));
  assert.deepEqual(blocked.map((b) => [b.fact, b.actual]), [['uncoveredIds', 3], ['openQuestions', 4]]);
  assert.equal(blocked[0].text, 'more than 0 IDs from the inputs that the output never mentions (now 3)');
  assert.deepEqual(gateBlockers(pipeline, stage('design')), []);
  assert.deepEqual(gateBlockers({ gateCheck: { assistantId: 'x', prompt: 'y' } }, stage('design', { uncoveredIds: 3 })), []);
});

test('passGate needs a reason while something blocks, and the override is recorded and cleared', () => {
  assert.deepEqual(passGate([], { reason: '', by: 'Ann' }), { ok: true });
  const refused = passGate([{ text: 'more than 0 new IDs (now 2)' }], { reason: '   ', by: 'Ann' });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.gateBlocked, true);
  assert.match(refused.error, /Give a reason/);
  assert.equal(passGate([{ text: 'x' }], { reason: 'y'.repeat(301), by: 'Ann' }).status, 400);
  const passed = passGate([{ text: 'more than 0 new IDs (now 2)' }], { reason: ' The  new IDs are agreed extras. ', by: 'Ann' });
  assert.equal(passed.ok, true);
  assert.deepEqual({ ...passed.override, at: 0 }, { by: 'Ann', at: 0, reason: 'The new IDs are agreed extras.', blocked: ['more than 0 new IDs (now 2)'] });
  const stage = {};
  recordGate(stage, passed);
  assert.equal(stage.gateOverride.by, 'Ann');
  recordGate(stage, { ok: true });
  assert.equal(stage.gateOverride, undefined);
  recordGate(stage, passed);
  clearGateOverride(stage);
  assert.equal(stage.gateOverride, undefined);
});
