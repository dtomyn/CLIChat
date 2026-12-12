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
// What the stand-in engine writes, by output filename; tests set it to give a stage something to count.
const outputs = {};
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    calls.push(opts);
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) { const file = path.resolve(opts.cwd, JSON.parse(output[1])); fs.writeFileSync(file, outputs[path.basename(file)] ?? '# Test output\n'); }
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

test('readDecision reads the decision however a real engine words the line', () => {
  const choices = ['Approve', 'Approve with changes', 'Needs rework', 'Go', 'No go'];
  const read = (text) => readDecision(text, choices);
  // Extra words after the choice, brackets copied from the instructions, emoji and list numbers.
  assert.equal(read('Decision: Approve - the design is complete').choice, 'Approve');
  assert.equal(read('Decision: Approve (with minor comments)').choice, 'Approve');
  assert.equal(read('Decision: <Needs rework>').choice, 'Needs rework');
  assert.equal(read('Decision: [Approve]').choice, 'Approve');
  assert.equal(read('Decision: ✅ Approve').choice, 'Approve');
  assert.equal(read('1. Decision: No go').choice, 'No go');
  assert.equal(read('Final decision: Approve').choice, 'Approve');
  // The longest choice the line starts with wins; a compound word is not a choice.
  assert.equal(read('Decision: Approve with changes, two small ones').choice, 'Approve with changes');
  assert.equal(read('Decision: Go-live is not possible').choice, '');
  assert.equal(read('Decision: Approved').choice, '');
  assert.equal(read('Decisions: Approve').choice, '');
  // A reason on the same line, and a heading with the choice on the next line.
  assert.deepEqual(read('Decision: Approve. Because: it is fine'), { choice: 'Approve', reason: 'it is fine' });
  assert.deepEqual(read('## Decision\n\n**Approve with changes**\nBecause: two nits.'), { choice: 'Approve with changes', reason: 'two nits.' });
  // A verdict quoted from an earlier round, or a template in a code block, doesn't override the real decision.
  assert.deepEqual(read('Decision: Approve\nBecause: all fixed.\n\nRound 1 said:\n> Decision: Needs rework'), { choice: 'Approve', reason: 'all fixed.' });
  assert.equal(read('Decision: Approve\n```\nDecision: <your choice>\n```').choice, 'Approve');
  // A decision written only as a block quote still counts.
  assert.deepEqual(read('> **Decision:** Needs rework\n> **Because:** broken'), { choice: 'Needs rework', reason: 'broken' });
  // Long runs of dashes or spaces are read quickly (no regular expression backtracking).
  const started = Date.now();
  read('-\n'.repeat(80000)); read(`Decision: Approve\n${' '.repeat(80000)}`);
  assert.ok(Date.now() - started < 1000);
});

test('a chat reply that does not restate the decision keeps it, but autopilot leaves the stage for a person', async () => {
  const { autoApproveBlocker } = require('../lib/server/autopilot');
  const definition = routed();
  definition.stages[0].gate = false;
  const { run, state } = await triage('Decision: No security review', definition);
  assert.equal(await chat(stageOf(state, 'triage').conversationId, 'I rewrote section 3.'), 200);
  const after = await runState(run.id, (r) => stageOf(r, 'triage').status === 'review' && !stageOf(r, 'triage').counting);
  assert.equal(stageOf(after, 'triage').decision, 'No security review');
  assert.equal(stageOf(after, 'triage').decisionNotRestated, true);
  const saved = store.runs.get(run.id);
  assert.match(autoApproveBlocker({ ...saved, autopilot: { by: 'Reviewer', at: 1 } }, saved.pipelineDefinition, stageOf(saved, 'triage')).reason, /did not restate/);
  // Restating it clears the mark.
  assert.equal(await chat(stageOf(state, 'triage').conversationId, 'Checked again.\n\nDecision: No security review'), 200);
  assert.equal(stageOf(store.runs.get(run.id), 'triage').decisionNotRestated, undefined);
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

// ---- conditions and gates from computed facts (plan 20)

const FACT_FIXTURES = path.join(__dirname, 'fixtures', 'stage-facts');
const REQUIREMENTS_MD = fs.readFileSync(path.join(FACT_FIXTURES, 'requirements.md'), 'utf8');
const DESIGN_MD = fs.readFileSync(path.join(FACT_FIXTURES, 'functional-design.md'), 'utf8');
const COVERED_MD = `${DESIGN_MD}\nExpired permits are refused (REQ-07).\n`;
const UNCOVERED = { fact: 'uncoveredIds', of: 'design', op: '>', value: 0 };
// reqs → design; "fix" runs only when the design leaves requirements uncovered.
const counted = (extra = {}) => ({ name: 'Counted', stages: [stage('reqs'), stage('design'), stage('fix', { when: UNCOVERED })], ...extra });
const ready = (id) => (r) => stageOf(r, id).status === 'review' && !stageOf(r, id).counting;

// Runs reqs (approved) and design (left in review, facts counted) with the design output given.
async function designed(design, definition = counted()) {
  outputs['reqs.md'] = REQUIREMENTS_MD;
  outputs['design.md'] = design;
  const made = await newRun(definition);
  assert.equal((await made.go('reqs', 'start')).status, 200);
  await runState(made.run.id, ready('reqs'));
  assert.equal((await made.go('reqs', 'approve')).status, 200);
  assert.equal((await made.go('design', 'start')).status, 200);
  const state = await runState(made.run.id, ready('design'));
  delete outputs['reqs.md']; delete outputs['design.md'];
  return { ...made, state };
}

test('a design that misses REQ-07 shows it under Facts with the file and line where the inputs have it', async () => {
  const { state } = await designed(DESIGN_MD);
  const facts = stageOf(state, 'design').facts;
  assert.equal(facts.values.uncoveredIds, 1);
  // The requirements were approved, so their file starts with the two-line stamp: REQ-07 is on line 13 of it.
  const reqs = path.relative(workspace, stageOf(state, 'reqs').outputPath).split(path.sep).join('/');
  assert.deepEqual(facts.refs.uncoveredIds, [{ id: 'REQ-07', at: [`${reqs}:13`] }]);
  assert.equal(facts.values.newIds, 1);
  assert.equal(facts.values.openQuestions, 3);
  assert.equal(typeof facts.computedAt, 'number');
});

test('a stage set to run when uncoveredIds > 0 is skipped once the design covers everything and is approved', async () => {
  const covered = await designed(COVERED_MD);
  assert.equal(stageOf(covered.state, 'design').facts.values.uncoveredIds, 0);
  assert.equal(stageOf(covered.state, 'fix').status, 'pending');
  const approved = await covered.go('design', 'approve');
  assert.equal(approved.status, 200);
  assert.equal(stageOf(approved.data, 'fix').status, 'skipped');
  assert.equal(stageOf(approved.data, 'fix').skippedBy, 'condition');
  // Sending the design back makes the stage wait again.
  assert.equal(stageOf((await covered.go('design', 'rework')).data, 'fix').status, 'pending');

  const missing = await designed(DESIGN_MD);
  const kept = await missing.go('design', 'approve');
  assert.equal(stageOf(kept.data, 'fix').status, 'pending');
  assert.equal((await missing.go('fix', 'start')).status, 200);
  await runState(missing.run.id, ready('fix'));
});

test('a blocked gate needs a reason to approve anyway; the reason and name are stored and cleared by Send back', async () => {
  // The design as an agent would save it: without a stamp, so approving adds two lines at the top.
  const { run, state, go } = await designed(DESIGN_MD.replace(/^> Approved by .*\r?\n\r?\n/, ''), counted({ gateCheck: { blockOn: [{ fact: 'uncoveredIds', op: '>', value: 0 }] } }));
  assert.match(stageOf(state, 'design').facts.refs.openQuestions[0].at, /design\.md:19$/);
  // reqs had no inputs with IDs it missed, so the gate let it through without a reason.
  assert.equal(stageOf(state, 'reqs').gateOverride, undefined);
  const refused = await go('design', 'approve');
  assert.equal(refused.status, 409);
  assert.equal(refused.data.gateBlocked, true);
  assert.match(refused.data.error, /more than 0 IDs from the inputs that the output never mentions \(now 1\)/);
  assert.equal(refused.data.blockers[0].actual, 1);
  assert.equal((await go('design', 'approve', { overrideReason: 'x'.repeat(301) })).status, 400);
  assert.equal(stageOf((await request(`/api/runs/${run.id}`)).data, 'design').status, 'review');
  const approved = await go('design', 'approve', { overrideReason: '  REQ-07 moves to release 2.  ' });
  assert.equal(approved.status, 200);
  const override = stageOf(approved.data, 'design').gateOverride;
  assert.equal(override.by, 'Reviewer');
  assert.equal(override.reason, 'REQ-07 moves to release 2.');
  assert.equal(typeof override.at, 'number');
  assert.deepEqual(override.blocked, ['more than 0 IDs from the inputs that the output never mentions (now 1)']);
  // The stamp moved the output's lines down by two, and its facts point at the same lines still.
  const moved = stageOf(approved.data, 'design').facts.refs.openQuestions[0].at;
  assert.match(moved, /design\.md:21$/);
  assert.match(fs.readFileSync(stageOf(approved.data, 'design').outputPath, 'utf8').split(/\r?\n/)[20], /TBD/);
  const back = await go('design', 'rework');
  assert.equal(stageOf(back.data, 'design').gateOverride, undefined);
});

test('approving and "Count again" count the output as it is now', async () => {
  const { run, state, go } = await designed(DESIGN_MD, counted({ gateCheck: { blockOn: [UNCOVERED] } }));
  const file = stageOf(state, 'design').outputPath;
  fs.writeFileSync(file, COVERED_MD);
  const recounted = await go('design', 'facts');
  assert.equal(recounted.status, 200);
  assert.equal(stageOf(recounted.data, 'design').facts.values.uncoveredIds, 0);
  // Approving recounts too: a file changed back after the last count is blocked again.
  fs.writeFileSync(file, DESIGN_MD);
  assert.equal((await go('design', 'approve')).status, 409);
  fs.writeFileSync(file, COVERED_MD);
  const approved = await go('design', 'approve');
  assert.equal(approved.status, 200);
  assert.equal(stageOf(approved.data, 'design').gateOverride, undefined);
  assert.equal((await go('design', 'facts')).status, 409); // only a stage in review is recounted
  assert.ok(run.id);
});

test('a reply in the stage chat counts the facts again', async () => {
  const { run, state } = await designed(DESIGN_MD);
  // The stand-in engine saves the output again (the replayed history asks it to), now covering REQ-07.
  outputs['design.md'] = COVERED_MD;
  assert.equal(await chat(stageOf(state, 'design').conversationId, 'Added REQ-07.'), 200);
  delete outputs['design.md'];
  const after = await runState(run.id, (r) => stageOf(r, 'design').facts?.values.uncoveredIds === 0);
  assert.equal(stageOf(after, 'design').status, 'review');
});

test('an otherwise route runs when the decision is none of the choices other stages run on', async () => {
  const definition = routed();
  definition.stages.push(stage('fallback', { when: { stage: 'triage', otherwise: true } }));
  const created = await request('/api/pipelines', 'POST', definition);
  assert.deepEqual(created.data.stages[3].when, { stage: 'triage', otherwise: true });
  const none = await triage('Decision: No security review', definition);
  const approved = await none.go('triage', 'approve');
  assert.equal(stageOf(approved.data, 'security').status, 'skipped');
  assert.equal(stageOf(approved.data, 'fallback').status, 'pending');
  const needs = await triage('Decision: Needs security review', definition);
  const other = await needs.go('triage', 'approve');
  assert.equal(stageOf(other.data, 'security').status, 'pending');
  assert.equal(stageOf(other.data, 'fallback').status, 'skipped');
});

test('combined conditions are saved, and a stage runs after every stage its condition reads', async () => {
  const definition = { name: 'Combined', stages: [
    stage('triage', { choices: CHOICES }),
    stage('design', { after: [] }),
    stage('fix', { after: [], when: { any: [{ stage: 'triage', is: ['Needs security review'] }, UNCOVERED] } }),
  ] };
  const created = await request('/api/pipelines', 'POST', definition);
  assert.equal(created.status, 200);
  assert.equal(created.data.stages[2].when.any.length, 2);
  const { stageDeps } = require('../lib/server/lifecycle');
  assert.deepEqual(stageDeps(created.data.stages, 'fix'), ['triage', 'design']);
  const bad = await request('/api/pipelines', 'POST', { name: 'Bad', stages: [stage('a'), stage('b', { when: { fact: 'pages', of: 'a', op: '>', value: 0 } })] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Choose a fact/);
});

test('a workflow may set its own ID pattern; a broken one is refused; older workflows save unchanged', async () => {
  const own = await request('/api/pipelines', 'POST', { ...counted(), idPattern: '\\bCR-\\d+\\b' });
  assert.equal(own.status, 200);
  assert.equal(own.data.idPattern, '\\bCR-\\d+\\b');
  for (const idPattern of ['(CR-', 'a*', 'x'.repeat(201), 42]) assert.equal((await request('/api/pipelines', 'POST', { ...counted(), idPattern })).status, 400);
  // A workflow from before this plan: no ID pattern, the agent check as its whole gate.
  const old = await request('/api/pipelines', 'POST', { ...routed(), gateCheck: { assistantId: 'traceability-analyst', prompt: 'Check it.' } });
  assert.equal(old.status, 200);
  assert.equal('idPattern' in old.data, false);
  assert.deepEqual(old.data.gateCheck, { assistantId: 'traceability-analyst', prompt: 'Check it.' });
  assert.deepEqual(old.data.stages[1].when, { stage: 'triage', is: ['Needs security review'] });
  // A gate of blocking checks only has no agent check, and an empty gate is no gate.
  const blocking = await request('/api/pipelines', 'POST', { ...counted(), gateCheck: { blockOn: [{ fact: 'newIds', op: '>', value: 0 }] } });
  assert.deepEqual(blocking.data.gateCheck, { blockOn: [{ fact: 'newIds', op: '>', value: 0 }] });
  assert.equal((await request('/api/pipelines', 'POST', { ...counted(), gateCheck: { blockOn: [] } })).data.gateCheck, null);
  assert.equal((await request('/api/pipelines', 'POST', { ...counted(), gateCheck: {} })).status, 400);
});

test('when the facts cannot be counted the stage still goes to review, says so, and can be approved without the checks', async () => {
  const made = await newRun(counted({ gateCheck: { blockOn: [{ fact: 'wordCount', op: '>', value: 0 }] } }));
  // A pattern that slipped past validation (here written straight into the run) makes counting throw.
  const saved = store.runs.get(made.run.id);
  saved.pipelineDefinition.idPattern = '(';
  store.runs.save(saved);
  const logged = console.error;
  console.error = () => {};
  try {
    assert.equal((await made.go('reqs', 'start')).status, 200);
    const state = await runState(made.run.id, ready('reqs'));
    assert.equal(stageOf(state, 'reqs').facts, undefined);
    assert.equal(stageOf(state, 'reqs').factsUncounted, true);
    assert.equal((await made.go('reqs', 'facts')).status, 500); // "Count again" fails the same way, and says so
    // The gate's check reads a fact that couldn't be counted: the approval goes ahead and records that.
    const approved = await made.go('reqs', 'approve');
    assert.equal(approved.status, 200);
    assert.equal(stageOf(approved.data, 'reqs').gateUnchecked, true);
    assert.equal(stageOf(approved.data, 'reqs').gateOverride, undefined);
    const back = await made.go('reqs', 'rework');
    assert.equal(stageOf(back.data, 'reqs').gateUnchecked, undefined);
    // Starting again clears the mark along with the facts (until the new output is counted).
    const restarted = await made.go('reqs', 'start');
    assert.equal(restarted.status, 200);
    assert.equal(stageOf(restarted.data, 'reqs').factsUncounted, undefined);
    await runState(made.run.id, ready('reqs'));
  } finally { console.error = logged; }
});

test('moving on at the round limit is an approval, so a blocked gate needs a reason sent with it', async () => {
  const REVIEW = ['Needs changes', 'Looks good'];
  const { run, go } = await newRun({ name: 'Loop and gate', stages: [
    stage('design'),
    stage('review', { choices: REVIEW, loops: { choice: 'Needs changes', to: 'design', max: 1 } }),
  ], gateCheck: { blockOn: [{ fact: 'wordCount', of: 'review', op: '>', value: 0 }] } });
  assert.equal((await go('design', 'start')).status, 200);
  await runState(run.id, ready('design'));
  assert.equal((await go('design', 'approve')).status, 200);
  reply = 'Decision: Needs changes';
  assert.equal((await go('review', 'start')).status, 200);
  await runState(run.id, ready('review'));
  reply = 'Done';
  assert.equal((await go('review', 'approve')).data.loopLimit, true);
  const blocked = await go('review', 'approve', { loop: 'move-on' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.gateBlocked, true);
  const moved = await go('review', 'approve', { loop: 'move-on', overrideReason: 'The findings are minor.' });
  assert.equal(moved.status, 200);
  assert.equal(stageOf(moved.data, 'review').status, 'approved');
  assert.equal(stageOf(moved.data, 'review').gateOverride.reason, 'The findings are minor.');
  assert.deepEqual(stageOf(moved.data, 'design').loopHistory.map((h) => h.outcome), ['moved-on']);
});
