// Intent 101: chats, workflow stages and scheduled runs that name a retired built-in agent run with the agent that took
// over its work (its instructions and skills), and the stored id is left as it was.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-retired-runtime-'));
const workspace = path.join(temp, 'project');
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
// A stand-in Microsoft Foundry engine; `foundryOn` says whether its project address is set up.
let foundryOn = false;
const foundryCalls = [];
const foundry = { id: 'foundry', models: [], supportsResume: true, usesReplay: false, agentOnly: true, configured: () => foundryOn,
  run: async (opts, emit) => { foundryCalls.push(opts); emit({ type: 'text', text: 'From Foundry' }); } };
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : id === 'foundry' ? foundry : originalGet(id));
const { RETIRED } = require('../lib/retired-agents');
// A pretend retired agent whose work Project Partner took over.
RETIRED['old-helper'] = { to: 'project-partner', since: 'test', kind: 'merged', name: 'Old Helper' };
const server = require('../server');
const store = require('../lib/store');
let base;

const request = async (url, method = 'GET', body) => {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};
test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', access: 'read' });
});
test.after(async () => {
  delete RETIRED['old-helper'];
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

const partner = () => store.assistants.get('project-partner');
const usedPartner = (opts) => opts.systemPrompt.includes(partner().instructions) && JSON.stringify(opts.tools).includes('read_transcript');

test('an old chat with a retired agent runs with the agent that took over, and keeps its stored id', async () => {
  const conv = store.conversations.create({ assistantId: 'old-helper', workspace, access: 'read' });
  calls.length = 0;
  const r = await request('/api/chat', 'POST', { conversationId: conv.id, message: 'What changed this week?' });
  assert.equal(r.status, 200, r.text);
  assert.equal(calls.length, 1);
  assert.ok(usedPartner(calls[0]), 'Project Partner\'s instructions and skills');
  assert.equal(store.conversations.get(conv.id).assistantId, 'old-helper');
});

test('a scheduled-style new chat naming a retired agent runs with its replacement', async () => {
  calls.length = 0;
  const r = await request('/api/chat', 'POST', { assistantId: 'old-helper', message: 'Weekly check', workspace });
  assert.equal(r.status, 200, r.text);
  assert.ok(usedPartner(calls[0]));
});

test('the status lists retired ids with their old name and where their work went', async () => {
  const s = (await request('/api/status?fast=1')).data;
  assert.deepEqual(s.retiredAgents['old-helper'], { name: 'Old Helper', to: 'project-partner' });
  assert.deepEqual(s.retiredNotice, []);
  assert.equal((await request('/api/retired-notice', 'DELETE')).status, 200);
});

test('a workflow stage naming a retired agent can be saved and runs with its replacement', async () => {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const created = await request('/api/pipelines', 'POST', { name: 'Old workflow', stages: [{ id: 'one', name: 'One', assistantId: 'old-helper', output: 'one.md', prompt: 'Write it from {{sources}}' }] });
  assert.equal(created.status, 200, created.text);
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: 'Old run', workspace, sources: [source] })).data;
  calls.length = 0;
  const started = await request(`/api/runs/${run.id}/stages/one/start`, 'POST', {});
  assert.equal(started.status, 200, started.text);
  for (let i = 0; i < 100 && !calls.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(calls.length && usedPartner(calls[0]));
});

// ---- Contoso agents while Microsoft Foundry isn't set up (plan 32, Q3)

const lines = (text) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('without Foundry, a Contoso chat is answered by its regular twin, says so, and keeps its agent', async () => {
  foundryOn = false;
  const conv = store.conversations.create({ assistantId: 'contoso-schedule-variance', workspace, access: 'read' });
  calls.length = 0; foundryCalls.length = 0;
  const r = await request('/api/chat', 'POST', { conversationId: conv.id, message: 'How far behind are we?' });
  assert.equal(r.status, 200, r.text);
  assert.equal(foundryCalls.length, 0);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].systemPrompt.includes(store.assistants.get('schedule-analyst').instructions), "Schedule Analyst's instructions");
  assert.deepEqual(lines(r.text).find((e) => e.type === 'fallback'), { type: 'fallback', from: 'Schedule Variance (Contoso)', to: 'Schedule Analyst' });
  const saved = store.conversations.get(conv.id);
  assert.equal(saved.assistantId, 'contoso-schedule-variance');
  assert.deepEqual(saved.messages.at(-1).fallback, { from: 'Schedule Variance (Contoso)', to: 'Schedule Analyst' });
});

test('a fallback named before a merge lands on the merged agent', async () => {
  foundryOn = false;
  const conv = store.conversations.create({ assistantId: 'contoso-integrated-plan-qa', workspace, access: 'read' });
  calls.length = 0;
  const r = await request('/api/chat', 'POST', { conversationId: conv.id, message: 'What is late?' });
  assert.equal(r.status, 200, r.text);
  assert.equal(store.assistants.get('contoso-integrated-plan-qa').foundry.fallback, 'ask-the-plan');
  assert.ok(calls[0].systemPrompt.includes(store.assistants.get('schedule-analyst').instructions));
});

test('with Foundry set up, the Contoso agent runs in Foundry as before', async () => {
  foundryOn = true;
  try {
    const conv = store.conversations.create({ assistantId: 'contoso-schedule-variance', workspace, access: 'read' });
    calls.length = 0; foundryCalls.length = 0;
    const r = await request('/api/chat', 'POST', { conversationId: conv.id, message: 'How far behind are we?' });
    assert.equal(r.status, 200, r.text);
    assert.equal(calls.length, 0);
    assert.equal(foundryCalls.length, 1);
    assert.equal(foundryCalls[0].assistant.id, 'contoso-schedule-variance');
    assert.equal(lines(r.text).some((e) => e.type === 'fallback'), false);
    assert.equal(store.conversations.get(conv.id).messages.at(-1).fallback, undefined);
  } finally { foundryOn = false; }
});

test('without Foundry, a workflow stage naming a Contoso agent falls back and the run record says so', async () => {
  foundryOn = false;
  const source = path.join(workspace, 'plan.md');
  fs.writeFileSync(source, '# Plan');
  const created = await request('/api/pipelines', 'POST', { name: 'Contoso workflow', stages: [{ id: 'variance', name: 'Variance', assistantId: 'contoso-schedule-variance', output: 'variance.md', prompt: 'Report the variance from {{sources}}' }] });
  assert.equal(created.status, 200, created.text);
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: 'Contoso run', workspace, sources: [source] })).data;
  calls.length = 0;
  assert.equal((await request(`/api/runs/${run.id}/stages/variance/start`, 'POST', {})).status, 200);
  let record = '';
  for (let i = 0; i < 200; i++) {
    const r = store.runs.get(run.id);
    if (r.stages[0].status === 'review') { record = fs.readFileSync(path.join(store.DATA, 'runs', `${run.id}.audit.jsonl`), 'utf8'); break; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(calls[0].systemPrompt.includes(store.assistants.get('schedule-analyst').instructions));
  const event = record.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === 'fallback');
  assert.ok(event, 'the run record has the fallback');
  assert.equal(event.stage, 'variance');
  assert.match(require('../lib/server/run-record').describeEvent(event), /Microsoft Foundry isn't set up, so Schedule Analyst answered instead of Schedule Variance \(Contoso\)/);
});

test('without Foundry, an approval for a Contoso agent is refused, not recorded and not sent to the twin', async () => {
  foundryOn = false;
  const approvals = require('../lib/foundry/approvals');
  const conv = store.conversations.create({ assistantId: 'contoso-schedule-variance', workspace, access: 'read' });
  const id = `${approvals.PREFIX}0001`;
  fs.mkdirSync(path.join(process.env.LUMEN_DATA, 'foundry-pending', conv.id), { recursive: true });
  approvals.save({ id, conversationId: conv.id, status: 'pending', agent: 'x', value: { summary: 'Publish it' }, createdAt: Date.now() });
  for (const method of ['POST', 'DELETE']) {
    const r = await request(`/api/chat/${conv.id}/approvals/${id}`, method);
    assert.equal(r.status, 409, r.text);
    assert.match(r.data.error, /project address in Settings/);
  }
  assert.equal(approvals.load(conv.id, id).status, 'pending');
  calls.length = 0;
  const r = await request('/api/chat', 'POST', { conversationId: conv.id, message: 'Approved: Publish it', foundryApproval: { id, approve: true } });
  assert.match(r.text, /project address in Settings/);
  assert.equal(calls.length, 0);
  assert.equal(store.conversations.get(conv.id).messages.length, 0);
});

test('a workflow naming an agent that does not exist is refused, and a stage whose agent was deleted does not start', async () => {
  const stage = (assistantId) => ({ id: 'one', name: 'One', assistantId, output: 'one.md', prompt: 'Write it from {{sources}}' });
  const bad = await request('/api/pipelines', 'POST', { name: 'Typo', stages: [stage('no-such-agent')] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Choose an available agent for "One"/);
  const source = path.join(workspace, 'mine.md');
  fs.writeFileSync(source, '# Mine');
  store.assistants.upsert({ id: 'my-helper', name: 'My Helper', instructions: 'Help' });
  const created = await request('/api/pipelines', 'POST', { name: 'Mine', stages: [stage('my-helper')] });
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: 'Mine run', workspace, sources: [source] })).data;
  store.assistants.remove('my-helper');
  const started = await request(`/api/runs/${run.id}/stages/one/start`, 'POST', {});
  assert.equal(started.status, 400, started.text);
  assert.match(started.data.error, /stage assistant is missing/);
});

test('Insights names a retired agent, and says deleted only for one the person deleted', async () => {
  for (const assistantId of ['old-helper', 'gone-agent']) {
    const c = store.conversations.create({ assistantId, workspace, access: 'read' });
    c.messages = [{ id: 'u', role: 'user', content: 'Q' }, { id: 'a', role: 'assistant', content: 'A' }];
    store.conversations.save(c);
  }
  const rows = require('../lib/server/insights').insights().assistants;
  assert.equal(rows.find((r) => r.id === 'old-helper').name, 'Old Helper');
  assert.equal(rows.find((r) => r.id === 'gone-agent').name, 'Deleted assistant');
});
