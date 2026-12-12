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
    const id = /^Write (\S+)/.exec(opts.prompt)?.[1];
    if (id) prompts.push({ id, prompt: opts.prompt });
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), outputs[id] ?? `# ${id}\n\nWritten by the test engine.\n`);
    emit({ type: 'text', text: 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : originalGet(id));
const server = require('../server');
const store = require('../lib/store');
const { readAudit } = require('../lib/server/run-audit');
const { cleanRunInputs, fillInputs, unknownPlaceholders, validateInputDefs } = require('../lib/server/run-inputs');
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
