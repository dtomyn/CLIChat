const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-pipeline-editor-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const calls = [];
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    calls.push(opts);
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), '# Test output\n');
    emit({ type: 'text', text: 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => id === 'fake' ? fake : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, {
    method,
    headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: JSON.parse(await res.text()) };
}

async function runState(id, predicate) {
  for (let i = 0; i < 100; i++) {
    const { data } = await request(`/api/runs/${id}`);
    if (predicate(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for run');
}

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Reviewer' });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('workflows can be created, customized and removed without changing existing runs', async () => {
  const source = path.join(workspace, 'requirements.md');
  fs.writeFileSync(source, '# Requirements');
  const definition = {
    name: 'Snapshot workflow',
    emoji: '🧪',
    gateCheck: null,
    stages: [
      { id: 'review', name: 'Review requirements', assistantId: 'requirements-refiner', output: '01-review.md', prompt: 'Original snapshot prompt {{sources}}' },
      { id: 'optional', name: 'Optional detail', assistantId: 'requirements-refiner', output: '02-optional.md', prompt: 'Create a detail from {{prev}}', optional: true },
    ],
  };
  const createdPipeline = await request('/api/pipelines', 'POST', definition);
  assert.equal(createdPipeline.status, 200);
  assert.notEqual(createdPipeline.data.id, 'aidlc');
  assert.equal((await request('/api/pipelines', 'POST', { ...definition, stages: [{ ...definition.stages[0], output: '../outside.md' }] })).status, 400);

  const run = await request('/api/runs', 'POST', { pipelineId: createdPipeline.data.id, name: 'Snapshot run', workspace, sources: [source] });
  assert.equal(run.status, 200);
  const changedDefinition = {
    ...definition,
    name: 'Changed workflow',
    stages: definition.stages.map((stage, i) => i ? stage : { ...stage, prompt: 'Changed after run {{sources}}' }),
  };
  assert.equal((await request(`/api/pipelines/${createdPipeline.data.id}`, 'PUT', changedDefinition)).status, 200);

  assert.equal((await request(`/api/runs/${run.data.id}/stages/review/start`, 'POST', {})).status, 200);
  const review = await runState(run.data.id, (r) => r.stages[0].status === 'review');
  assert.equal(review.pipelineDefinition.name, 'Snapshot workflow');
  assert.match(calls.at(-1).prompt, /Original snapshot prompt/);
  assert.equal((await request(`/api/runs/${run.data.id}/stages/review/approve`, 'POST', {})).status, 200);

  assert.equal((await request(`/api/runs/${run.data.id}/stages/optional/skip`, 'POST', {})).data.stages[1].status, 'skipped');
  assert.equal((await request(`/api/runs/${run.data.id}/stages/optional/include`, 'POST', {})).data.stages[1].status, 'pending');
  assert.equal((await request(`/api/pipelines/${createdPipeline.data.id}`, 'DELETE')).status, 200);
  assert.equal((await request(`/api/runs/${run.data.id}`)).data.pipelineDefinition.name, 'Snapshot workflow');
  assert.equal((await request(`/api/runs/${run.data.id}/stages/optional/start`, 'POST', {})).status, 200);
  await runState(run.data.id, (r) => r.stages[1].status === 'review');
});

test('stages can fan out to run side by side and fan back in', async () => {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const stage = (id, extra = {}) => ({ id, name: id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
  const bad = { name: 'Bad', stages: [stage('a', { after: ['b'] }), stage('b')] };
  assert.equal((await request('/api/pipelines', 'POST', bad)).status, 400);
  const created = await request('/api/pipelines', 'POST', { name: 'Diamond', stages: [stage('a'), stage('b'), stage('c', { after: ['a'] }), stage('d', { after: ['b', 'c'] })] });
  assert.equal(created.status, 200);
  assert.equal(created.data.stages[1].after, undefined);
  assert.deepEqual(created.data.stages[3].after, ['b', 'c']);
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: 'Diamond run', workspace, sources: [source] })).data;
  const go = async (id, op) => (await request(`/api/runs/${run.id}/stages/${id}/${op}`, 'POST', {})).status;
  const status = (r, id) => r.stages.find((s) => s.id === id).status;

  assert.equal(await go('a', 'start'), 200);
  await runState(run.id, (r) => status(r, 'a') === 'review');
  assert.equal(await go('a', 'approve'), 200);
  assert.equal(await go('b', 'start'), 200);
  assert.equal(await go('c', 'start'), 200);
  await runState(run.id, (r) => status(r, 'b') === 'review' && status(r, 'c') === 'review');
  assert.equal(await go('d', 'start'), 409);
  assert.equal(await go('b', 'approve'), 200);
  assert.equal(await go('c', 'approve'), 200);
  assert.equal(await go('d', 'start'), 200);
  await runState(run.id, (r) => status(r, 'd') === 'review');
  const prompt = calls.at(-1).prompt;
  assert.match(prompt, /b\.md/);
  assert.match(prompt, /c\.md/);

  // Sending c back reworks d (which uses it) but not b (a sibling branch).
  assert.equal(await go('c', 'rework'), 200);
  const after = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(status(after, 'd'), 'rework');
  assert.equal(status(after, 'b'), 'approved');
});

test('removing a workflow\'s run settings and ID pattern sticks', async () => {
  const stage = { id: 'a', name: 'A', assistantId: 'lumen', output: 'a.md', prompt: 'Plan {{input.release}}' };
  const definition = { name: 'Settings removed', emoji: '', inputs: [{ id: 'release', label: 'Release', required: true }], idPattern: 'REQ-\\d+', stages: [stage] };
  const created = await request('/api/pipelines', 'POST', definition);
  assert.equal(created.status, 200);
  assert.equal(created.data.inputs.length, 1);
  const saved = await request(`/api/pipelines/${created.data.id}`, 'PUT', { ...definition, inputs: [], idPattern: '', stages: [{ ...stage, prompt: 'Plan it' }] });
  assert.equal(saved.status, 200);
  const stored = store.pipelines.get(created.data.id);
  assert.equal(stored.inputs, undefined);
  assert.equal(stored.idPattern, undefined);
  assert.equal(saved.data.inputs, undefined);
});

test('a workflow that a stage of an unfinished run still runs cannot be deleted', async () => {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const child = await request('/api/pipelines', 'POST', { name: 'Child flow', emoji: '', stages: [{ id: 'c', name: 'C', assistantId: 'lumen', output: 'c.md', prompt: 'Write c' }] });
  assert.equal(child.status, 200);
  const parent = await request('/api/pipelines', 'POST', { name: 'Parent flow', emoji: '', stages: [{ id: 'sub', name: 'Sub', kind: 'workflow', pipelineId: child.data.id, output: 'sub.md' }] });
  assert.equal(parent.status, 200);
  const run = await request('/api/runs', 'POST', { pipelineId: parent.data.id, name: 'Parent run', workspace, sources: [source] });
  assert.equal(run.status, 200);
  // The saved parent no longer runs the child, but the run keeps the workflow as it was when it started.
  assert.equal((await request(`/api/pipelines/${parent.data.id}`, 'DELETE')).status, 200);
  const refused = await request(`/api/pipelines/${child.data.id}`, 'DELETE');
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /The run "Parent run" still uses this workflow/);
  assert.ok(store.pipelines.get(child.data.id));
});

// Intent 77: opening a workflow in the editor and saving it without changes writes the same record. The editor reads
// every field back whether or not its section is open (e2e/workflow-stage-kinds.spec.js checks the page); this checks the
// server half for the six built-in workflows: what GET /api/pipelines gives, PUT back as it is, is stored unchanged.
test('the six built-in workflows saved back unchanged keep the same record', async () => {
  const norm = (v) => (Array.isArray(v) ? v.map(norm) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).filter((k) => !['updatedAt', 'builtin'].includes(k) && !(k === 'gateCheck' && v[k] == null)).sort().map((k) => [k, norm(v[k])])) : v);
  const builtins = (await request('/api/pipelines')).data.filter((p) => p.builtin);
  assert.deepEqual(builtins.map((p) => p.id).sort(), ['aidlc', 'architecture', 'change-training', 'change-triage', 'data-mapping', 'release']);
  for (const p of builtins) {
    const { builtin, ...body } = p;
    assert.equal((await request(`/api/pipelines/${p.id}`, 'PUT', body)).status, 200, p.id);
    const after = (await request('/api/pipelines')).data.find((x) => x.id === p.id);
    assert.deepEqual(norm(after), norm(p), p.id);
  }
});

// "Draft it" (intent 77): the engine's answer is checked the way a saved workflow is, and nothing is saved.
const { checkDraft, UNUSABLE } = require('../lib/server/pipeline-draft');
const draftStage = (name, agent, instructions) => ({ name, agent, instructions });

test('a drafted workflow runs its stages one after another, with agents this install has and a person approving each', () => {
  const raw = `Here it is:\n${JSON.stringify({ name: 'Vendor onboarding', emoji: '🤝', stages: [
    draftStage('Gather requirements', 'requirements-refiner', 'List the requirements in {{sources}}.'),
    draftStage('Security review', 'no-such-agent', 'Review the requirements for {{input.region}} risks.'),
    { name: 'Write stories', agent: 'story-writer', instructions: 'Turn {{prev}} into stories.', approves: false, when: { stage: 'stage-1', is: ['x'] }, after: [] },
  ] })}\nDone.`;
  const d = checkDraft(raw);
  assert.equal(d.name, 'Vendor onboarding');
  assert.equal(d.emoji, '🤝');
  assert.equal(d.id, undefined);
  assert.deepEqual(d.stages.map((s) => s.assistantId), ['requirements-refiner', 'lumen', 'story-writer']);
  assert.deepEqual(d.stages.map((s) => s.output), ['01-gather-requirements.md', '02-security-review.md', '03-write-stories.md']);
  // The stage that names no earlier output gets it; a run-setting placeholder (no run settings are drafted) is plain text.
  assert.equal(d.stages[1].prompt, 'From {{prev}}: Review the requirements for region risks.');
  for (const s of d.stages) {
    for (const key of ['after', 'when', 'gate', 'choices', 'loops', 'requires', 'optional']) assert.equal(s[key], undefined, `${s.name} ${key}`);
  }
  assert.equal(d.gateCheck, null);
  assert.equal(d.inputs, undefined);
});

test('a draft that is not JSON, or has too few or too many stages, is refused in plain words', () => {
  const stages = (n) => Array.from({ length: n }, (_, i) => draftStage(`Stage ${i + 1}`, 'lumen', 'Do it from {{prev}} {{sources}}.'));
  assert.throws(() => checkDraft('Test chat'), { message: UNUSABLE });
  assert.throws(() => checkDraft('{"name": "Broken", "stages": [}'), { message: UNUSABLE });
  assert.throws(() => checkDraft(JSON.stringify({ name: 'One', stages: stages(1) })), { message: UNUSABLE });
  assert.throws(() => checkDraft(JSON.stringify({ name: 'Nine', stages: stages(9) })), { message: UNUSABLE });
  assert.throws(() => checkDraft(JSON.stringify({ name: 'Odd', stages: [null, 'x'] })), { message: UNUSABLE });
  assert.equal(checkDraft(JSON.stringify({ name: 'Eight', stages: stages(8) })).stages.length, 8);
  assert.equal(UNUSABLE, "Lumen couldn't draft that. Describe it differently, or add the stages yourself.");
});

test('POST /api/pipelines/draft returns a draft from the engine and saves nothing', async () => {
  const saved = (await request('/api/pipelines')).data.length;
  const prompts = [];
  fake.complete = async ({ prompt }) => { prompts.push(prompt); return JSON.stringify({ name: 'Two step', emoji: '✅', stages: [draftStage('Draft', 'lumen', 'Draft from {{sources}}.'), draftStage('Check', 'unknown', 'Check {{prev}}.')] }); };
  try {
    const ok = await request('/api/pipelines/draft', 'POST', { description: 'Draft a memo, then check it' });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.stages.map((s) => s.assistantId), ['lumen', 'lumen']);
    assert.match(prompts[0], /Draft a memo, then check it/);
    assert.match(prompts[0], /"requirements-refiner" = /);
    assert.equal((await request('/api/pipelines')).data.length, saved);
    // An engine that isn't working, or a reply with nothing usable, gets the same plain message.
    fake.complete = async () => { throw new Error('not signed in'); };
    const broken = await request('/api/pipelines/draft', 'POST', { description: 'Anything' });
    assert.equal(broken.status, 400);
    assert.equal(broken.data.error, UNUSABLE);
    fake.complete = async () => 'Test chat';
    assert.equal((await request('/api/pipelines/draft', 'POST', { description: 'Anything' })).data.error, UNUSABLE);
    assert.equal((await request('/api/pipelines/draft', 'POST', { description: '  ' })).status, 400);
  } finally { fake.complete = async () => 'Test chat'; }
});
