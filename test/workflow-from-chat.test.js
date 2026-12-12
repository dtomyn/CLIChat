// Start and follow workflows from chat (plan 27): the Lumen guide reports on lifecycle runs and proposes starting a run
// or a stage; nothing is created or started until a person clicks Apply, and no tool can approve, decide, send back,
// skip or override.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-workflow-chat-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const stageTurns = []; // the tools each stage's turn was given
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    const id = /^Write (\S+) from/.exec(opts.prompt)?.[1];
    if (id) stageTurns.push({ id, lumen: opts.tools?.servers?.lumen, allow: opts.tools?.allow || [] });
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), `# ${id}\n\nWritten by the test engine.\n`);
    emit({ type: 'text', text: 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : originalGet(id));
const server = require('../server');
const store = require('../lib/store');
const { TOOLS, PROPOSAL_TOOLS } = require('../tools/lumen-mcp');
const tool = (name) => TOOLS.find((t) => t.name === name);
let base;
let conv;
let pipeline;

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
const pendingId = (text) => /\{"pending": "(lp-[0-9a-f-]{36})"\}/.exec(text)?.[1];
const stageOf = (run, id) => run.stages.find((s) => s.id === id);

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Reviewer' });
  fs.writeFileSync(path.join(workspace, 'brief.md'), '# Brief');
  fs.writeFileSync(path.join(workspace, 'notes.md'), '# Notes');
  pipeline = (await request('/api/pipelines', 'POST', { name: 'Payments flow', stages: [stage('a'), stage('b', { gate: false })] })).data;
  conv = store.conversations.create({ assistantId: 'lumen', workspace });
  process.env.LUMEN_CONVERSATION_ID = conv.id;
  process.env.LUMEN_WORKSPACE = workspace;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('no tool can approve, decide, send back, skip or override', () => {
  const names = TOOLS.map((t) => t.name);
  for (const name of names) assert.doesNotMatch(name, /approve|decide|decision|send.?back|rework|skip|override|include/i, name);
  for (const t of TOOLS) assert.equal('override' in (t.inputSchema.properties || {}), false, `${t.name} has no override`);
  assert.deepEqual(PROPOSAL_TOOLS.map((t) => t.name), ['lumen_propose_run', 'lumen_start_stage']);
  assert.ok(names.includes('lumen_list_runs') && names.includes('lumen_get_run'));
  // The tool server hides the proposal tools when told to (read-only chats and scheduled checks).
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n';
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'lumen-mcp.js')], { input, env: { ...process.env, LUMEN_NO_PROPOSALS: '1' }, encoding: 'utf8' });
  const listed = JSON.parse(r.stdout.trim().split('\n')[0]).result.tools.map((t) => t.name);
  assert.equal(listed.some((n) => /propose|start_stage/.test(n)), false);
  assert.ok(listed.includes('lumen_get_run'));
});

test('proposals are offered with edit access only, and never in scheduled runs', () => {
  const skills = require('../lib/skills');
  const guide = skills.resolve([skills.GUIDE]);
  const edit = skills.toolConfig(guide, 'edit', workspace, { dataDir: store.DATA, conversationId: conv.id });
  assert.ok(edit.allow.some((t) => t.tool === 'lumen_propose_run'));
  assert.ok(edit.allow.some((t) => t.tool === 'lumen_start_stage'));
  assert.equal(edit.servers.lumen.env.LUMEN_CONVERSATION_ID, conv.id);
  assert.equal(edit.servers.lumen.env.LUMEN_WORKSPACE, workspace);
  assert.equal(edit.servers.lumen.env.LUMEN_NO_PROPOSALS, '0');
  const read = skills.toolConfig(guide, 'read', workspace, { dataDir: store.DATA, conversationId: conv.id });
  assert.equal(read.allow.some((t) => /propose|start_stage/.test(t.tool)), false);
  assert.equal(read.servers.lumen.env.LUMEN_NO_PROPOSALS, '1');
  const scheduled = skills.toolConfig(guide, 'edit', workspace, { dataDir: store.DATA, conversationId: conv.id, scheduled: true });
  assert.equal(scheduled.allow.some((t) => /propose|start_stage/.test(t.tool)), false);
  assert.equal(scheduled.servers.lumen.env.LUMEN_NO_PROPOSALS, '1');
  assert.ok(scheduled.allow.some((t) => t.tool === 'lumen_list_runs'));
  // The result's pending id turns into an Approve card only for the proposal tools.
  const { pendingChangeSet, proposalTool, lumenLabel } = require('../lib/tool-labels');
  assert.equal(pendingChangeSet('x\n{"pending": "lp-0e4e1a52-3f2b-4c1e-9d6a-1234567890ab"}'), 'lp-0e4e1a52-3f2b-4c1e-9d6a-1234567890ab');
  assert.equal(proposalTool('lumen', 'lumen_propose_run'), true);
  assert.equal(proposalTool('lumen', 'lumen_get_run'), false);
  assert.equal(proposalTool('ado', 'ado_propose_links'), true);
  assert.match(lumenLabel('lumen_list_runs', {}).label, /Checking lifecycle runs/);
  assert.match(lumenLabel('lumen_propose_run', {}).label, /Preparing a new run/);
});

test('proposing a run checks the workflow, name and files, and creates nothing until Apply', async () => {
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Nope', name: 'X', sources: ['brief.md'] }), /No workflow called "Nope"/);
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Payments flow', name: 'X', sources: ['missing.md'] }), /Can't find "missing.md"/);
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Payments flow', name: '...', sources: ['brief.md'] }), /Give the run a name/);
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Payments flow', name: 'X', sources: ['../outside.md'] }), /Can't find/);
  fs.mkdirSync(path.join(workspace, 'Lifecycle', 'Taken'), { recursive: true });
  assert.throws(() => tool('lumen_propose_run').run({ workflow: 'Payments flow', name: 'Taken', sources: ['brief.md'] }), /already exists/);

  const before = store.runs.list().length;
  const text = tool('lumen_propose_run').run({ workflow: 'payments flow', name: 'Payments: March?', sources: ['brief.md', 'notes.md'], reason: 'Asked in chat' });
  const id = pendingId(text);
  assert.ok(id, text);
  assert.match(text, /click Apply/);
  assert.equal(store.runs.list().length, before, 'nothing is created by the proposal');
  assert.equal(fs.existsSync(path.join(workspace, 'Lifecycle', 'Payments March')), false);

  const cards = (await request(`/api/chat/${conv.id}/approvals`)).data;
  const card = cards.find((c) => c.id === id);
  assert.equal(card.source, 'lumen');
  assert.equal(card.status, 'pending');
  assert.equal(card.request, undefined, 'the card is drawn from what is shown, not the raw request');
  assert.ok(card.rows.some((r) => r.field === 'Run name' && r.after === 'Payments March'));
  assert.ok(card.rows.some((r) => r.field === 'Source files' && r.after === 'brief.md, notes.md'));
  // "Apply all" is for Azure DevOps changes only.
  assert.deepEqual((await request(`/api/chat/${conv.id}/approvals/apply-all`, 'POST', { ids: [id] })).data, []);
  assert.equal(store.runs.list().length, before);

  const applied = await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST');
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.status, 'applied');
  const run = store.runs.get(applied.data.result.runId);
  assert.equal(run.name, 'Payments March');
  assert.equal(run.pipelineId, pipeline.id);
  assert.deepEqual(run.sources, [path.join(workspace, 'brief.md'), path.join(workspace, 'notes.md')]);
  assert.equal(run.autopilot, undefined);
  assert.deepEqual(applied.data.result.links, [{ label: 'Open the run', url: `#/run/${run.id}` }]);
  assert.equal(stageOf(run, 'a').status, 'pending', 'without autopilot nothing starts');
  assert.match(store.conversations.get(conv.id).adoNotes.at(-1).text, /Created the run "Payments March"/);
  // Applying twice does nothing more.
  assert.equal((await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST')).status, 409);
  assert.equal(store.runs.list().length, before + 1);
});

test('a discarded proposal creates nothing', async () => {
  const before = store.runs.list().length;
  const id = pendingId(tool('lumen_propose_run').run({ workflow: pipeline.id, name: 'Not wanted', sources: ['brief.md'] }));
  const r = await request(`/api/chat/${conv.id}/approvals/${id}`, 'DELETE');
  assert.equal(r.data.status, 'discarded');
  assert.equal(store.runs.list().length, before);
  assert.match(store.conversations.get(conv.id).adoNotes.at(-1).text, /discarded/);
});

test('a run proposed with autopilot runs automatically once applied, in the name of the person who applied it', async () => {
  const id = pendingId(tool('lumen_propose_run').run({ workflow: pipeline.id, name: 'Auto from chat', sources: ['brief.md'], autopilot: true }));
  const applied = await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST');
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  const run = await runState(applied.data.result.runId, (r) => stageOf(r, 'a').status === 'review', 'stage a in review');
  assert.equal(run.autopilot.by, 'Reviewer');
  assert.match(applied.data.result.message, /runs automatically until a gate/);
});

test('the run tools report statuses, approvers, decisions and what waits for a person', async () => {
  const run = store.runs.list().find((r) => r.name === 'Payments March');
  assert.equal((await request(`/api/runs/${run.id}/stages/a/start`, 'POST')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'a').status === 'review', 'stage a in review');
  const row = tool('lumen_list_runs').run({ query: 'payments march' }).find((r) => r.id === run.id);
  assert.deepEqual(row.waitingForYou, ['Stage a']);
  assert.equal(row.link, `#/run/${run.id}`);
  assert.equal(row.stages[0].status, 'ready for review');
  assert.equal(row.stages[1].status, 'waiting for earlier stages');

  assert.equal((await request(`/api/runs/${run.id}/stages/a/approve`, 'POST', {})).status, 200);
  const full = tool('lumen_get_run').run({ run: 'Payments March' });
  assert.equal(full.stages[0].status, 'approved');
  assert.equal(full.stages[0].approvedBy, 'Reviewer');
  assert.equal(full.stages[0].output, 'Lifecycle/Payments March/a.md');
  assert.equal(full.stages[1].status, 'ready to start');
  assert.equal(full.stages[1].needsPersonsApproval, false);
  assert.match(full.note, /run page/);
  assert.throws(() => tool('lumen_get_run').run({ run: 'No such run' }), /No lifecycle run called/);
});

test('starting a stage from chat is a proposal, never past an approval gate', async () => {
  const id = pendingId(tool('lumen_propose_run').run({ workflow: pipeline.id, name: 'Gated', sources: ['brief.md'] }));
  const runId = (await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST')).data.result.runId;
  // b starts after a, which is not approved: the tool refuses and says who needs to act.
  assert.throws(() => tool('lumen_start_stage').run({ run: 'Gated', stage: 'Stage b' }), /not approved yet.*run page/s);
  const pa = pendingId(tool('lumen_start_stage').run({ run: runId, stage: 'a' }));
  assert.ok(pa);
  assert.equal(stageOf(store.runs.get(runId), 'a').status, 'pending', 'nothing starts until Apply');
  assert.equal((await request(`/api/chat/${conv.id}/approvals/${pa}`, 'POST')).data.status, 'applied');
  await runState(runId, (r) => stageOf(r, 'a').status === 'review', 'stage a in review');
  assert.throws(() => tool('lumen_start_stage').run({ run: runId, stage: 'a' }), /can't be started now/);

  // Approve a, propose b, then send a back before Apply: Apply refuses (no override) and the proposal stays pending.
  assert.equal((await request(`/api/runs/${runId}/stages/a/approve`, 'POST', {})).status, 200);
  const pb = pendingId(tool('lumen_start_stage').run({ run: runId, stage: 'b' }));
  assert.equal((await request(`/api/runs/${runId}/stages/a/rework`, 'POST', {})).status, 200);
  const refused = await request(`/api/chat/${conv.id}/approvals/${pb}`, 'POST');
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /Approve the stages this one starts after/);
  assert.equal(stageOf(store.runs.get(runId), 'b').status, 'pending');
  assert.equal((await request(`/api/chat/${conv.id}/approvals/${pb}`)).data.status, 'pending');
});

test('a run name shared by runs in two project folders finds the one in this chat\'s folder', async () => {
  const other = path.join(temp, 'other-project');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'brief.md'), '# Other brief');
  // Several runs called "Twin" elsewhere, so the list order can't put this folder's run first by chance.
  for (let i = 0; i < 3; i++) {
    const elsewhere = await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: i ? `Twin ${i}` : 'Twin', workspace: other, sources: [path.join(other, 'brief.md')] });
    assert.equal(elsewhere.status, 200, JSON.stringify(elsewhere.data));
    if (i) { const r = store.runs.get(elsewhere.data.id); r.name = 'Twin'; store.runs.save(r); }
  }
  const mine = await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Twin', workspace, sources: [path.join(workspace, 'brief.md')] });
  assert.equal(mine.status, 200);
  assert.ok(pendingId(tool('lumen_start_stage').run({ run: 'Twin', stage: 'a' })), 'the run in this folder is found');
  assert.equal(tool('lumen_get_run').run({ run: 'Twin' }).id, mine.data.id);
  const rows = tool('lumen_list_runs').run({ query: 'Twin' });
  assert.equal(rows.filter((r) => r.inThisChatsProjectFolder).length, 1);
  assert.ok(rows.every((r) => typeof r.projectFolder === 'string' && r.projectFolder));
});

test("a stage's own chat can't propose starting runs or stages", () => {
  assert.ok(stageTurns.length > 0);
  for (const turn of stageTurns) {
    assert.equal(turn.lumen.env.LUMEN_NO_PROPOSALS, '1', turn.id);
    assert.equal(turn.allow.some((x) => /propose|start_stage/.test(x.tool)), false, turn.id);
    assert.ok(turn.allow.some((x) => x.tool === 'lumen_get_run'), 'it can still read runs');
  }
  const skills = require('../lib/skills');
  const stageChat = skills.toolConfig(skills.resolve([skills.GUIDE]), 'edit', workspace, { dataDir: store.DATA, conversationId: 'x', stageChat: true });
  assert.equal(stageChat.servers.lumen.env.LUMEN_NO_PROPOSALS, '1');
});

test("the card shows what Apply will do, from the proposal itself, and Apply stays in the chat's project folder", async () => {
  const proposals = require('../lib/workflow-proposals');
  const id = pendingId(tool('lumen_propose_run').run({ workflow: pipeline.id, name: 'Shown as applied', sources: ['brief.md'] }));
  // Text written beside the request can't change what the card says.
  const p = proposals.load(conv.id, id);
  p.title = 'Something harmless'; p.rows = [{ target: 'New run', field: 'Run name', after: 'Something harmless' }];
  proposals.save(p);
  const card = (await request(`/api/chat/${conv.id}/approvals/${id}`)).data;
  assert.equal(card.title, 'Start a "Payments flow" run named "Shown as applied"');
  assert.ok(card.rows.some((r) => r.field === 'Run name' && r.after === 'Shown as applied'));
  assert.ok(card.rows.some((r) => r.field === 'Workflow' && r.after === 'Payments flow'));
  assert.equal(card.rows.some((r) => r.after === 'Something harmless'), false);
  // A request for another folder than the chat's is refused, and nothing is created.
  const other = fs.mkdtempSync(path.join(temp, 'other-'));
  fs.writeFileSync(path.join(other, 'x.md'), '# x');
  p.request.workspace = other; p.request.sources = [path.join(other, 'x.md')];
  proposals.save(p);
  const before = store.runs.list().length;
  const refused = await request(`/api/chat/${conv.id}/approvals/${id}`, 'POST');
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /project folder/);
  assert.equal(store.runs.list().length, before);
  // A stage proposal's card is drawn from the run as it is now.
  const run = store.runs.list().find((r) => r.name === 'Payments March');
  const sp = proposals.stage(conv.id, { kind: 'stage', title: 'ignored', request: { runId: run.id, stageId: 'b' } });
  const stageCard = (await request(`/api/chat/${conv.id}/approvals/${sp.id}`)).data;
  assert.equal(stageCard.title, 'Start "Stage b" in the run "Payments March"');
  assert.deepEqual(stageCard.rows.map((r) => [r.target, r.field]), [['Payments March', 'Stage'], ['Payments March', 'Agent'], ['Payments March', 'Folder'], ['Payments March', 'Now']]);
  assert.equal(stageCard.rows[0].after, 'Stage b');
  assert.equal(stageCard.rows[2].after, workspace, "the card names the run's project folder");
  assert.equal(stageCard.rows[3].after, 'not started');
  // A run in another project folder: the tool refuses to propose its stages, and Apply refuses a staged proposal.
  const elsewhere = store.runs.get(run.id);
  const saved = elsewhere.workspace;
  elsewhere.workspace = other; store.runs.save(elsewhere);
  try {
    assert.throws(() => tool('lumen_start_stage').run({ run: run.id, stage: 'b' }), /not in this chat's/);
    const applied = await request(`/api/chat/${conv.id}/approvals/${sp.id}`, 'POST');
    assert.equal(applied.status, 409);
    assert.match(applied.data.error, /isn't the folder of the run "Payments March"/);
    assert.equal(stageOf(store.runs.get(run.id), 'b').status, 'pending', 'nothing started');
    assert.equal((await request(`/api/chat/${conv.id}/approvals/${sp.id}`)).data.status, 'pending');
  } finally { elsewhere.workspace = saved; store.runs.save(elsewhere); }
});

test('proposals belong to their chat and go when it is deleted', async () => {
  const id = pendingId(tool('lumen_propose_run').run({ workflow: pipeline.id, name: 'Elsewhere', sources: ['brief.md'] }));
  const other = store.conversations.create({ assistantId: 'lumen', workspace });
  assert.equal((await request(`/api/chat/${other.id}/approvals/${id}`, 'POST')).status, 404);
  assert.equal((await request(`/api/conversations/${conv.id}`, 'DELETE')).status, 200);
  assert.equal(fs.existsSync(path.join(store.DATA, 'lumen-pending', conv.id)), false);
});

test('a stage chat knows its stage, so a chat turn reads one run; older stage chats are linked once', async () => {
  const made = (await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Linked chats', workspace, sources: [path.join(workspace, 'brief.md')] })).data;
  assert.equal((await request(`/api/runs/${made.id}/stages/a/start`, 'POST', {})).status, 200);
  const run = await runState(made.id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'stage a in review');
  const chatId = stageOf(run, 'a').conversationId;
  assert.deepEqual(store.conversations.get(chatId).lifecycle, { runId: run.id, stageId: 'a' });
  // A chat made before chats were linked: linked the first time Lumen asks, once; after that no run is listed again.
  const older = store.conversations.get(chatId);
  delete older.lifecycle; older.updatedAt = 1000; store.conversations.save(older, { touch: false });
  assert.equal(store.conversations.get(chatId).updatedAt, 1000);
  const modulePath = require.resolve('../lib/server/stage-chats');
  delete require.cache[modulePath];
  const { stageOfChat } = require('../lib/server/stage-chats');
  try {
    // A run file that can't be read just now: that pass isn't clean, so the next call looks again.
    const get = store.runs.get;
    store.runs.get = (id) => (id === run.id ? null : get(id));
    try { assert.equal(stageOfChat(store.conversations.get(chatId)), null); } finally { store.runs.get = get; }
    const found = stageOfChat(store.conversations.get(chatId));
    assert.deepEqual([found.run.id, found.stage.id, found.check], [run.id, 'a', false]);
    assert.deepEqual(store.conversations.get(chatId).lifecycle, { runId: run.id, stageId: 'a' });
    assert.equal(store.conversations.get(chatId).updatedAt, 1000, 'linking an older chat keeps its place in the sidebar');
    const list = store.runs.list;
    store.runs.list = () => { throw new Error('every run was read'); };
    try {
      assert.equal(stageOfChat(store.conversations.get(chatId)).stage.id, 'a');
      assert.equal(stageOfChat(conv), null, 'an ordinary chat belongs to no stage');
    } finally { store.runs.list = list; }
  } finally { delete require.cache[modulePath]; }
  // A run file that stays unreadable (damaged, not locked) is tried a few times, then left: chat turns stop reading runs.
  try {
    const fresh = require('../lib/server/stage-chats');
    const get = store.runs.get;
    const reads = new Map();
    store.runs.get = (id) => { reads.set(id, (reads.get(id) || 0) + 1); return id === run.id ? null : get(id); };
    try {
      for (let i = 0; i < 6; i++) fresh.stampOlderChats();
      assert.equal(reads.get(run.id), 3, 'the damaged run is read three times, then left');
      const others = [...reads.entries()].filter(([id]) => id !== run.id);
      assert.ok(others.every(([, n]) => n === 1), 'runs that were read are not read again');
    } finally { store.runs.get = get; }
  } finally { delete require.cache[modulePath]; }
  // A reply in the stage's chat still puts the stage back in review, reading only its run.
  assert.equal((await request(`/api/runs/${run.id}/stages/a/rework`, 'POST')).status, 200);
  const list = store.runs.list;
  let listed = 0;
  store.runs.list = (...args) => { listed++; return list.apply(store.runs, args); };
  try {
    const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify({ conversationId: chatId, message: 'Write a from {{prev}}. Save your final output as a Markdown file at "Lifecycle/Linked chats/a.md".' }) });
    await res.text();
  } finally { store.runs.list = list; }
  assert.equal(listed, 0, 'no chat turn listed every run');
  await runState(run.id, (r) => stageOf(r, 'a').status === 'review', 'stage a back in review after its chat');
});
