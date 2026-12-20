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
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : originalGet(id));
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
