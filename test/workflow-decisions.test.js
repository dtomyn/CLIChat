const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-workflow-decisions-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const calls = [];
// What the stand-in engine says after writing its output; tests set it to make the agent decide.
let reply = 'Done';
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    calls.push(opts);
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), '# Test output\n');
    emit({ type: 'text', text: reply });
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

const stage = (id, extra = {}) => ({ id, name: id, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
const CHOICES = ['Needs security review', 'No security review'];
// triage decides; security runs only on "Needs…"; build follows triage either way.
const routed = () => ({ name: 'Routed', stages: [
  stage('triage', { choices: CHOICES }),
  stage('security', { assistantId: 'technical-designer', when: { stage: 'triage', is: ['Needs security review'] } }),
  stage('build', { after: ['triage'] }),
] });
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
let runs = 0;
async function newRun(definition = routed()) {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const created = await request('/api/pipelines', 'POST', definition);
  assert.equal(created.status, 200);
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: `Routed run ${++runs}`, workspace, sources: [source] })).data;
  const go = (id, op, body = {}) => request(`/api/runs/${run.id}/stages/${id}/${op}`, 'POST', body);
  return { run, go };
}
// Runs triage until it is ready for review, with the agent ending its reply as given.
async function triage(text, definition) {
  const made = await newRun(definition);
  reply = text;
  assert.equal((await made.go('triage', 'start')).status, 200);
  const state = await runState(made.run.id, (r) => stageOf(r, 'triage').status === 'review');
  reply = 'Done';
  return { ...made, state };
}

// A follow-up message in a stage's chat, answered by the stand-in engine with the given text.
async function chat(conversationId, text) {
  reply = text;
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId, message: 'Please look again.' }) });
  await res.text();
  reply = 'Done';
  return res.status;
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

test('a workflow keeps decision choices and run-only-when conditions', async () => {
  const created = await request('/api/pipelines', 'POST', routed());
  assert.equal(created.status, 200);
  assert.deepEqual(created.data.stages[0].choices, CHOICES);
  assert.deepEqual(created.data.stages[1].when, { stage: 'triage', is: ['Needs security review'] });
  assert.equal(created.data.stages[2].choices, undefined);
  assert.equal(created.data.stages[2].when, undefined);
});

test('a condition must name a choice offered by an earlier stage', async () => {
  const post = async (stages) => (await request('/api/pipelines', 'POST', { name: 'Bad', stages })).status;
  assert.equal(await post([stage('a', { choices: ['Only one'] })]), 400);
  assert.equal(await post([stage('a', { choices: ['Yes', 'yes'] })]), 400);
  assert.equal(await post([stage('a'), stage('b', { when: { stage: 'a', is: ['Yes'] } })]), 400);
  assert.equal(await post([stage('a', { choices: ['Yes', 'No'] }), stage('b', { when: { stage: 'a', is: ['Maybe'] } })]), 400);
  assert.equal(await post([stage('a', { choices: ['Yes', 'No'] }), stage('b', { when: { stage: 'a', is: [] } })]), 400);
  assert.equal(await post([stage('a', { when: { stage: 'b', is: ['Yes'] } }), stage('b', { choices: ['Yes', 'No'] })]), 400);
});

test("the agent is asked to decide, and its decision is recorded for review", async () => {
  const { state } = await triage('All clear.\n\n**Decision:** No security review.');
  assert.match(calls.at(-1).prompt, /Decision: /);
  assert.match(calls.at(-1).prompt, /Needs security review/);
  assert.equal(stageOf(state, 'triage').decision, 'No security review');
  // Nothing is routed until a person approves the decision.
  assert.equal(stageOf(state, 'security').status, 'pending');
});

test('approving a decision skips the stages it rules out and leaves the rest ready', async () => {
  const { run, go } = await triage('Decision: No security review');
  const approved = await go('triage', 'approve');
  assert.equal(approved.status, 200);
  assert.equal(stageOf(approved.data, 'security').status, 'skipped');
  assert.equal(stageOf(approved.data, 'security').skippedBy, 'condition');
  assert.equal(stageOf(approved.data, 'build').status, 'pending');
  assert.equal((await go('security', 'start')).status, 409);
  assert.equal((await go('build', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'build').status === 'review');
});

test('approving a decision that a stage waits for leaves that stage ready to start', async () => {
  const { run, go } = await triage('Decision: Needs security review');
  const approved = await go('triage', 'approve');
  assert.equal(stageOf(approved.data, 'security').status, 'pending');
  assert.equal((await go('security', 'start')).status, 200);
  const done = await runState(run.id, (r) => stageOf(r, 'security').status === 'review');
  // The decision handed the run to a different agent.
  assert.equal(store.conversations.get(stageOf(done, 'security').conversationId).assistantId, 'technical-designer');
});

test('a person can change the decision before approving it', async () => {
  const { go } = await triage('Decision: No security review');
  assert.equal((await go('triage', 'decide', { decision: 'Something else' })).status, 400);
  const changed = await go('triage', 'decide', { decision: 'Needs security review' });
  assert.equal(changed.status, 200);
  assert.equal(stageOf(changed.data, 'triage').decision, 'Needs security review');
  assert.equal(stageOf(changed.data, 'triage').decisionBy, 'Reviewer');
  const approved = await go('triage', 'approve');
  assert.equal(stageOf(approved.data, 'security').status, 'pending');
});

test('a stage with choices cannot be approved until a decision is chosen', async () => {
  const { state, go } = await triage('I could not make up my mind.');
  assert.equal(stageOf(state, 'triage').decision, undefined);
  const refused = await go('triage', 'approve');
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /decision/i);
  assert.equal((await go('triage', 'decide', { decision: 'No security review' })).status, 200);
  assert.equal((await go('triage', 'approve')).status, 200);
});

test('sending the deciding stage back makes a ruled-out stage wait again', async () => {
  const { go } = await triage('Decision: No security review');
  await go('triage', 'approve');
  const back = await go('triage', 'rework');
  assert.equal(back.status, 200);
  assert.equal(stageOf(back.data, 'security').status, 'pending');
  assert.equal(stageOf(back.data, 'security').skippedBy, undefined);
});

test('a person can add a ruled-out stage back to the run', async () => {
  const { run, go } = await triage('Decision: No security review');
  await go('triage', 'approve');
  const included = await go('security', 'include');
  assert.equal(included.status, 200);
  assert.equal(stageOf(included.data, 'security').status, 'pending');
  assert.equal((await go('security', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'security').status === 'review');
});

test('sending a stage back clears its decision, so the reworked output needs a new one', async () => {
  const { run, state, go } = await triage('Decision: No security review');
  await go('triage', 'approve');
  const back = await go('triage', 'rework');
  assert.equal(stageOf(back.data, 'triage').decision, undefined);
  // A fix made in the stage chat that states no decision leaves it for the reviewer to choose.
  assert.equal(await chat(stageOf(state, 'triage').conversationId, 'Rewrote the triage.'), 200);
  const fixed = await runState(run.id, (r) => stageOf(r, 'triage').status === 'review');
  assert.equal(stageOf(fixed, 'triage').decision, undefined);
  assert.equal((await go('triage', 'approve')).status, 400);
});

test('sending an earlier stage back clears the decision of a later deciding stage built on it', async () => {
  // intake → triage (decides) → security (runs only on "Needs…").
  const { run, go } = await newRun({ name: 'Routed after intake', stages: [
    stage('intake'),
    stage('triage', { choices: CHOICES }),
    stage('security', { when: { stage: 'triage', is: ['Needs security review'] } }),
  ] });
  assert.equal((await go('intake', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'intake').status === 'review');
  assert.equal((await go('intake', 'approve')).status, 200);
  assert.equal((await go('triage', 'start')).status, 200);
  const reviewed = await runState(run.id, (r) => stageOf(r, 'triage').status === 'review');
  assert.equal((await go('triage', 'decide', { decision: 'No security review' })).status, 200);
  assert.equal(stageOf((await go('triage', 'approve')).data, 'security').status, 'skipped');

  const back = await go('intake', 'rework');
  assert.equal(back.status, 200);
  assert.equal(stageOf(back.data, 'triage').status, 'rework');
  // The decision was made on the old inputs, so it goes with them.
  assert.equal(stageOf(back.data, 'triage').decision, undefined);
  assert.equal(stageOf(back.data, 'triage').decisionBy, undefined);
  assert.equal(stageOf(back.data, 'security').status, 'pending');

  // Fixing intake, then triage through its chat without a decision leaves the choice to the reviewer again.
  assert.equal(await chat(stageOf(back.data, 'intake').conversationId, 'Rewrote the intake.'), 200);
  await runState(run.id, (r) => stageOf(r, 'intake').status === 'review');
  assert.equal((await go('intake', 'approve')).status, 200);
  assert.equal(await chat(stageOf(reviewed, 'triage').conversationId, 'Rewrote the triage.'), 200);
  const fixed = await runState(run.id, (r) => stageOf(r, 'triage').status === 'review');
  assert.equal(stageOf(fixed, 'triage').decision, undefined);
  assert.equal((await go('triage', 'approve')).status, 400);
});

test("a follow-up reply can restate the agent's decision but never replaces one a person set", async () => {
  const { run, state, go } = await triage('Decision: No security review');
  const conversationId = stageOf(state, 'triage').conversationId;
  assert.equal(await chat(conversationId, 'On reflection.\n\nDecision: Needs security review'), 200);
  assert.equal(stageOf((await request(`/api/runs/${run.id}`)).data, 'triage').decision, 'Needs security review');
  await go('triage', 'decide', { decision: 'No security review' });
  assert.equal(await chat(conversationId, 'Decision: Needs security review'), 200);
  const after = stageOf((await request(`/api/runs/${run.id}`)).data, 'triage');
  assert.equal(after.decision, 'No security review');
  assert.equal(after.decisionBy, 'Reviewer');
});

test('a ruled-out stage that was added back, skipped by hand and added back again is ready to start', async () => {
  const definition = routed();
  definition.stages[1].optional = true;
  const { go } = await triage('Decision: No security review', definition);
  await go('triage', 'approve');
  assert.equal(stageOf((await go('security', 'include')).data, 'security').status, 'pending');
  assert.equal(stageOf((await go('security', 'skip')).data, 'security').status, 'skipped');
  const again = await go('security', 'include');
  assert.equal(stageOf(again.data, 'security').status, 'pending');
  assert.equal(stageOf(again.data, 'security').included, true);
});

// ---- reasons for decisions (plan 21)

const { readDecision } = require('../lib/server/lifecycle');

test('readDecision reads the Because line that follows the chosen Decision line', () => {
  const read = (text) => readDecision(text, CHOICES);
  assert.deepEqual(read('Notes.\n\nDecision: No security review\nBecause: no personal data is stored.'), { choice: 'No security review', reason: 'no personal data is stored.' });
  // Markdown marks go, white space collapses, a blank line between is fine.
  assert.deepEqual(read('**Decision:** No security review.\n\n> **Because:** it has _no_   `personal`\tdata'), { choice: 'No security review', reason: 'it has no personal data' });
  // A missing reason is allowed.
  assert.deepEqual(read('Decision: Needs security review'), { choice: 'Needs security review', reason: '' });
  // A reason that belongs to an earlier Decision line is not the last one's.
  assert.deepEqual(read('Decision: Needs security review\nBecause: it stores data.\n\nOn reflection:\nDecision: No security review'), { choice: 'No security review', reason: '' });
  // Text between the two lines breaks the link; an unknown choice has no reason.
  assert.equal(read('Decision: No security review\nSome other line\nBecause: stray').reason, '');
  assert.deepEqual(read('Decision: Maybe\nBecause: unsure'), { choice: '', reason: '' });
  assert.deepEqual(read('nothing here'), { choice: '', reason: '' });
  // Long reasons are cut to 300 characters.
  assert.equal(read(`Decision: No security review\nBecause: ${'x'.repeat(500)}`).reason.length, 300);
});

test("the agent is asked for a reason, and it is shown in review and stamped on approval", async () => {
  const { run, state, go } = await triage('Decision: No security review\nBecause: no personal data is stored.');
  assert.match(calls.at(-1).prompt, /Because: /);
  assert.equal(stageOf(state, 'triage').decisionReason, 'no personal data is stored.');
  const approved = await go('triage', 'approve');
  assert.equal(approved.status, 200);
  const text = fs.readFileSync(stageOf(approved.data, 'triage').outputPath, 'utf8');
  assert.match(text, /^> Approved by Reviewer on \S+\n> Decision: No security review\. Because: no personal data is stored\.\n\n# Test output/);
  // Approving again (after a send back) leaves exactly one two-line stamp, and sending back removes both lines.
  const back = await go('triage', 'rework');
  assert.equal(fs.readFileSync(stageOf(back.data, 'triage').outputPath, 'utf8'), '# Test output\n');
  assert.equal(stageOf(back.data, 'triage').decisionReason, undefined);
  await runState(run.id, (r) => stageOf(r, 'triage').status === 'rework');
});

test('a decision without a reason is stamped without one, and old stamps still strip cleanly', async () => {
  const { go } = await triage('Decision: No security review');
  const approved = await go('triage', 'approve');
  const file = stageOf(approved.data, 'triage').outputPath;
  assert.match(fs.readFileSync(file, 'utf8'), /^> Approved by Reviewer on \S+\n> Decision: No security review\.\n\n# Test output/);
  // An output stamped before decisions had reasons (one line) is removed too.
  const { stripStamp } = require('../lib/server/stage-output');
  assert.equal(stripStamp('> Approved by Ann on 2026-01-01T00:00:00.000Z\n\n# Body'), '# Body');
  assert.equal(stripStamp('> Approved by Ann on 2026-01-01T00:00:00.000Z\n> Decision: A. Because: b.\n\n# Body'), '# Body');
});

test('a person who changes the decision records a reason with their name, and it replaces the agent reason', async () => {
  const { go } = await triage('Decision: No security review\nBecause: no personal data is stored.');
  const tooLong = await go('triage', 'decide', { decision: 'Needs security review', reason: 'x'.repeat(301) });
  assert.equal(tooLong.status, 400);
  const changed = await go('triage', 'decide', { decision: 'Needs security review', reason: '  The   export holds names.  ' });
  assert.equal(stageOf(changed.data, 'triage').decisionReason, 'The export holds names.');
  assert.equal(stageOf(changed.data, 'triage').decisionBy, 'Reviewer');
  // Confirming the same choice without a reason keeps the reason; another choice without one drops it.
  assert.equal(stageOf((await go('triage', 'decide', { decision: 'Needs security review' })).data, 'triage').decisionReason, 'The export holds names.');
  assert.equal(stageOf((await go('triage', 'decide', { decision: 'No security review' })).data, 'triage').decisionReason, undefined);
  await go('triage', 'decide', { decision: 'Needs security review', reason: 'The export holds names.' });
  const approved = await go('triage', 'approve');
  assert.match(fs.readFileSync(stageOf(approved.data, 'triage').outputPath, 'utf8'), /^> Approved by Reviewer on \S+\n> Decision: Needs security review\. Because: The export holds names\.\n/);
});

test('sending back, or restarting, clears the reason along with the decision; a later chat reply can restate it', async () => {
  const { run, state, go } = await triage('Decision: No security review\nBecause: first view.');
  const conversationId = stageOf(state, 'triage').conversationId;
  assert.equal(await chat(conversationId, 'Decision: Needs security review\nBecause: second view.'), 200);
  assert.equal(stageOf((await request(`/api/runs/${run.id}`)).data, 'triage').decisionReason, 'second view.');
  await go('triage', 'approve');
  const back = await go('triage', 'rework');
  assert.equal(stageOf(back.data, 'triage').decisionReason, undefined);
  reply = 'Decision: No security review\nBecause: third view.';
  assert.equal((await go('triage', 'start')).status, 200);
  const again = await runState(run.id, (r) => stageOf(r, 'triage').status === 'review');
  reply = 'Done';
  assert.equal(stageOf(again, 'triage').decisionReason, 'third view.');
  // Stage state from before reasons existed still reads fine.
  const old = stageOf((await request(`/api/runs/${run.id}`)).data, 'triage');
  assert.equal(typeof old.decision, 'string');
});
