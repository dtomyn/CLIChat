// Stage kinds (plan 24). Phase A: run settings a workflow asks for at run start, filled into stage instructions as
// {{input.<id>}} and tested by conditions. Phase B: output checks (`requires`) that block approval until fixed or
// approved anyway with a reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-stage-kinds-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const prompts = []; // the instructions each stage's turn was given
// What the stand-in engine writes for a stage, by stage id (default: a heading and a line).
const outputs = {};
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    // A stage's output file is named after its id; a later turn in the same chat replays the history first, so the
    // last "Save your final output" line is the current one.
    const output = [...opts.prompt.matchAll(/Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/g)].at(-1);
    const id = output && path.basename(JSON.parse(output[1]), '.md');
    if (id) prompts.push({ id, prompt: opts.prompt });
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), outputs[id] ?? `# ${id}\n\nWritten by the test engine.\n`);
    emit({ type: 'text', text: 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : originalGet(id));
const server = require('../server');
const store = require('../lib/store');
const { readAudit } = require('../lib/server/run-audit');
const { cleanRunInputs, describeInputs, fillInputs, inputMatches, unknownPlaceholders, validateInputDefs } = require('../lib/server/run-inputs');
const { describeWhen, evaluateWhen, validateWhen } = require('../lib/server/conditions');
const { TOOLS } = require('../tools/lumen-mcp');
const tool = (name) => TOOLS.find((t) => t.name === name);
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: JSON.parse(await res.text()) };
}
async function runState(id, predicate, what = 'the run') {
  for (let i = 0; i < 300; i++) {
    const run = store.runs.get(id);
    if (run && predicate(run)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const stage = (id, extra = {}) => ({ id, name: `Stage ${id}`, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
const SETTINGS = [
  { id: 'release', label: 'Release name', required: true },
  { id: 'region', label: 'Region', choices: ['EU', 'UK', 'US'] },
  { id: 'audience', label: 'Audience' },
];
let runs = 0;
async function newPipeline(body) {
  const r = await request('/api/pipelines', 'POST', { name: 'Settings flow', ...body });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const createRun = (pipeline, extra = {}) => request('/api/runs', 'POST', { pipelineId: pipeline.id, name: `Kinds run ${++runs}`, workspace, sources: [path.join(workspace, 'brief.md')], ...extra });

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Reviewer' });
  fs.writeFileSync(path.join(workspace, 'brief.md'), '# Brief');
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

// ------------------------------------------------------------------ Phase A: run settings

test('run settings are checked: simple names, at most 10, labels, choices', () => {
  assert.deepEqual(validateInputDefs(undefined), { inputs: [] });
  assert.deepEqual(validateInputDefs([{ id: 'release', label: ' Release\tname ', required: true }, { id: 'region', choices: ['EU', ' UK '] }]).inputs,
    [{ id: 'release', label: 'Release name', required: true }, { id: 'region', label: 'region', choices: ['EU', 'UK'] }]);
  assert.deepEqual(validateInputDefs([{ id: 'a', label: 'A', required: false, choices: [] }]).inputs, [{ id: 'a', label: 'A' }]);
  const error = (list) => validateInputDefs(list).error;
  assert.match(error([{ id: 'has space', label: 'X' }]), /simple name/);
  assert.match(error([{ id: '1st', label: 'X' }]), /simple name/);
  assert.match(error([{ id: 'a', label: 'A' }, { id: 'A', label: 'B' }]), /used twice/);
  assert.match(error(Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, label: 'S' }))), /up to 10/);
  assert.match(error([{ id: 'a', label: 'x'.repeat(81) }]), /label of 1 to 80/);
  assert.match(error([{ id: 'a', label: 'A', required: 'yes' }]), /required/);
  assert.match(error([{ id: 'a', label: 'A', choices: ['EU', 'eu'] }]), /different choices/);
  assert.match(error([{ id: 'a', label: 'A', choices: ['x'.repeat(201)] }]), /different choices/);
  assert.match(error('release'), /up to 10/);
});

test('values given at run start are cleaned and checked against the workflow', () => {
  assert.deepEqual(cleanRunInputs(SETTINGS, { release: ' 2026.1\u0007\nfinal ', region: 'eu' }), { inputs: { release: '2026.1 final', region: 'EU' } });
  assert.deepEqual(cleanRunInputs([], undefined), { inputs: {} });
  assert.deepEqual(cleanRunInputs(SETTINGS, { release: 7, audience: '' }), { inputs: { release: '7' } });
  assert.match(cleanRunInputs(SETTINGS, {}).error, /Fill in "Release name"/);
  assert.match(cleanRunInputs(SETTINGS, { release: '  ' }).error, /Fill in "Release name"/);
  assert.match(cleanRunInputs(SETTINGS, { release: 'x'.repeat(201) }).error, /200 characters/);
  assert.match(cleanRunInputs(SETTINGS, { release: 'R1', region: 'Mars' }).error, /listed values for "Region": EU, UK, US/);
  assert.match(cleanRunInputs(SETTINGS, { release: 'R1', colour: 'red' }).error, /no run setting called "colour"/);
  assert.match(cleanRunInputs([], { colour: 'red' }).error, /no run settings/);
  assert.match(cleanRunInputs(SETTINGS, ['R1']).error, /names and values/);
  assert.match(cleanRunInputs(SETTINGS, { release: { a: 1 } }).error, /as text/);
});

test('{{input.<id>}} is filled in; an empty setting reads "(not set)" and an undeclared one is left as it is', () => {
  const text = 'Notes for {{input.release}} ({{input.audience}}) in {{input.region}} by {{input.owner}} {{input.release}}';
  assert.equal(fillInputs(text, SETTINGS, { release: 'R1', region: 'EU' }), 'Notes for R1 ((not set)) in EU by {{input.owner}} R1');
  assert.equal(fillInputs('A value is never read again', SETTINGS, { release: '{{input.region}}' }), 'A value is never read again');
  assert.equal(fillInputs('{{input.release}}', SETTINGS, { release: '{{input.region}}' }), '{{input.region}}');
  assert.deepEqual(unknownPlaceholders(text, SETTINGS), ['owner']);
  // Linear on long odd text.
  const started = Date.now();
  fillInputs(`{{input.${' '.repeat(20000)}`.repeat(5), SETTINGS, {});
  unknownPlaceholders('{{input.'.repeat(20000), SETTINGS);
  assert.ok(Date.now() - started < 200);
});

test('a setting named like an Object member (constructor, toString, valueOf) reads only the values given', () => {
  const defs = [{ id: 'constructor', label: 'Builder', required: true }, { id: 'toString', label: 'Text' }, { id: 'valueOf', label: 'Value' }];
  assert.deepEqual(validateInputDefs(defs).inputs, defs);
  assert.deepEqual(cleanRunInputs(defs, { constructor: 'Acme' }), { inputs: { constructor: 'Acme' } });
  assert.match(cleanRunInputs(defs, {}).error, /Fill in "Builder"/);
  assert.match(cleanRunInputs(defs, undefined).error, /Fill in "Builder"/);
  assert.equal(fillInputs('{{input.constructor}}/{{input.toString}}/{{input.valueOf}}', defs, { constructor: 'Acme' }), 'Acme/(not set)/(not set)');
  assert.equal(fillInputs('{{input.toString}}', defs, {}), '(not set)');
  assert.equal(describeInputs(defs, { constructor: 'Acme' }), 'Builder: Acme');
  assert.equal(describeInputs(defs, {}), '');
  assert.equal(inputMatches({}, 'constructor', ['function Object() { [native code] }']), false);
  assert.equal(inputMatches({ valueOf: 'X' }, 'valueOf', ['x']), true);
});

test('a condition can test a run setting, alone or with all/any, and must name a declared setting', () => {
  const above = [{ id: 'triage', name: 'Triage', choices: ['Minor', 'Major'] }];
  assert.deepEqual(validateWhen({ input: 'region', is: ['eu', 'UK'] }, above, 'Fix', SETTINGS), { when: { input: 'region', is: ['EU', 'UK'] } });
  assert.deepEqual(validateWhen({ input: 'audience', is: [' Board '] }, [], 'First', SETTINGS), { when: { input: 'audience', is: ['Board'] } });
  assert.deepEqual(validateWhen({ all: [{ input: 'region', is: ['EU'] }, { stage: 'triage', is: ['Major'] }] }, above, 'Fix', SETTINGS).when.all.length, 2);
  const error = (when, inputs = SETTINGS) => validateWhen(when, above, 'Fix', inputs).error;
  assert.match(error({ input: 'country', is: ['EU'] }), /"Fix" runs only on a run setting the workflow doesn't have \("country"\)/);
  assert.match(error({ input: 'region', is: ['EU'] }, []), /run setting the workflow doesn't have/);
  assert.match(error({ input: 'region', is: [] }), /at least one value of "Region"/);
  assert.match(error({ input: 'region', is: ['Mars'] }), /only run on a value that "Region" offers/);
  assert.match(error({ input: 'audience', is: ['Board', 'board'] }), /once/);
  assert.match(error({ any: [{ input: 'nope', is: ['x'] }] }), /doesn't have/);

  const defs = [{ id: 'triage', name: 'Triage', choices: ['Minor', 'Major'] }, { id: 'eu', name: 'EU review', when: { input: 'region', is: ['EU'] } },
    { id: 'either', name: 'Either', when: { any: [{ input: 'region', is: ['UK'] }, { stage: 'triage', is: ['Major'] }] } },
    { id: 'both', name: 'Both', when: { all: [{ input: 'region', is: ['EU'] }, { stage: 'triage', is: ['Major'] }] } }];
  const run = (inputs, triage = { status: 'pending' }) => ({ inputs, stages: [{ id: 'triage', ...triage }, { id: 'eu' }, { id: 'either' }, { id: 'both' }] });
  assert.equal(evaluateWhen(run({ region: 'EU' }), defs, defs[1]), true);
  assert.equal(evaluateWhen(run({ region: 'eu' }), defs, defs[1]), true, 'compared without case');
  assert.equal(evaluateWhen(run({ region: 'UK' }), defs, defs[1]), false);
  assert.equal(evaluateWhen(run(undefined), defs, defs[1]), false, 'a run without the setting (or an older run) matches nothing');
  assert.equal(evaluateWhen(run({ region: 'UK' }), defs, defs[2]), true, 'any: the setting decides at once');
  assert.equal(evaluateWhen(run({ region: 'EU' }), defs, defs[2]), null, 'any: waits for the decision');
  assert.equal(evaluateWhen(run({ region: 'UK' }), defs, defs[3]), false, 'all: ruled out at once');
  assert.equal(evaluateWhen(run({ region: 'EU' }, { status: 'approved', decision: 'Major' }), defs, defs[3]), true);
  assert.equal(describeWhen(defs[2].when, defs, SETTINGS), 'the run setting "Region" is UK, or Triage decides Major');
});

test('a workflow saves its run settings, refuses instructions naming an undeclared one, and older workflows save unchanged', async () => {
  const plain = await newPipeline({ stages: [stage('a')] });
  assert.equal('inputs' in plain, false, 'a workflow without run settings has no inputs field');
  const saved = await newPipeline({ inputs: SETTINGS, stages: [stage('a', { prompt: 'Write a for {{input.release}} in {{input.region}} from {{sources}}' })] });
  assert.deepEqual(saved.inputs, SETTINGS);
  const bad = await request('/api/pipelines', 'POST', { name: 'Bad', inputs: SETTINGS, stages: [stage('a', { prompt: 'Write a for {{input.owner}}' })] });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'The instructions for "Stage a" use {{input.owner}}, but the workflow has no run setting called "owner". Add it under Run settings, or change the instructions.');
  const noInputs = await request('/api/pipelines', 'POST', { name: 'Bad', stages: [stage('a', { prompt: 'Write a for {{input.release}}' })] });
  assert.equal(noInputs.status, 400);
  const gate = await request('/api/pipelines', 'POST', { name: 'Bad', inputs: SETTINGS, stages: [stage('a')], gateCheck: { assistantId: 'requirements-refiner', prompt: 'Check {{input.nope}}' } });
  assert.match(gate.data.error, /traceability check use \{\{input\.nope\}\}/);
  const badCond = await request('/api/pipelines', 'POST', { name: 'Bad', inputs: SETTINGS, stages: [stage('a'), stage('b', { when: { input: 'country', is: ['EU'] } })] });
  assert.equal(badCond.status, 400);
  assert.match(badCond.data.error, /run setting the workflow doesn't have/);
  const tooMany = await request('/api/pipelines', 'POST', { name: 'Bad', inputs: Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, label: 'S' })), stages: [stage('a')] });
  assert.equal(tooMany.status, 400);
});

test('a run keeps its settings, fills them into every stage prompt and its record, and a required one left empty blocks creation', async () => {
  const pipeline = await newPipeline({ inputs: SETTINGS, stages: [stage('a', { prompt: 'Write a for {{input.release}} ({{input.audience}}) in {{input.region}} from {{sources}}' }), stage('b', { prompt: 'Write b for {{input.release}} from {{prev}}' })] });
  const missing = await createRun(pipeline);
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error, 'Fill in "Release name" before creating the run.');
  assert.equal((await createRun(pipeline, { inputs: { release: 'R1', region: 'Mars' } })).status, 400);
  assert.equal((await createRun(pipeline, { inputs: { release: 'x'.repeat(201) } })).status, 400);
  const folders = () => (fs.existsSync(path.join(workspace, 'Lifecycle')) ? fs.readdirSync(path.join(workspace, 'Lifecycle')) : []);
  assert.equal(folders().filter((d) => d.startsWith('Kinds run')).length, 0, 'no folder for a refused run');

  const made = await createRun(pipeline, { inputs: { release: '2026.1\nSpring', region: 'uk' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.deepEqual(made.data.inputs, { release: '2026.1 Spring', region: 'UK' });
  const created = readAudit(made.data.id).find((e) => e.event === 'created');
  assert.deepEqual(created.detail.inputs, { release: '2026.1 Spring', region: 'UK' });
  const history = (await request(`/api/runs/${made.data.id}/history`)).data;
  assert.match(history.events.find((e) => e.event === 'created').text, /run settings: release = 2026\.1 Spring, region = UK/);

  assert.equal((await request(`/api/runs/${made.data.id}/stages/a/start`, 'POST')).status, 200);
  await runState(made.data.id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'stage a in review');
  assert.match(prompts.find((p) => p.id === 'a').prompt, /^Write a for 2026\.1 Spring \(\(not set\)\) in UK from "brief\.md"/);
  assert.equal((await request(`/api/runs/${made.data.id}/stages/a/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${made.data.id}/stages/b/start`, 'POST')).status, 200);
  await runState(made.data.id, (r) => stageOf(r, 'b').status === 'review', 'stage b in review');
  assert.match(prompts.find((p) => p.id === 'b').prompt, /^Write b for 2026\.1 Spring from /);

  // The saved run record names the settings.
  const record = await request(`/api/runs/${made.data.id}/record`, 'POST', {});
  assert.equal(record.status, 200, JSON.stringify(record.data));
  assert.match(fs.readFileSync(record.data.files[0], 'utf8'), /Run settings: Release name: 2026\.1 Spring · Region: UK\./);
  // A workflow without settings refuses values for it.
  const plain = await newPipeline({ stages: [stage('a')] });
  assert.match((await createRun(plain, { inputs: { release: 'R1' } })).data.error, /no run settings/);
  const ok = await createRun(plain);
  assert.equal(ok.status, 200);
  assert.equal('inputs' in ok.data, false, 'a run without settings has no inputs field');
});

test('a stage that runs only for other values of a setting is not needed from the start, and can be added back', async () => {
  const pipeline = await newPipeline({ inputs: SETTINGS, stages: [stage('a'), stage('eu', { when: { input: 'region', is: ['EU'] } }), stage('uk', { when: { input: 'region', is: ['UK'] } }), stage('c', { after: ['a'] })] });
  const made = await createRun(pipeline, { inputs: { release: 'R2', region: 'EU' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const run = store.runs.get(made.data.id);
  assert.equal(stageOf(run, 'eu').status, 'pending');
  assert.equal(stageOf(run, 'uk').status, 'skipped');
  assert.equal(stageOf(run, 'uk').skippedBy, 'condition');
  assert.ok(readAudit(run.id).some((e) => e.event === 'skipped' && e.stage === 'uk' && e.detail.condition));
  // A person can add it back, overriding the condition for this run.
  const back = await request(`/api/runs/${run.id}/stages/uk/include`, 'POST');
  assert.equal(back.status, 200);
  assert.equal(stageOf(back.data, 'uk').status, 'pending');
  assert.equal(stageOf(back.data, 'uk').included, true);
  // With no region given, both region stages are not needed.
  const none = await createRun(pipeline, { inputs: { release: 'R3' } });
  assert.deepEqual(['eu', 'uk'].map((id) => stageOf(none.data, id).status), ['skipped', 'skipped']);
});

test('a run proposed from chat takes run settings, shows them on the card and checks them again on Apply', async () => {
  const pipeline = await newPipeline({ name: 'Release notes', inputs: SETTINGS, stages: [stage('a', { prompt: 'Write a for {{input.release}}' })] });
  const conv = store.conversations.create({ assistantId: 'lumen', workspace });
  process.env.LUMEN_CONVERSATION_ID = conv.id;
  process.env.LUMEN_WORKSPACE = workspace;
  const schema = tool('lumen_propose_run').inputSchema.properties.inputs;
  assert.equal(schema.type, 'object');
  const listed = tool('lumen_list_workflows').run({ query: 'release notes' }).find((w) => w.id === pipeline.id);
  assert.deepEqual(listed.runSettings.map((s) => s.id), ['release', 'region', 'audience']);
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Release notes', name: 'From chat', sources: ['brief.md'] }), /Fill in "Release name"/);
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Release notes', name: 'From chat', sources: ['brief.md'], inputs: { release: 'R9', region: 'Mars' } }), /listed values/);
  const text = tool('lumen_propose_run').run({ workflow: 'Release notes', name: 'From chat', sources: ['brief.md'], inputs: { release: 'R9', region: 'us' } });
  const id = /\{"pending": "(lp-[0-9a-f-]{36})"\}/.exec(text)[1];
  const card = (await request(`/api/chat/${conv.id}/approvals`)).data.find((c) => c.id === id);
  assert.ok(card.rows.some((r) => r.field === 'Run setting: Release name' && r.after === 'R9'));
  assert.ok(card.rows.some((r) => r.field === 'Run setting: Region' && r.after === 'US'));
  assert.ok(card.rows.some((r) => r.field === 'Run setting: Audience' && r.after === 'not set'));
  const applied = await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST');
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  const run = store.runs.get(applied.data.result.runId);
  assert.deepEqual(run.inputs, { release: 'R9', region: 'US' });
  assert.deepEqual(tool('lumen_get_run').run({ run: 'From chat' }).runSettings, { 'Release name': 'R9', Region: 'US' });
});

// ------------------------------------------------------------------ Phase B: output checks

const { outputChecks, requiresPrompt, validateRequires, headingKey } = require('../lib/server/output-checks');
const DESIGN = [
  '# Functional design', '', '## 1. Scope', 'FD-1 covers payments.', '', '**Open questions**', '- Who signs off?', '',
  '```', '## Risks', 'FD-9 in a code block', '```', '',
].join('\n');

test('output checks find missing headings, IDs and words, with the line of a heading written as plain text', () => {
  assert.deepEqual(outputChecks(DESIGN, { headings: ['Scope', 'scope:'] }), []);
  const failed = outputChecks(DESIGN, { headings: ['Scope', 'Open questions', 'Risks'], ids: 'TD-\\d+', minWords: 50 }, 'Lifecycle/R/02-design.md');
  assert.deepEqual(failed.map((f) => f.check), ['heading', 'heading', 'ids', 'minWords']);
  assert.equal(failed[0].text, 'no "Open questions" heading (line 6 has it as plain text)');
  assert.equal(failed[0].at, 'Lifecycle/R/02-design.md:6');
  assert.equal(failed[1].text, 'no "Risks" heading', 'a heading inside a code block does not count');
  assert.equal(failed[1].at, undefined);
  assert.equal(failed[2].text, 'no IDs matching TD-\\d+');
  assert.match(failed[3].text, /^fewer than 50 words \(now \d+\)$/);
  assert.deepEqual(outputChecks(DESIGN, { ids: 'FD-\\d+' }), [], 'an ID outside code blocks passes');
  assert.equal(outputChecks('```\nFD-1\n```\n', { ids: 'FD-\\d+' }).length, 1, 'IDs in code blocks do not count');
  // Lumen's approval stamp isn't counted, and lines keep the file's own numbers.
  const stamped = `> Approved by Priya on 2026-01-01T00:00:00Z\n\n${DESIGN}`;
  assert.equal(outputChecks(stamped, { headings: ['Open questions'] }, 'd.md')[0].at, 'd.md:8');
  assert.deepEqual(outputChecks(DESIGN, null), []);
  // Headings compare without marks, numbering, case or a trailing colon; a year isn't numbering.
  assert.equal(headingKey('2.1) **Open  Questions:**'), 'open questions');
  assert.equal(headingKey('2026 roadmap'), '2026 roadmap');
  assert.equal(headingKey('3) Scope'), 'scope');
});

test('output checks stay linear on long odd lines', () => {
  const spaces = ' '.repeat(20000);
  const text = [`#${spaces}x`, `## Scope${spaces}#`, `1${'.1'.repeat(10000)}${spaces}:`, `- **${spaces}**`, `${'#'.repeat(20000)}`, `Scope${spaces}.:`].join('\n');
  const started = Date.now();
  outputChecks(text.repeat(5), { headings: ['Scope', 'Missing'], minWords: 10 });
  headingKey(`${'1.'.repeat(20000)}${' \t:.'.repeat(20000)}x`);
  assert.ok(Date.now() - started < 200, `took ${Date.now() - started} ms`);
});

test('output checks are validated on save: up to 20 headings, a short compiling pattern, a whole number of words', () => {
  assert.deepEqual(validateRequires(undefined, 'S'), { requires: null });
  assert.deepEqual(validateRequires({ headings: [], ids: '', minWords: 0 }, 'S'), { requires: null });
  assert.deepEqual(validateRequires({ headings: [' Scope ', 'scope', 'Open  questions'], ids: ' FD-\\d+ ', minWords: 300 }, 'S'),
    { requires: { headings: ['Scope', 'Open questions'], ids: 'FD-\\d+', minWords: 300 } });
  const error = (value) => validateRequires(value, 'Design').error;
  assert.match(error('Scope'), /Set what the output of "Design" must have/);
  assert.match(error({ headings: Array.from({ length: 21 }, (_, i) => `H${i}`) }), /up to 20 headings/);
  assert.match(error({ headings: ['Scope', ''] }), /1 to 120 characters/);
  assert.match(error({ headings: ['**'] }), /1 to 120 characters/);
  assert.match(error({ headings: [3] }), /1 to 120 characters/);
  assert.match(error({ ids: 'FD-(' }), /The ID pattern for "Design" is not a valid regular expression/);
  assert.match(error({ ids: 'x'.repeat(201) }), /Keep the ID pattern for "Design" to 200 characters/);
  assert.match(error({ ids: 'a*' }), /must not match empty text/);
  assert.match(error({ ids: 7 }), /as a pattern/);
  assert.match(error({ minWords: 1.5 }), /whole number of words from 0 to 100,000/);
  assert.match(error({ minWords: -1 }), /whole number/);
  assert.match(error({ minWords: 100001 }), /whole number/);
  assert.match(requiresPrompt({ headings: ['Scope', 'Open questions'], minWords: 300 }), /must have these headings, written exactly like this: "Scope", "Open questions"; and at least 300 words\. Lumen checks this/);
  assert.equal(requiresPrompt(null), '');
});

test('a stage missing a required heading can only be approved anyway with a reason; fixing the output lets it through', async () => {
  const bad = await request('/api/pipelines', 'POST', { name: 'Bad', stages: [stage('x', { requires: { minWords: 'many' } })] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /whole number of words/);
  const pipeline = await newPipeline({ stages: [stage('design', { requires: { headings: ['Scope', 'Open questions'], ids: 'FD-\\d+' } }), stage('build')] });
  assert.deepEqual(pipeline.stages[0].requires, { headings: ['Scope', 'Open questions'], ids: 'FD-\\d+' });
  assert.equal('requires' in pipeline.stages[1], false, 'a stage without checks has no requires field');
  outputs.design = DESIGN;
  const made = await createRun(pipeline);
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/design/start`, 'POST')).status, 200);
  let run = await runState(id, (r) => stageOf(r, 'design').status === 'review' && stageOf(r, 'design').facts, 'design counted');
  // The agent was told what its output must have.
  assert.match(prompts.findLast((p) => p.id === 'design').prompt, /The output must have these headings, written exactly like this: "Scope", "Open questions"; and at least one ID matching the regular expression FD-\\d\+/);
  const checks = stageOf(run, 'design').facts.checks;
  assert.deepEqual(checks.map((c) => c.text), ['no "Open questions" heading (line 6 has it as plain text)']);
  assert.equal(checks[0].at, `Lifecycle/${run.name}/design.md:6`);
  // Approve is refused with the failure as a blocker.
  const refused = await request(`/api/runs/${id}/stages/design/approve`, 'POST', {});
  assert.equal(refused.status, 409);
  assert.equal(refused.data.gateBlocked, true);
  assert.equal(refused.data.error, 'Approval is blocked: no "Open questions" heading (line 6 has it as plain text). Give a reason to approve anyway.');
  assert.deepEqual(refused.data.blockers.map((b) => b.check), ['heading']);
  // Fixing the output and counting again clears it, and approving needs no reason.
  const file = stageOf(run, 'design').outputPath;
  fs.writeFileSync(file, DESIGN.replace('**Open questions**', '## Open questions'));
  const recount = await request(`/api/runs/${id}/stages/design/facts`, 'POST');
  assert.equal(recount.status, 200);
  assert.deepEqual(stageOf(recount.data, 'design').facts.checks, []);
  fs.writeFileSync(file, DESIGN); // broken again: approving counts the output as it is now
  const again = await request(`/api/runs/${id}/stages/design/approve`, 'POST', {});
  assert.equal(again.status, 409);
  const approved = await request(`/api/runs/${id}/stages/design/approve`, 'POST', { overrideReason: 'Questions are tracked in the RAID log.' });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  const done = stageOf(approved.data, 'design');
  assert.equal(done.status, 'approved');
  assert.deepEqual(done.gateOverride.blocked, ['no "Open questions" heading (line 6 has it as plain text)']);
  assert.equal(done.gateOverride.reason, 'Questions are tracked in the RAID log.');
  // The stamp moved the plain-text line, and the ref moved with it.
  assert.equal(done.facts.checks[0].at, `Lifecycle/${run.name}/design.md:8`);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n')[7], '**Open questions**');
  const override = readAudit(id).find((e) => e.event === 'override' && e.detail.kind === 'gate');
  assert.deepEqual(override.detail.blocked, ['no "Open questions" heading (line 6 has it as plain text)']);
  // Send back clears the override; a passing output then approves without a reason.
  assert.equal((await request(`/api/runs/${id}/stages/design/rework`, 'POST')).status, 200);
  outputs.design = DESIGN.replace('**Open questions**', '## Open questions');
  assert.equal((await request(`/api/runs/${id}/stages/design/start`, 'POST')).status, 200);
  run = await runState(id, (r) => stageOf(r, 'design').status === 'review' && stageOf(r, 'design').facts, 'design counted again');
  assert.deepEqual(stageOf(run, 'design').facts.checks, []);
  const clean = await request(`/api/runs/${id}/stages/design/approve`, 'POST', {});
  assert.equal(clean.status, 200, JSON.stringify(clean.data));
  assert.equal(stageOf(clean.data, 'design').gateOverride, undefined);
  delete outputs.design;
});

test('autopilot leaves a stage whose output fails a check for a person, and the gate pack lists the failure', async () => {
  const pipeline = await newPipeline({ stages: [stage('draft', { gate: false, requires: { headings: ['Summary'] } })] });
  const made = await createRun(pipeline, { autopilot: true });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const run = await runState(made.data.id, (r) => stageOf(r, 'draft').status === 'review' && stageOf(r, 'draft').facts && !stageOf(r, 'draft').counting, 'draft counted');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const view = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(stageOf(view, 'draft').status, 'review', 'not approved automatically');
  assert.deepEqual(view.waitingForYou, ['draft']);
  assert.equal(view.autopilotWhy.draft, 'A check blocks its approval.');
  const { gatePackManifest } = require('../lib/server/run-record');
  const manifest = gatePackManifest(store.runs.get(run.id), store.runs.get(run.id).pipelineDefinition, readAudit(run.id), 'Gate');
  assert.ok(manifest.openItems.some((o) => o.type === 'Failed output check' && /no "Summary" heading/.test(o.detail)), JSON.stringify(manifest.openItems));
  // Facts that couldn't be counted can't be checked: a person's approval goes ahead and says so (`gateUnchecked`).
  const { approveStage, setAutopilot } = require('../lib/server/lifecycle');
  store.runs.save(setAutopilot(store.runs.get(run.id), false).run);
  const r = approveStage(store.runs.get(run.id), 'draft', { by: 'Reviewer', counted: null });
  assert.equal(r.error, undefined, r.error);
  assert.equal(stageOf(r.run, 'draft').status, 'approved');
  assert.equal(stageOf(r.run, 'draft').gateUnchecked, true);
});

test('the Lumen guide describes what an output must have and what it lacks', async () => {
  const pipeline = await newPipeline({ name: 'Checked flow', stages: [stage('a', { requires: { headings: ['Scope'], minWords: 5 } })] });
  const listed = tool('lumen_list_workflows').run({ query: 'checked flow' }).find((w) => w.id === pipeline.id);
  assert.equal(listed.stages[0].outputMustHave, 'the heading "Scope"; at least 5 words');
  const made = await createRun(pipeline);
  assert.equal((await request(`/api/runs/${made.data.id}/stages/a/start`, 'POST')).status, 200);
  await runState(made.data.id, (r) => stageOf(r, 'a').facts, 'a counted');
  const full = tool('lumen_get_run').run({ run: made.data.id });
  assert.deepEqual(full.stages[0].outputLacks, ['no "Scope" heading']);
});

// ------------------------------------------------------------------ Phase C: person stages

const person = (id, extra = {}) => ({ id, name: `Stage ${id}`, kind: 'person', output: `${id}.md`, prompt: 'Interview the SME and save the notes.', ...extra });
const write = (rel, text) => { const file = path.join(workspace, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

test('a person stage saves without an agent; only a person stage may leave the agent out, and older stages save unchanged', async () => {
  const pipeline = await newPipeline({ inputs: [{ id: 'release', label: 'Release' }], stages: [stage('a'), person('sme', { assistantId: 'requirements-refiner', prompt: 'Interview the SME about {{input.release}}.' })] });
  assert.equal(pipeline.stages[1].kind, 'person');
  assert.equal('assistantId' in pipeline.stages[1], false, 'a person stage keeps no agent');
  assert.equal('kind' in pipeline.stages[0], false, 'an agent stage has no kind field');
  assert.equal(pipeline.stages[0].assistantId, 'requirements-refiner');
  const noAgent = await request('/api/pipelines', 'POST', { name: 'No agent', stages: [{ ...stage('a'), assistantId: undefined }] });
  assert.equal(noAgent.status, 400);
  assert.match(noAgent.data.error, /Choose an available agent for "Stage a"/);
  const odd = await request('/api/pipelines', 'POST', { name: 'Odd', stages: [stage('a', { kind: 'robot' })] });
  assert.equal(odd.status, 400);
  assert.match(odd.data.error, /Choose who does "Stage a"/);
  const noText = await request('/api/pipelines', 'POST', { name: 'No text', stages: [person('sme', { prompt: '' })] });
  assert.equal(noText.status, 400);
  assert.match(noText.data.error, /instructions of 1 to 8,000/);
});

test('a person stage waits for a person once its inputs are approved; its file becomes the output and the next agent stage gets it pinned', async () => {
  const pipeline = await newPipeline({ inputs: [{ id: 'release', label: 'Release' }], stages: [stage('a'), person('sme', { requires: { headings: ['Interview'] } }), stage('b', { prompt: 'Write b from {{prev}}' })] });
  const made = await createRun(pipeline, { inputs: { release: 'R7' } });
  const id = made.data.id;
  // Before its input is approved it doesn't wait for anyone, and nothing starts it.
  assert.deepEqual(made.data.waitingForYou, []);
  const early = await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { note: 'Done' });
  assert.equal(early.status, 409);
  assert.match(early.data.error, /Approve "Stage a" first/);
  assert.equal((await request(`/api/runs/${id}/stages/a/start`, 'POST')).status, 200);
  await runState(id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'a in review');
  assert.equal((await request(`/api/runs/${id}/stages/a/approve`, 'POST', {})).status, 200);
  const view = (await request(`/api/runs/${id}`)).data;
  assert.deepEqual(view.waitingForYou, ['sme']);
  // There is nothing to start: a person provides it.
  const start = await request(`/api/runs/${id}/stages/sme/start`, 'POST');
  assert.equal(start.status, 409);
  assert.match(start.data.error, /A person does "Stage sme"/);
  // Refused: no file or note, both, a file outside the project folder, a missing file.
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', {})).status, 400);
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: 'brief.md', note: 'x' })).status, 400);
  const outside = path.join(temp, 'outside.md');
  fs.writeFileSync(outside, '# Outside');
  assert.match((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: outside })).data.error, /existing file in your project folder/);
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: '../outside.md' })).status, 400);
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: 'notes/missing.md' })).status, 400);
  // A Markdown file is copied as the stage's output; the stage goes to review and its facts and checks are counted.
  const notes = '# Interview\n\nThe SME confirmed FD-1 and FD-2.\n';
  write('notes/sme-interview.md', notes);
  const given = await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: 'notes/sme-interview.md' });
  assert.equal(given.status, 200, JSON.stringify(given.data));
  assert.equal(stageOf(given.data, 'sme').status, 'review');
  assert.deepEqual(given.data.waitingForYou, ['sme'], 'in review it waits for approval');
  let run = await runState(id, (r) => stageOf(r, 'sme').facts && !stageOf(r, 'sme').counting, 'sme counted');
  const sme = stageOf(run, 'sme');
  assert.equal(fs.readFileSync(sme.outputPath, 'utf8'), notes);
  assert.deepEqual({ how: sme.provided.how, by: sme.provided.by, file: sme.provided.file }, { how: 'copied', by: 'Reviewer', file: 'notes/sme-interview.md' });
  assert.deepEqual(sme.facts.checks, []);
  const event = readAudit(id).find((e) => e.event === 'provided');
  assert.deepEqual({ stage: event.stage, by: event.by, how: event.detail.how, file: event.detail.file }, { stage: 'sme', by: 'Reviewer', how: 'copied', file: 'notes/sme-interview.md' });
  assert.equal(event.detail.hash, require('../lib/server/run-audit').textHash(notes));
  const history = (await request(`/api/runs/${id}/history`)).data;
  assert.equal(history.events.find((e) => e.event === 'provided').text, 'Output provided from notes/sme-interview.md');
  // Providing again while in review is refused; it is approved like any stage (stamp, kept version).
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { note: 'Again' })).status, 409);
  const approved = await request(`/api/runs/${id}/stages/sme/approve`, 'POST', {});
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.match(fs.readFileSync(sme.outputPath, 'utf8'), /^> Approved by Reviewer on /);
  // The next agent stage starts after it and gets its output pinned and named in its instructions.
  assert.equal((await request(`/api/runs/${id}/stages/b/start`, 'POST')).status, 200);
  run = await runState(id, (r) => stageOf(r, 'b').status === 'review', 'b in review');
  const conv = store.conversations.get(stageOf(run, 'b').conversationId);
  assert.ok(conv.pinned_files.includes(sme.outputPath), JSON.stringify(conv.pinned_files));
  assert.match(prompts.findLast((p) => p.id === 'b').prompt, /Write b from "Lifecycle.{1,2}Kinds run \d+.{1,2}sme\.md"/);
  // Sent back, it waits for a person again and can be given a note instead.
  assert.equal((await request(`/api/runs/${id}/stages/sme/rework`, 'POST')).status, 200);
  const back = (await request(`/api/runs/${id}`)).data;
  assert.equal(stageOf(back, 'sme').status, 'rework');
  assert.deepEqual(back.waitingForYou, ['sme']);
  const done = await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { note: 'Spoke to the SME.\nNothing changed.\u0007' });
  assert.equal(done.status, 200);
  run = await runState(id, (r) => !stageOf(r, 'sme').counting && stageOf(r, 'sme').facts, 'sme counted again');
  assert.match(fs.readFileSync(sme.outputPath, 'utf8'), /^# Stage sme\n\nMarked as done by Reviewer on \d{4}-[^\n]+\.\n\nSpoke to the SME\.\nNothing changed\.\n$/);
  assert.equal(stageOf(run, 'sme').provided.how, 'note');
  // The note lacks the required heading, so approving needs a reason.
  const blocked = await request(`/api/runs/${id}/stages/sme/approve`, 'POST', {});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.gateBlocked, true);
  assert.equal((await request(`/api/runs/${id}/history`)).data.events.filter((e) => e.event === 'provided').at(-1).text, 'Marked as done with a note');
});

test('a Word file is read as text and a PDF is named in the output; both are pinned to the next stage', async () => {
  const pipeline = await newPipeline({ stages: [person('signoff'), stage('b')] });
  const made = await createRun(pipeline);
  const id = made.data.id;
  write('letters/sign-off.pdf', '%PDF-1.4 sign-off');
  const given = await request(`/api/runs/${id}/stages/signoff/provide`, 'POST', { file: path.join(workspace, 'letters', 'sign-off.pdf') });
  assert.equal(given.status, 200, JSON.stringify(given.data));
  const out = stageOf(given.data, 'signoff').outputPath;
  assert.match(fs.readFileSync(out, 'utf8'), /^# Stage signoff\n\nThe file for this stage is "letters\/sign-off\.pdf", provided by Reviewer on [^\n]+\.\n\nSHA-256: [0-9a-f]{64}\n$/);
  assert.equal(stageOf(given.data, 'signoff').provided.how, 'linked');
  await runState(id, (r) => !stageOf(r, 'signoff').counting, 'signoff counted');
  assert.equal((await request(`/api/runs/${id}/stages/signoff/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${id}/stages/b/start`, 'POST')).status, 200);
  const run = await runState(id, (r) => stageOf(r, 'b').status === 'review', 'b in review');
  const pinned = store.conversations.get(stageOf(run, 'b').conversationId).pinned_files;
  assert.ok(pinned.includes(out) && pinned.includes(fs.realpathSync(path.join(workspace, 'letters', 'sign-off.pdf'))), JSON.stringify(pinned));
  // A Word file: its text becomes the output.
  const { toDocx } = require('../tools/md-export');
  const docx = await toDocx('# Sign-off\n\nApproved by the sponsor.', { title: 'Sign-off' });
  write('letters/sign-off.docx', docx.buffer);
  const pipeline2 = await newPipeline({ stages: [person('signoff')] });
  const made2 = await createRun(pipeline2);
  const word = await request(`/api/runs/${made2.data.id}/stages/signoff/provide`, 'POST', { file: 'letters/sign-off.docx' });
  assert.equal(word.status, 200, JSON.stringify(word.data));
  assert.equal(stageOf(word.data, 'signoff').provided.how, 'converted');
  assert.match(fs.readFileSync(stageOf(word.data, 'signoff').outputPath, 'utf8'), /Approved by the sponsor\./);
  // A file that only claims to be Word is refused in plain words.
  write('letters/fake.docx', 'not a zip');
  const made3 = await createRun(pipeline2);
  const fake = await request(`/api/runs/${made3.data.id}/stages/signoff/provide`, 'POST', { file: 'letters/fake.docx' });
  assert.equal(fake.status, 400);
  assert.equal(stageOf(store.runs.get(made3.data.id), 'signoff').status, 'pending');
});

test('autopilot never starts a person stage; it waits for the person, then carries on', async () => {
  const pipeline = await newPipeline({ stages: [stage('a', { gate: false }), person('sme', { gate: false }), stage('b', { gate: false })] });
  const made = await createRun(pipeline, { autopilot: true });
  const id = made.data.id;
  let run = await runState(id, (r) => stageOf(r, 'a').status === 'approved', 'a approved by autopilot');
  await new Promise((resolve) => setTimeout(resolve, 100));
  run = store.runs.get(id);
  assert.equal(stageOf(run, 'sme').status, 'pending');
  assert.equal(run.autopilotPaused, undefined);
  const view = (await request(`/api/runs/${id}`)).data;
  assert.deepEqual(view.waitingForYou, ['sme']);
  assert.equal(view.autopilotBusy, undefined, 'autopilot has nothing to do meanwhile');
  write('notes/auto.md', '# Notes\n\nAll fine.\n');
  assert.equal((await request(`/api/runs/${id}/stages/sme/provide`, 'POST', { file: 'notes/auto.md' })).status, 200);
  run = await runState(id, (r) => stageOf(r, 'b').status === 'approved', 'b approved by autopilot');
  assert.equal(stageOf(run, 'sme').approvedAuto, true);
  // The Lumen guide says who does it, and never proposes starting it.
  const listed = tool('lumen_list_workflows').run({}).find((w) => w.id === pipeline.id);
  assert.match(listed.stages[1].doneBy, /a person/);
  assert.equal('agent' in listed.stages[1], false);
  const other = await createRun(pipeline);
  const conv = store.conversations.create({ assistantId: 'lumen', workspace });
  process.env.LUMEN_CONVERSATION_ID = conv.id;
  try {
    assert.throws(() => tool('lumen_start_stage').run({ run: other.data.id, stage: 'sme' }), /A person does "Stage sme"/);
  } finally { delete process.env.LUMEN_CONVERSATION_ID; }
  const full = tool('lumen_get_run').run({ run: id });
  assert.deepEqual(full.stages[1].providedBy.file, 'notes/auto.md');
});

// ------------------------------------------------------------------ Phase D: sub-workflows

const flow = (id, pipelineId, extra = {}) => ({ id, name: `Stage ${id}`, kind: 'workflow', pipelineId, output: `${id}.md`, ...extra });

test('a stage that runs another workflow is checked: the workflow exists, isn\'t itself, nests one level, and gets its required settings', async () => {
  const child = await newPipeline({ name: 'Child flow', inputs: [{ id: 'release', label: 'Release', required: true }, { id: 'audience', label: 'Audience' }], stages: [stage('c1'), stage('c2')] });
  const parent = await newPipeline({ name: 'Parent flow', inputs: [{ id: 'release', label: 'Release', required: true }, { id: 'region', label: 'Region' }], stages: [stage('a'), flow('sub', child.id)] });
  assert.deepEqual(parent.stages[1], { id: 'sub', name: 'Stage sub', kind: 'workflow', pipelineId: child.id, output: 'sub.md', prompt: '', wordTemplate: '' });
  const bad = async (body, pattern) => { const r = await request('/api/pipelines', 'POST', { name: 'Bad flow', ...body }); assert.equal(r.status, 400, JSON.stringify(r.data)); assert.match(r.data.error, pattern); };
  await bad({ stages: [flow('sub', '')] }, /Choose the workflow "Stage sub" runs/);
  await bad({ stages: [flow('sub', 'no-such-workflow')] }, /Choose the workflow "Stage sub" runs/);
  await bad({ stages: [flow('sub', parent.id)] }, /because that workflow runs another workflow itself\. Workflows can be nested one level deep/);
  await bad({ stages: [flow('sub', child.id)] }, /"Child flow" requires the run setting "release" \(Release\)/);
  await bad({ inputs: [{ id: 'release', label: 'Release' }], stages: [flow('sub', child.id)] }, /requires the run setting "release"/);
  await bad({ inputs: [{ id: 'release', label: 'R', required: true }], stages: [flow('sub', child.id, { choices: ['Go', 'Stop'] })] }, /runs another workflow, so it can't make a decision/);
  await bad({ inputs: [{ id: 'release', label: 'R', required: true }], stages: [flow('sub', child.id), stage('rev', { choices: ['OK', 'Redo'], loops: { choice: 'Redo', to: 'sub' } })] }, /can't send work back to a stage that runs another workflow/);
  await bad({ stages: [stage('a', { kind: 'workflow' })] }, /Choose the workflow "Stage a" runs/);
  // A workflow can't run itself, and one that another workflow runs can't gain a workflow stage.
  const self = await request(`/api/pipelines/${parent.id}`, 'PUT', { ...parent, stages: [stage('a'), flow('sub', parent.id)] });
  assert.equal(self.status, 400);
  assert.match(self.data.error, /can't run the workflow it is part of/);
  const other = await newPipeline({ name: 'Other flow', stages: [stage('o1')] });
  const nests = await request(`/api/pipelines/${child.id}`, 'PUT', { ...child, stages: [stage('c1'), flow('deep', other.id)] });
  assert.equal(nests.status, 400);
  assert.match(nests.data.error, /"Parent flow" runs this workflow as one of its stages, so this workflow can't run another workflow itself/);
  // A workflow another one runs can't be deleted.
  const del = await request(`/api/pipelines/${child.id}`, 'DELETE');
  assert.equal(del.status, 400);
  assert.match(del.data.error, /"Parent flow" runs this workflow as one of its stages/);
  // The Lumen guide names the workflow a stage runs.
  const listed = tool('lumen_list_workflows').run({}).find((w) => w.id === parent.id);
  assert.equal(listed.stages[1].runsWorkflow, 'Child flow');
});

test('a stage that runs another workflow passes on only values that workflow accepts', async () => {
  const child = await newPipeline({ name: 'Regional flow', inputs: [{ id: 'region', label: 'Region', choices: ['EU', 'UK'] }], stages: [stage('c1')] });
  const bad = async (inputs) => { const r = await request('/api/pipelines', 'POST', { name: 'Bad flow', inputs, stages: [flow('sub', child.id)] }); assert.equal(r.status, 400, JSON.stringify(r.data)); return r.data.error; };
  assert.equal(await bad([{ id: 'region', label: 'Region' }]), '"Regional flow" accepts only "EU", "UK" for the run setting "region" (Region). Give this workflow\'s "region" choices from that list, so "Stage sub" can pass it on.');
  assert.match(await bad([{ id: 'region', label: 'Region', choices: ['EU', 'US'] }]), /accepts only "EU", "UK" for the run setting "region"/);
  // Choices from that list (in any case), or no such setting here at all, are fine; the child run gets its own spelling.
  const parent = await newPipeline({ name: 'Parent in the EU', inputs: [{ id: 'region', label: 'Where', choices: ['eu'] }], stages: [flow('sub', child.id)] });
  await newPipeline({ name: 'Parent without a region', stages: [flow('sub', child.id)] });
  const made = await createRun(parent, { inputs: { region: 'eu' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const started = await request(`/api/runs/${made.data.id}/stages/sub/start`, 'POST');
  assert.equal(started.status, 200, JSON.stringify(started.data));
  assert.deepEqual(store.runs.get(stageOf(store.runs.get(made.data.id), 'sub').childRunId).inputs, { region: 'EU' });
});

test('a stage whose workflow was deleted says to skip it or start a new run; the runs still using a workflow are listed', async () => {
  const child = await newPipeline({ name: 'Gone flow', stages: [stage('g1')] });
  const parent = await newPipeline({ name: 'Keeps a gone flow', stages: [flow('sub', child.id, { optional: true }), flow('must', child.id, { after: [] })] });
  const made = await createRun(parent);
  assert.equal(made.status, 200, JSON.stringify(made.data));
  // The run keeps its copy of the workflow, which still names the deleted one.
  store.pipelines.remove(child.id);
  const optional = await request(`/api/runs/${made.data.id}/stages/sub/start`, 'POST');
  assert.equal(optional.status, 400);
  assert.equal(optional.data.error, 'The workflow that "Stage sub" runs has been deleted. This run keeps its workflow as it was when the run started, so it can\'t use another one: skip this stage, or start a new run.');
  const needed = await request(`/api/runs/${made.data.id}/stages/must/start`, 'POST');
  assert.match(needed.data.error, /so it can't use another one: start a new run instead\.$/);

  const { unfinishedRunsUsing, runsUsingMessage } = require('../lib/server/sub-workflows');
  const runOf = (name, pipelineId, statuses) => ({ name, pipelineDefinition: { stages: [stage('a'), flow('sub', pipelineId)] }, stages: [{ id: 'a', status: statuses[0] }, { id: 'sub', status: statuses[1] }] });
  const open = runOf('Open', 'child', ['approved', 'pending']);
  const done = runOf('Done', 'child', ['approved', 'skipped']);
  const other = runOf('Other', 'another', ['pending', 'pending']);
  const plain = { name: 'Plain', pipelineDefinition: { stages: [{ ...stage('sub'), pipelineId: 'child' }] }, stages: [{ id: 'sub', status: 'pending' }] };
  const old = { name: 'Old', stages: [{ id: 'a', status: 'pending' }] }; // saved before runs kept a copy of their workflow
  assert.deepEqual(unfinishedRunsUsing('child', [open, done, other, plain, old, null]), [open]);
  assert.deepEqual(unfinishedRunsUsing('child', undefined), []);
  assert.deepEqual(unfinishedRunsUsing(child.id, store.runs.list()).map((r) => r.id), [made.data.id]);
  assert.equal(runsUsingMessage([]), '');
  assert.equal(runsUsingMessage([open]), 'The run "Open" still uses this workflow for one of its stages. Finish that run before deleting it.');
  assert.equal(runsUsingMessage([open, other]), 'The run "Open" and 1 other run still use this workflow for one of their stages. Finish those runs before deleting it.');
  assert.equal(runsUsingMessage([open, other, done]), 'The run "Open" and 2 other runs still use this workflow for one of their stages. Finish those runs before deleting it.');
});

test('a sub-workflow runs as a child run with the parent\'s sources and settings, hands its final output back, and goes back with the parent stage', async () => {
  const child = await newPipeline({ name: 'Design pack', inputs: [{ id: 'release', label: 'Release', required: true }, { id: 'audience', label: 'Audience' }], stages: [stage('c1', { prompt: 'Write c1 for {{input.release}} from {{sources}}' }), stage('c2')] });
  const parent = await newPipeline({ name: 'Delivery', inputs: [{ id: 'release', label: 'Release', required: true }, { id: 'region', label: 'Region' }], stages: [stage('a'), flow('sub', child.id), stage('b', { prompt: 'Write b from {{prev}}' })] });
  const made = await createRun(parent, { inputs: { release: 'R9', region: 'EU' } });
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/a/start`, 'POST')).status, 200);
  await runState(id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'a in review');
  assert.equal((await request(`/api/runs/${id}/stages/a/approve`, 'POST', {})).status, 200);
  // Starting the stage creates the child run in Lifecycle/<run>/sub/.
  const started = await request(`/api/runs/${id}/stages/sub/start`, 'POST');
  assert.equal(started.status, 200, JSON.stringify(started.data));
  let run = store.runs.get(id);
  const sub = stageOf(run, 'sub');
  assert.equal(sub.status, 'running');
  const kid = store.runs.get(sub.childRunId);
  assert.equal(kid.parentRunId, id);
  assert.equal(kid.parentStageId, 'sub');
  assert.equal(kid.sourceCopies, undefined, 'a child run keeps no copies of its sources');
  assert.ok(!fs.existsSync(path.join(workspace, 'Lifecycle', run.name, 'sub', '.sources')));
  assert.equal(kid.name, `${run.name} - Stage sub`);
  assert.equal(path.dirname(stageOf(kid, 'c1').outputPath), path.join(workspace, 'Lifecycle', run.name, 'sub'));
  assert.deepEqual(kid.sources, [path.join(workspace, 'brief.md'), stageOf(run, 'a').outputPath]);
  assert.deepEqual(kid.inputs, { release: 'R9' }, 'only the settings the child declares pass on');
  assert.equal(kid.autopilot, undefined, 'the parent runs without autopilot, so the child does too');
  assert.ok(readAudit(id).some((e) => e.event === 'started' && e.stage === 'sub' && e.detail.childRun === kid.id));
  assert.equal(readAudit(kid.id).find((e) => e.event === 'created').detail.parentRun, id);
  // The parent page shows the child's progress; the child page names its parent; a restart doesn't interrupt the stage.
  let view = (await request(`/api/runs/${id}`)).data;
  assert.deepEqual({ ...view.childRuns.sub, id: undefined }, { id: undefined, name: kid.name, workflow: 'Design pack', total: 2, approved: 0, skipped: 0, waitingForYou: [], autopilot: 'off' });
  assert.equal(stageOf(view, 'sub').status, 'running');
  const kidView = (await request(`/api/runs/${kid.id}`)).data;
  assert.deepEqual(kidView.parentRun, { id, name: run.name, stage: 'sub', stageName: 'Stage sub', locked: false });
  // The child is driven on its own page.
  for (const c of ['c1', 'c2']) {
    assert.equal((await request(`/api/runs/${kid.id}/stages/${c}/start`, 'POST')).status, 200);
    await runState(kid.id, (r) => stageOf(r, c).status === 'review' && !stageOf(r, c).counting, `${c} in review`);
    if (c === 'c1') assert.match(prompts.findLast((p) => p.id === 'c1').prompt, /^Write c1 for R9 from "brief\.md", "Lifecycle.{1,2}Kinds run \d+.{1,2}a\.md"/);
    assert.equal(stageOf((await request(`/api/runs/${id}`)).data, 'sub').status, 'running', 'the parent waits until every child stage is approved');
    assert.equal((await request(`/api/runs/${kid.id}/stages/${c}/approve`, 'POST', {})).status, 200);
  }
  // Every child stage approved: the last approved output (without its stamp) goes back, and the parent stage is in review.
  run = await runState(id, (r) => stageOf(r, 'sub').status === 'review' && !stageOf(r, 'sub').counting, 'sub back in review');
  const out = fs.readFileSync(stageOf(run, 'sub').outputPath, 'utf8');
  assert.equal(out, '# c2\n\nWritten by the test engine.\n');
  assert.equal(stageOf(run, 'sub').childStageId, 'c2');
  assert.ok(stageOf(run, 'sub').facts, 'its facts were counted');
  assert.ok(readAudit(id).some((e) => e.event === 'finished' && e.stage === 'sub' && e.detail.via === 'workflow' && e.detail.status === 'review'));
  assert.ok(readAudit(kid.id).some((e) => e.event === 'returned' && e.detail.parentRun === id && e.detail.from === 'c2'));
  view = (await request(`/api/runs/${id}`)).data;
  assert.deepEqual(view.waitingForYou, ['sub']);
  assert.equal(view.childRuns.sub.approved, 2);
  // While the result is with the parent, the child's stages can't be sent back from the child.
  const locked = await request(`/api/runs/${kid.id}/stages/c2/rework`, 'POST');
  assert.equal(locked.status, 409);
  assert.match(locked.data.error, /This run's result went back to the run "Kinds run \d+"\. To change it, send back "Stage sub" there\./);
  assert.equal((await request(`/api/runs/${kid.id}`)).data.parentRun.locked, true);
  // Approved like any stage; the next stage builds on it.
  assert.equal((await request(`/api/runs/${id}/stages/sub/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${id}/stages/b/start`, 'POST')).status, 200);
  run = await runState(id, (r) => stageOf(r, 'b').status === 'review' && !stageOf(r, 'b').counting, 'b in review');
  assert.ok(store.conversations.get(stageOf(run, 'b').conversationId).pinned_files.includes(stageOf(run, 'sub').outputPath));
  // Sending the parent stage back sends the child's final stage back; the parent waits for the child again.
  const back = await request(`/api/runs/${id}/stages/sub/rework`, 'POST');
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(stageOf(back.data, 'sub').status, 'running');
  assert.equal(stageOf(back.data, 'b').status, 'rework', 'the stage after it goes back with it');
  let again = store.runs.get(kid.id);
  assert.equal(stageOf(again, 'c2').status, 'rework');
  assert.equal(stageOf(again, 'c1').status, 'approved');
  assert.doesNotMatch(fs.readFileSync(stageOf(again, 'c2').outputPath, 'utf8'), /^> Approved/);
  assert.ok(readAudit(kid.id).some((e) => e.event === 'sent-back' && e.stage === 'c2' && e.detail.parentRun === id));
  assert.ok(readAudit(id).some((e) => e.event === 'sent-back' && e.stage === 'sub'));
  assert.equal((await request(`/api/runs/${kid.id}`)).data.parentRun.locked, false);
  // Reworked in the child and approved again, it comes back for review.
  outputs.c2 = '# c2\n\nSecond version.\n';
  assert.equal((await request(`/api/runs/${kid.id}/stages/c2/start`, 'POST')).status, 200);
  await runState(kid.id, (r) => stageOf(r, 'c2').status === 'review' && !stageOf(r, 'c2').counting, 'c2 in review again');
  assert.equal((await request(`/api/runs/${kid.id}/stages/c2/approve`, 'POST', {})).status, 200);
  run = await runState(id, (r) => stageOf(r, 'sub').status === 'review', 'sub in review again');
  assert.equal(fs.readFileSync(stageOf(run, 'sub').outputPath, 'utf8'), '# c2\n\nSecond version.\n');
  assert.equal(stageOf(run, 'sub').childRunId, kid.id, 'the same child run');
  delete outputs.c2;
  const history = (await request(`/api/runs/${kid.id}/history`)).data;
  assert.ok(history.events.some((e) => e.text === 'Finished: its final output went back to the run it is part of'));
  assert.ok(history.events.some((e) => e.text === 'Sent back from the run it is part of'));
  const full = tool('lumen_get_run').run({ run: kid.id });
  assert.equal(full.partOfRun, `#/run/${id}`);
});

test('with autopilot the child run starts with it, runs to the end and hands back, and the parent carries on', async () => {
  const child = await newPipeline({ name: 'Auto child', stages: [stage('k1', { gate: false }), stage('k2', { gate: false, optional: true, when: { fact: 'wordCount', of: 'k1', op: '>', value: 100000 } })] });
  const parent = await newPipeline({ name: 'Auto parent', stages: [flow('sub', child.id, { gate: false }), stage('z', { gate: false })] });
  const made = await createRun(parent, { autopilot: true });
  const id = made.data.id;
  const run = await runState(id, (r) => stageOf(r, 'z').status === 'approved', 'the parent to finish');
  const kid = store.runs.get(stageOf(run, 'sub').childRunId);
  assert.equal(kid.autopilot.by, 'Reviewer');
  assert.deepEqual(kid.stages.map((s) => s.status), ['approved', 'skipped']);
  assert.equal(stageOf(run, 'sub').approvedAuto, true);
  assert.equal(stageOf(run, 'sub').childStageId, 'k1');
  assert.equal(fs.readFileSync(stageOf(run, 'sub').outputPath, 'utf8').split('\n').slice(-3).join('\n'), '# k1\n\nWritten by the test engine.\n'.split('\n').slice(-3).join('\n'));
  assert.equal(run.autopilotPaused, undefined);
});

test('a parent stage whose child run has gone needs a person, and running it again starts a new child run beside the old folder', async () => {
  const child = await newPipeline({ name: 'Lost child', stages: [stage('l1')] });
  const parent = await newPipeline({ name: 'Lost parent', stages: [flow('sub', child.id)] });
  const made = await createRun(parent);
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const first = stageOf(store.runs.get(id), 'sub').childRunId;
  // A child run with nothing approved yet doesn't hand anything back.
  const { returnToParent } = require('../lib/server/sub-workflows');
  await returnToParent(first);
  assert.equal(stageOf(store.runs.get(id), 'sub').status, 'running');
  fs.rmSync(path.join(process.env.LUMEN_DATA, 'runs', `${first}.json`));
  const view = (await request(`/api/runs/${id}`)).data;
  assert.equal(stageOf(view, 'sub').status, 'rework');
  assert.match(stageOf(view, 'sub').error, /The run of the other workflow is missing/);
  // When the run went missing is unknown, so the record marks the stage interrupted (Insights doesn't time it).
  assert.ok(readAudit(id).some((e) => e.event === 'finished' && e.stage === 'sub' && e.detail.error === 'missing run' && e.detail.interrupted === true));
  assert.ok((await request(`/api/runs/${id}/history`)).data.events.some((e) => e.text === 'Interrupted: the run of its workflow is missing'));
  const again = await request(`/api/runs/${id}/stages/sub/start`, 'POST');
  assert.equal(again.status, 200, JSON.stringify(again.data));
  const second = store.runs.get(stageOf(store.runs.get(id), 'sub').childRunId);
  assert.notEqual(second.id, first);
  assert.equal(path.basename(path.dirname(second.stages[0].outputPath)), 'sub-2');
});

// ------------------------------------------------------------------ Review fixes (set E2)

test('a child run whose stages were all ruled out hands back nothing: the parent stage goes back for rework with a reason', async () => {
  const child = await newPipeline({ name: 'UK only', inputs: [{ id: 'region', label: 'Region', choices: ['EU', 'UK'] }], stages: [stage('u1', { when: { input: 'region', is: ['UK'] } }), stage('u2', { when: { input: 'region', is: ['UK'] } })] });
  const parent = await newPipeline({ name: 'Regional', inputs: [{ id: 'region', label: 'Region', choices: ['EU', 'UK'] }], stages: [flow('sub', child.id)] });
  const made = await createRun(parent, { inputs: { region: 'EU' } });
  assert.equal((await request(`/api/runs/${made.data.id}/stages/sub/start`, 'POST')).status, 200);
  const run = await runState(made.data.id, (r) => stageOf(r, 'sub').status !== 'running', 'the parent stage to stop waiting');
  const kid = store.runs.get(stageOf(run, 'sub').childRunId);
  assert.deepEqual(kid.stages.map((s) => s.status), ['skipped', 'skipped']);
  assert.equal(stageOf(run, 'sub').status, 'rework');
  assert.equal(stageOf(run, 'sub').error, `"${kid.name}" finished without an output: every one of its stages was skipped.`);
  assert.ok(readAudit(run.id).some((e) => e.event === 'finished' && e.stage === 'sub' && e.detail.status === 'rework' && e.detail.childRun === kid.id));
});

test('a child run file that can\'t be read just now is not a missing run; a replaced child run no longer claims its parent', async () => {
  const child = await newPipeline({ name: 'Read child', stages: [stage('r1')] });
  const parent = await newPipeline({ name: 'Read parent', stages: [flow('sub', child.id)] });
  const made = await createRun(parent);
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const first = stageOf(store.runs.get(id), 'sub').childRunId;
  const file = path.join(process.env.LUMEN_DATA, 'runs', `${first}.json`);
  const saved = fs.readFileSync(file);
  fs.writeFileSync(file, '{ half written');
  assert.equal(stageOf((await request(`/api/runs/${id}`)).data, 'sub').status, 'running', 'a run file that is there is not a missing run');
  // Sending the stage back while the child's file can't be read is refused, not taken as a missing run.
  const inReview = store.runs.get(id);
  stageOf(inReview, 'sub').status = 'review';
  store.runs.save(inReview);
  const back = await request(`/api/runs/${id}/stages/sub/rework`, 'POST');
  assert.equal(back.status, 409);
  assert.match(back.data.error, /couldn't read the run of the other workflow just now/);
  fs.writeFileSync(file, saved);
  assert.equal(stageOf(store.runs.get(id), 'sub').status, 'review');
  assert.equal((await request(`/api/runs/${first}`)).data.parentRun.replaced, undefined);
  // The stage went back (as when an earlier stage was sent back) and was started again: a newer child run replaces it.
  const run = store.runs.get(id);
  stageOf(run, 'sub').status = 'rework';
  store.runs.save(run);
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const second = stageOf(store.runs.get(id), 'sub').childRunId;
  assert.notEqual(second, first);
  assert.equal((await request(`/api/runs/${first}`)).data.parentRun.replaced, true);
  assert.equal((await request(`/api/runs/${second}`)).data.parentRun.replaced, undefined);
  assert.match((await request(`/api/runs/${first}`)).data.parentRun.name, /^Kinds run \d+$/);
});

test('a person stage copies another stage\'s output without its stamp, refuses an output that leads outside the project, and says when Word holds it', async (t) => {
  const pipeline = await newPipeline({ name: 'Person fixes', stages: [person('p')] });
  const made = await createRun(pipeline);
  const id = made.data.id;
  const run = store.runs.get(id);
  const out = stageOf(run, 'p').outputPath;
  // An approved output from elsewhere carries "> Approved by …": that stamp isn't this stage's.
  write('approved-elsewhere.md', '> Approved by Someone on 2026-01-01T00:00:00.000Z\n\n# Elsewhere\n\nBody text.\n');
  const ok = await request(`/api/runs/${id}/stages/p/provide`, 'POST', { file: 'approved-elsewhere.md' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(fs.readFileSync(out, 'utf8'), '# Elsewhere\n\nBody text.\n');
  assert.equal((await request(`/api/runs/${id}/stages/p/rework`, 'POST')).status, 200);
  // Word holds the output (a read-only file stands in for it): a plain answer, not a failure.
  fs.chmodSync(out, 0o444);
  const busy = await request(`/api/runs/${id}/stages/p/provide`, 'POST', { note: 'Done.' });
  fs.chmodSync(out, 0o666);
  assert.equal(busy.status, 409, JSON.stringify(busy.data));
  assert.equal(busy.data.error, 'Close p.md in Word and try again.');
  assert.equal(stageOf(store.runs.get(id), 'p').status, 'rework');
  // An output that is a link leading out of the project folder is refused (writing would follow it).
  const outside = path.join(temp, 'outside.md');
  fs.writeFileSync(outside, 'outside\n');
  fs.rmSync(out);
  // A junction (no extra rights needed on Windows) to a folder outside the project, where the output should be.
  fs.symlinkSync(temp, out, 'junction');
  const junction = await request(`/api/runs/${id}/stages/p/provide`, 'POST', { note: 'Done.' });
  assert.equal(junction.status, 400);
  assert.match(junction.data.error, /leads outside your project folder/);
  fs.rmSync(out, { recursive: false, force: true });
  assert.ok(fs.existsSync(outside), 'removing the junction left the folder it pointed to');
  try { fs.symlinkSync(outside, out, 'file'); } catch (e) { t.diagnostic(`symbolic links need more rights here (${e.code}): skipped`); return; }
  const linked = await request(`/api/runs/${id}/stages/p/provide`, 'POST', { note: 'Done.' });
  assert.equal(linked.status, 400);
  assert.match(linked.data.error, /leads outside your project folder/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'outside\n');
  fs.rmSync(out);
});

// ------------------------------------------------------------------ Final review fixes

test('a stage waiting for its workflow\'s run goes back with a stage it builds on, and can stop waiting', async () => {
  const child = await newPipeline({ name: 'Waited child', stages: [stage('w1')] });
  const parent = await newPipeline({ name: 'Waiting parent', stages: [stage('a'), flow('sub', child.id)] });
  const made = await createRun(parent);
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/a/start`, 'POST')).status, 200);
  await runState(id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'a in review');
  assert.equal((await request(`/api/runs/${id}/stages/a/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const first = stageOf(store.runs.get(id), 'sub').childRunId;
  // The child runs automatically (as if its run had started with autopilot), so stopping it matters.
  const kid = store.runs.get(first);
  kid.autopilot = { by: 'Reviewer', at: Date.now() };
  store.runs.save(kid);
  // Sending back the stage it builds on is no longer blocked by the waiting stage: it goes back too.
  const back = await request(`/api/runs/${id}/stages/a/rework`, 'POST');
  assert.equal(back.status, 200, JSON.stringify(back.data));
  const sub = stageOf(back.data, 'sub');
  assert.deepEqual([sub.status, sub.childRunId, sub.unapprovedInputs], ['rework', first, true]);
  const sent = readAudit(id).findLast((e) => e.event === 'sent-back');
  assert.deepEqual([sent.stage, sent.detail.cascade, sent.detail.childRuns], ['a', ['sub'], { sub: first }]);
  let child1 = store.runs.get(first);
  assert.equal(child1.autopilotPaused.reason, `The run "${back.data.name}" no longer waits for this run`);
  assert.ok(readAudit(first).some((e) => e.event === 'released' && e.detail.parentRun === id && e.detail.parentStage === 'sub'));
  let view = (await request(`/api/runs/${first}`)).data;
  assert.deepEqual([view.parentRun.released, view.parentRun.replaced], [true, undefined]);
  assert.ok((await request(`/api/runs/${first}/history`)).data.events.some((e) => /no longer waits for this run/.test(e.text)));
  assert.equal((await request('/api/runs?summary=1')).data.find((r) => r.id === first).parentRun.released, true);
  // Run again: a new child run, and the first one shows as replaced.
  assert.equal((await request(`/api/runs/${id}/stages/a/start`, 'POST')).status, 200);
  await runState(id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'a in review again');
  assert.equal((await request(`/api/runs/${id}/stages/a/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const second = stageOf(store.runs.get(id), 'sub').childRunId;
  assert.notEqual(second, first);
  view = (await request(`/api/runs/${first}`)).data;
  assert.deepEqual([view.parentRun.released, view.parentRun.replaced], [undefined, true]);
  // "Stop waiting for this run": the stage goes back for rework and keeps the run it waited for.
  const stop = await request(`/api/runs/${id}/stages/sub/rework`, 'POST');
  assert.equal(stop.status, 200, JSON.stringify(stop.data));
  assert.deepEqual([stageOf(stop.data, 'sub').status, stageOf(stop.data, 'sub').childRunId], ['rework', second]);
  assert.equal(stageOf(stop.data, 'a').status, 'approved', 'the stages it builds on stay as they are');
  const stopped = readAudit(id).findLast((e) => e.event === 'sent-back');
  assert.deepEqual([stopped.stage, stopped.detail.from, stopped.detail.stopped, stopped.detail.childRun], ['sub', 'running', true, second]);
  assert.ok((await request(`/api/runs/${id}/history`)).data.events.some((e) => e.text === 'Stopped waiting for the run of its workflow'));
  assert.ok(readAudit(second).some((e) => e.event === 'released'));
  // The run it stopped waiting for no longer hands back, even once it is done.
  assert.equal((await request(`/api/runs/${second}/stages/w1/start`, 'POST')).status, 200);
  await runState(second, (r) => stageOf(r, 'w1').status === 'review' && !stageOf(r, 'w1').counting, 'w1 in review');
  assert.equal((await request(`/api/runs/${second}/stages/w1/approve`, 'POST', {})).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(stageOf(store.runs.get(id), 'sub').status, 'rework');
  assert.equal((await request(`/api/runs/${second}/stages/w1/rework`, 'POST')).status, 200, 'its result is not locked by the parent');
});

test('a send-back that Word blocks changes nothing, and a stage of another workflow goes back only after the parent\'s files', async (t) => {
  const child = await newPipeline({ name: 'Held child', stages: [stage('h1')] });
  const parent = await newPipeline({ name: 'Held parent', stages: [flow('sub', child.id), stage('b')] });
  const made = await createRun(parent);
  const id = made.data.id;
  assert.equal((await request(`/api/runs/${id}/stages/sub/start`, 'POST')).status, 200);
  const kidId = stageOf(store.runs.get(id), 'sub').childRunId;
  assert.equal((await request(`/api/runs/${kidId}/stages/h1/start`, 'POST')).status, 200);
  await runState(kidId, (r) => stageOf(r, 'h1').status === 'review' && !stageOf(r, 'h1').counting, 'h1 in review');
  assert.equal((await request(`/api/runs/${kidId}/stages/h1/approve`, 'POST', {})).status, 200);
  await runState(id, (r) => stageOf(r, 'sub').status === 'review' && !stageOf(r, 'sub').counting, 'sub in review');
  assert.equal((await request(`/api/runs/${id}/stages/sub/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${id}/stages/b/start`, 'POST')).status, 200);
  await runState(id, (r) => stageOf(r, 'b').status === 'review' && !stageOf(r, 'b').counting, 'b in review');
  assert.equal((await request(`/api/runs/${id}/stages/b/approve`, 'POST', {})).status, 200);
  const run = store.runs.get(id);
  const subText = fs.readFileSync(stageOf(run, 'sub').outputPath, 'utf8');
  // Word holds b's output (a read-only file stands in for it): a plain 409, and nothing changed anywhere.
  fs.chmodSync(stageOf(run, 'b').outputPath, 0o444);
  let held;
  try { held = await request(`/api/runs/${id}/stages/sub/rework`, 'POST'); } finally { fs.chmodSync(stageOf(run, 'b').outputPath, 0o666); }
  assert.equal(held.status, 409, JSON.stringify(held.data));
  assert.equal(held.data.error, 'Close b.md in Word and try again.');
  assert.equal(fs.readFileSync(stageOf(run, 'sub').outputPath, 'utf8'), subText, "the parent's output got its stamp back");
  assert.match(subText, /^> Approved by Reviewer/);
  assert.deepEqual(store.runs.get(id).stages.map((s) => s.status), ['approved', 'approved']);
  assert.equal(stageOf(store.runs.get(kidId), 'h1').status, 'approved', "the other workflow's run wasn't sent back");
  assert.equal(readAudit(kidId).filter((e) => e.event === 'sent-back').length, 0);
  // Once the file is free it goes through.
  const ok = await request(`/api/runs/${id}/stages/sub/rework`, 'POST');
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(stageOf(store.runs.get(kidId), 'h1').status, 'rework');
  // The run record isn't written through a link that leads out of the project folder.
  const record = path.join(path.dirname(stageOf(run, 'sub').outputPath), 'run-record.md');
  fs.symlinkSync(temp, record, 'junction');
  try {
    const refused = await request(`/api/runs/${id}/record`, 'POST');
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /lead outside your project folder/);
  } finally { fs.rmSync(record, { force: true }); }
  t.diagnostic('send-back with Word holding a later output checked');
});

test('one reset for every new attempt: a send-back forgets the last attempt, and keeps a reviewer\'s findings only on the stage sent back', () => {
  const lc = require('../lib/server/lifecycle');
  const defs = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const attempt = (id, status) => ({ id, status, outputPath: path.join(workspace, 'no-such-folder', `${id}.md`), conversationId: `chat-${id}`, round: 2, loopHistory: [{ at: 1 }], version: 3,
    error: 'old', approvedBy: 'Pat', approvedAt: 1, approvedAuto: true, decision: 'Go', decisionBy: 'Pat', decisionReason: 'why', gateOverride: { reason: 'x' }, gateUnchecked: true,
    facts: { values: {} }, factsUncounted: true, carriedFrom: { runId: 'old' }, provided: { how: 'note' }, childStageId: 'k', loopFeedback: { from: 'c', file: 'f.md' },
    checkSummary: 'Findings about the last output', gateConversationId: `check-${id}` });
  const run = { id: 'reset-run', workspace, stages: [attempt('a', 'approved'), attempt('b', 'review'), { id: 'c', status: 'pending' }] };
  const sent = lc.sendBack(run, defs, 'a');
  assert.equal(sent.error, undefined);
  assert.deepEqual(sent.cascade, ['b']);
  const kept = ['id', 'status', 'outputPath', 'conversationId', 'round', 'loopHistory', 'version', 'error'];
  const [a, b] = run.stages;
  assert.deepEqual(Object.keys(a).sort(), [...kept, 'loopFeedback'].sort(), 'the stage sent back keeps its findings');
  assert.deepEqual(Object.keys(b).sort(), [...kept, 'unapprovedInputs'].sort(), 'a stage that went back with it does not');
  assert.deepEqual([a.status, a.error, b.status, b.unapprovedInputs], ['rework', '', 'rework', true]);
  // The same reset is used by every new attempt.
  const s = attempt('x', 'rework');
  s.childRunId = 'child';
  lc.resetAttempt(s);
  assert.deepEqual(Object.keys(s).sort(), [...kept, 'childRunId'].sort());
  // A traceability check still running keeps its chat, so its end is recorded (Send back waits for it).
  const checking = { ...attempt('y', 'rework'), checkRunning: true };
  lc.resetAttempt(checking);
  assert.deepEqual([checking.checkRunning, checking.gateConversationId], [true, 'check-y']);
  // Starting a stage keeps a reviewer's findings until the new attempt reaches review.
  for (const [file, call] of [['lifecycle.js', 'resetAttempt(stage, { keepLoopFeedback: true })'], ['sub-workflows.js', 'lc.resetAttempt(stage)'], ['person-stages.js', 'lc.resetAttempt(stage)'], ['rebaseline.js', 'lc.resetAttempt(stage)']]) {
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'lib', 'server', file), 'utf8').includes(call), file);
  }
});
