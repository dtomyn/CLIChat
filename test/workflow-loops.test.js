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
// Set to make the stand-in engine end its turn without saving the output.
let noOutput = false;
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    calls.push(opts);
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output && !noOutput) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), '# Test output\n');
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
const REVIEW = ['Needs changes', 'Looks good'];
const loopDef = (max) => ({ name: 'Reviewed design', stages: [
  stage('design'),
  stage('review', { assistantId: 'technical-designer', choices: REVIEW, loops: { choice: 'Needs changes', to: 'design', ...(max ? { max } : {}) } }),
  stage('side', { after: [] }), // another branch: does not depend on the design
] });
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
const get = async (id) => (await request(`/api/runs/${id}`)).data;
let runs = 0;
async function newRun(definition = loopDef()) {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const created = await request('/api/pipelines', 'POST', definition);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: `Loop run ${++runs}`, workspace, sources: [source] })).data;
  const go = (id, op, body = {}) => request(`/api/runs/${run.id}/stages/${id}/${op}`, 'POST', body);
  // Runs a stage until it is in review, the agent ending its reply as given, then approves it unless `approve` is false.
  const finish = async (id, text = 'Done', approve = true) => {
    reply = text;
    assert.equal((await go(id, 'start')).status, 200);
    await runState(run.id, (r) => stageOf(r, id).status === 'review');
    reply = 'Done';
    return approve ? go(id, 'approve') : null;
  };
  return { run, go, finish };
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

const { loopTarget, sendBack } = require('../lib/server/lifecycle');

test('a workflow keeps its loop, with three rounds unless it says otherwise', async () => {
  const created = await request('/api/pipelines', 'POST', loopDef());
  assert.equal(created.status, 200);
  assert.deepEqual(created.data.stages[1].loops, { choice: 'Needs changes', to: 'design', max: 3 });
  assert.equal(created.data.stages[0].loops, undefined);
  const five = await request('/api/pipelines', 'POST', loopDef(5));
  assert.equal(five.data.stages[1].loops.max, 5);
});

test('a loop can only go back to a stage the reviewer builds on, using a choice it offers', async () => {
  const post = async (stages) => request('/api/pipelines', 'POST', { name: 'Bad loop', stages });
  const loops = (to, extra = {}) => ({ choice: 'Needs changes', to, ...extra });
  const reviewer = (l, extra = {}) => stage('review', { choices: REVIEW, loops: l, ...extra });
  // Through other stages is fine.
  assert.equal((await post([stage('a'), stage('b'), reviewer(loops('a'))])).status, 200);
  // A stage below, the reviewer itself, an unknown stage, and a stage on another branch are refused.
  const below = await post([stage('a'), reviewer(loops('b')), stage('b')]);
  assert.equal(below.status, 400);
  assert.match(below.data.error, /"review" can only send work back to a stage it starts after/);
  assert.equal((await post([stage('a'), reviewer(loops('review'))])).status, 400);
  assert.equal((await post([stage('a'), reviewer(loops('nope'))])).status, 400);
  assert.equal((await post([stage('a'), stage('side', { after: [] }), reviewer(loops('side'), { after: ['a'] })])).status, 400);
  // The choice must be one it offers, it needs choices, and rounds are 1 to 5 whole numbers.
  assert.equal((await post([stage('a'), reviewer({ choice: 'Other', to: 'a' })])).status, 400);
  assert.equal((await post([stage('a'), stage('review', { loops: loops('a') })])).status, 400);
  for (const max of [0, 6, 2.5, '3']) assert.equal((await post([stage('a'), reviewer(loops('a', { max }))])).status, 400, `max ${max}`);
  assert.equal((await post([stage('a'), reviewer('a')])).status, 400);
});

test('loopTarget names the stage a decision sends work back to', () => {
  const defs = loopDef(2).stages;
  assert.deepEqual(loopTarget(defs, 'review', 'Needs changes'), { to: 'design', max: 2 });
  assert.equal(loopTarget(defs, 'review', 'Looks good'), null);
  assert.equal(loopTarget(defs, 'review', undefined), null);
  assert.equal(loopTarget(defs, 'design', 'Needs changes'), null);
  assert.equal(loopTarget(defs, 'gone', 'Needs changes'), null);
  assert.deepEqual(loopTarget([{ id: 'r', loops: { choice: 'X', to: 'a' } }], 'r', 'X'), { to: 'a', max: 3 });
});

test('approving the loop choice sends the author back with the findings, and nothing starts by itself', async () => {
  const { run, go, finish } = await newRun();
  await finish('design');
  assert.equal((await go('side', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'side').status === 'review');
  await go('side', 'approve');
  await finish('review', 'Gaps found.\nDecision: Needs changes\nBecause: the design skips errors.', false);
  const designFile = stageOf(await get(run.id), 'design').outputPath;
  assert.match(fs.readFileSync(designFile, 'utf8'), /^> Approved by Reviewer/);

  const looped = await go('review', 'approve');
  assert.equal(looped.status, 200);
  const design = stageOf(looped.data, 'design'), review = stageOf(looped.data, 'review');
  assert.equal(design.status, 'rework');
  assert.equal(review.status, 'rework');
  assert.equal(review.decision, undefined);
  assert.equal(review.approvedBy, undefined);
  assert.equal(design.round, 2);
  assert.equal(design.loopHistory.length, 1);
  assert.deepEqual({ by: design.loopHistory[0].by, from: design.loopHistory[0].from, findings: design.loopHistory[0].findings, outcome: design.loopHistory[0].outcome }, { by: 'Reviewer', from: 'review', findings: review.outputPath, outcome: 'sent-back' });
  // The earlier approval stamp is gone (overwritten, as Send back does), and a branch that doesn't depend on it is left alone.
  assert.doesNotMatch(fs.readFileSync(designFile, 'utf8'), /Approved by/);
  assert.equal(stageOf(looped.data, 'side').status, 'approved');
  // The author's chat has the note, naming the review file, and the findings are pinned to it.
  const conv = store.conversations.get(design.conversationId);
  assert.match(conv.messages.at(-1).content, /^Address the findings in "Lifecycle\/Loop run \d+\/review\.md", then save the output again\.$/);
  assert.ok(conv.pinned_files.includes(review.outputPath));

  // Running the author again tells it about the findings, and the note is used up.
  const before = calls.length;
  assert.equal((await go('design', 'start')).status, 200);
  // The stage's turn starts in the background (an editing chat first keeps copies for Undo, intent 85).
  for (let i = 0; i < 300 && calls.length <= before; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(calls[before].prompt, /Address the findings in "Lifecycle\/Loop run \d+\/review\.md"/);
  assert.ok(store.conversations.get(design.conversationId).pinned_files.includes(review.outputPath));
  const rerun = await runState(run.id, (r) => stageOf(r, 'design').status === 'review');
  assert.equal(stageOf(rerun, 'design').loopFeedback, undefined);
  assert.equal(stageOf(rerun, 'design').round, 2);
});

test('approving a choice that does not loop works as before', async () => {
  const { run, go, finish } = await newRun();
  await finish('design');
  const approved = await finish('review', 'Decision: Looks good');
  assert.equal(approved.status, 200);
  assert.equal(stageOf(approved.data, 'review').status, 'approved');
  assert.equal(stageOf(approved.data, 'design').status, 'approved');
  assert.equal(stageOf(approved.data, 'design').round, undefined);
  assert.match(fs.readFileSync(stageOf(approved.data, 'review').outputPath, 'utf8'), /^> Approved by Reviewer/);
});

test('after the allowed rounds, approving the loop choice asks the person, and both answers are recorded', async () => {
  const { run, go, finish } = await newRun(loopDef(2));
  const loopOnce = async () => {
    await finish('review', 'Decision: Needs changes', false);
    return go('review', 'approve', {});
  };
  await finish('design');
  assert.equal((await loopOnce()).status, 200); // round 2 of 2
  await finish('design');
  await finish('review', 'Decision: Needs changes', false);
  assert.equal(stageOf(await get(run.id), 'design').round, 2);
  // The rounds are used up: no answer, no loop.
  const asked = await go('review', 'approve');
  assert.equal(asked.status, 409);
  assert.equal(asked.data.loopLimit, true);
  assert.match(asked.data.error, /sent back 1 time/);
  assert.match(asked.data.error, /Continue anyway, or move on\?/);
  assert.equal(stageOf(await get(run.id), 'review').status, 'review');

  // Moving on approves the reviewer as usual and notes the answer.
  const moved = await go('review', 'approve', { loop: 'move-on' });
  assert.equal(moved.status, 200);
  assert.equal(stageOf(moved.data, 'review').status, 'approved');
  assert.equal(stageOf(moved.data, 'design').status, 'approved');
  assert.deepEqual(stageOf(moved.data, 'design').loopHistory.map((h) => h.outcome), ['sent-back', 'moved-on']);
  assert.equal(stageOf(moved.data, 'design').round, 2);

  // Continuing anyway loops once more past the limit.
  await go('review', 'rework');
  assert.equal(stageOf(await get(run.id), 'review').status, 'rework');
  await finish('review', 'Decision: Needs changes', false);
  const again = await go('review', 'approve', { loop: 'again' });
  assert.equal(again.status, 200);
  assert.equal(stageOf(again.data, 'design').status, 'rework');
  assert.equal(stageOf(again.data, 'design').round, 3);
  assert.deepEqual(stageOf(again.data, 'design').loopHistory.map((h) => h.outcome), ['sent-back', 'moved-on', 'sent-back-anyway']);
});

test('a loop that cannot send the author back changes nothing', async () => {
  const { run, go, finish } = await newRun();
  await finish('design');
  await finish('review', 'Decision: Needs changes', false);
  // Another check is running on the reviewer, so the stages can't be sent back now.
  const saved = store.runs.get(run.id);
  stageOf(saved, 'review').checkRunning = true;
  store.runs.save(saved);
  const { running } = require('../lib/server/chat');
  stageOf(saved, 'review').gateConversationId = 'busy-check'; store.runs.save(saved);
  running.set('busy-check', new AbortController());
  const refused = await go('review', 'approve');
  running.delete('busy-check');
  assert.equal(refused.status, 409);
  const after = await get(run.id);
  assert.equal(stageOf(after, 'design').status, 'approved');
  assert.equal(stageOf(after, 'design').round, undefined);
  assert.equal(stageOf(after, 'review').status, 'review');
});

test('sendBack is the same send back the route uses, and refuses stages that are not ready', async () => {
  const { run, finish } = await newRun();
  await finish('design');
  const saved = store.runs.get(run.id);
  const pipeline = store.runs.get(run.id).pipelineDefinition;
  assert.match(sendBack(saved, pipeline.stages, 'review').error, /cannot be sent back/);
  assert.match(sendBack(saved, pipeline.stages, 'nope').error, /cannot be sent back/);
  // A traceability check still running on the stage: its findings would land on the next attempt.
  const checking = store.runs.get(run.id);
  stageOf(checking, 'design').checkRunning = true;
  assert.equal(sendBack(checking, pipeline.stages, 'design').error, 'Wait for the traceability check to finish first.');
  assert.equal(stageOf(checking, 'design').status, 'approved');
  const done = sendBack(saved, pipeline.stages, 'design');
  assert.equal(done.error, undefined);
  assert.equal(stageOf(done.run, 'design').status, 'rework');
});

test('a loop to a skipped stage is refused with a message that names it, and nothing changes', async () => {
  const { run, go, finish } = await newRun({ name: 'Optional author', stages: [
    stage('design', { optional: true }),
    stage('review', { choices: REVIEW, loops: { choice: 'Needs changes', to: 'design' } }),
  ] });
  // Skipping the optional author opens the gate, so the reviewer can still run.
  assert.equal((await go('design', 'skip')).status, 200);
  await finish('review', 'Decision: Needs changes', false);
  const refused = await go('review', 'approve');
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /"design" was skipped in this run/);
  assert.equal(stageOf(await get(run.id), 'review').status, 'review');
});

test('the loop note goes when the author is approved, and a one-round review asks differently', async () => {
  const { run, go, finish } = await newRun(loopDef(1));
  await finish('design');
  await finish('review', 'Decision: Needs changes', false);
  const asked = await go('review', 'approve');
  assert.equal(asked.status, 409);
  assert.equal(asked.data.error, 'This review allows one round. Continue anyway, or move on?');
  assert.equal((await go('review', 'approve', { loop: 'again' })).status, 200);
  assert.ok(stageOf(await get(run.id), 'design').loopFeedback);
  // The author fixes things in its chat instead of running again; approving it drops the stale note.
  const conversationId = stageOf(await get(run.id), 'design').conversationId;
  reply = 'Fixed.';
  await (await fetch(`${base}/api/chat`, { method: 'POST', headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId, message: 'Please fix it.' }) })).text();
  reply = 'Done';
  await runState(run.id, (r) => stageOf(r, 'design').status === 'review');
  const approved = await go('design', 'approve');
  assert.equal(approved.status, 200);
  assert.equal(stageOf(approved.data, 'design').loopFeedback, undefined);
});

test('a rerun that fails keeps the findings, so the next run is still told about them', async () => {
  const { readAudit } = require('../lib/server/run-audit');
  const { run, go, finish } = await newRun();
  await finish('design');
  await finish('review', 'Decision: Needs changes', false);
  assert.equal((await go('review', 'approve')).status, 200);
  const findings = stageOf(await get(run.id), 'review').outputPath;
  // The author runs again but saves no output: it goes back for rework and keeps the findings.
  fs.rmSync(stageOf(await get(run.id), 'design').outputPath);
  noOutput = true;
  assert.equal((await go('design', 'start')).status, 200);
  const failed = await runState(run.id, (r) => stageOf(r, 'design').status === 'rework').finally(() => { noOutput = false; });
  assert.equal(stageOf(failed, 'design').error, 'The stage did not create its output file.');
  assert.deepEqual(stageOf(failed, 'design').loopFeedback.file, findings);
  // The next run gets them in its instructions with the review file pinned, and they are used up once it reaches review.
  const before = calls.length;
  assert.equal((await go('design', 'start')).status, 200);
  const rerun = await runState(run.id, (r) => stageOf(r, 'design').status === 'review');
  const prompt = calls.slice(before).map((c) => c.prompt).find((p) => p.includes('Write design from'));
  assert.match(prompt.slice(prompt.lastIndexOf('Write design from')), /A reviewer sent this back\. Address the findings in "Lifecycle\/Loop run \d+\/review\.md", then save the output again\./);
  assert.ok(store.conversations.get(stageOf(rerun, 'design').conversationId).pinned_files.includes(findings));
  assert.equal(stageOf(rerun, 'design').loopFeedback, undefined);
  assert.deepEqual(readAudit(run.id).filter((e) => e.event === 'started' && e.stage === 'design').map((e) => !!e.detail.feedback), [false, true, true]);
});

test('on autopilot, resuming after a loop runs the author again with the findings, then the reviewer', async () => {
  const definition = loopDef();
  definition.stages = definition.stages.slice(0, 2);
  definition.stages[0].gate = false; // the author is approved by itself; the reviewer is a gate
  const { run, go, finish } = await newRun(definition);
  await finish('design');
  await finish('review', 'Decision: Needs changes\nBecause: the design skips errors.', false);
  assert.equal((await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true })).status, 200);
  const looped = await go('review', 'approve');
  assert.equal(looped.status, 200);
  assert.ok(looped.data.autopilotPaused, 'the send-back pauses autopilot');
  // While paused, the author waits for a person (the reviewer needs it approved first), so the Lifecycle badge counts it.
  assert.deepEqual(looped.data.waitingForYou, ['design']);
  const before = calls.length;
  reply = 'Decision: Looks good\nBecause: errors are handled now.';
  assert.equal((await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true })).status, 200);
  const done = await runState(run.id, (r) => stageOf(r, 'review').status === 'review' && !stageOf(r, 'review').counting);
  reply = 'Done';
  assert.match(calls[before].prompt, /Address the findings in "Lifecycle\/Loop run \d+\/review\.md"/);
  assert.equal(stageOf(done, 'design').status, 'approved');
  assert.equal(stageOf(done, 'design').round, 2);
  assert.equal(stageOf(done, 'review').decision, 'Looks good');
  assert.deepEqual(done.waitingForYou, ['review']);
});
