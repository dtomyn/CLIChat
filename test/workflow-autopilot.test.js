// Autopilot up to the next gate (plan 22): ready stages start by themselves, stages marked as not needing a person are
// approved automatically, and the run waits at gates and pauses when something needs attention.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-workflow-autopilot-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const calls = [];
// How the stand-in engine handles a stage, by stage id: { hold (a promise to wait for), delay (ms), fail (no output), reply }.
const behaviour = {};
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    calls.push(opts);
    const id = /^Write (\S+) from/.exec(opts.prompt)?.[1];
    const how = behaviour[id] || {};
    if (how.hold) await how.hold;
    if (how.delay) await new Promise((resolve) => setTimeout(resolve, how.delay));
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output && !how.fail) {
      const file = path.resolve(opts.cwd, JSON.parse(output[1]));
      fs.writeFileSync(file, `# ${id}\n\nWritten by the test engine.\n`);
      if (how.readOnly) fs.chmodSync(file, 0o444); // as if another program held the file
    }
    emit({ type: 'text', text: how.reply || 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => (id === 'fake' ? fake : originalGet(id));
const server = require('../server');
const store = require('../lib/store');
const { readAudit } = require('../lib/server/run-audit');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: JSON.parse(await res.text()) };
}
async function runState(id, predicate, what = 'the run') {
  for (let i = 0; i < 300; i++) {
    const { data } = await request(`/api/runs/${id}`);
    if (predicate(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

const stage = (id, extra = {}) => ({ id, name: `Stage ${id}`, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
const statuses = (run) => Object.fromEntries(run.stages.map((s) => [s.id, s.status]));
const events = (run, event) => readAudit(run.id).filter((e) => e.event === event);
let runs = 0;
async function newRun(stages, { autopilot = true, extra = {} } = {}) {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief');
  const created = await request('/api/pipelines', 'POST', { name: 'Autopilot flow', stages, ...extra });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const made = await request('/api/runs', 'POST', { pipelineId: created.data.id, name: `Autopilot run ${++runs}`, workspace, sources: [source], autopilot });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const go = (id, op, body = {}) => request(`/api/runs/${made.data.id}/stages/${id}/${op}`, 'POST', body);
  return { run: made.data, pipeline: created.data, go };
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

test('a stage can be marked as not needing a person; the default is a gate', async () => {
  const created = await request('/api/pipelines', 'POST', { name: 'Gates', stages: [stage('a', { gate: false }), stage('b', { gate: true }), stage('c')] });
  assert.equal(created.status, 200);
  assert.equal(created.data.stages[0].gate, false);
  assert.equal('gate' in created.data.stages[1], false, 'needing a person is the default, so it is not stored');
  assert.equal('gate' in created.data.stages[2], false);
  const bad = await request('/api/pipelines', 'POST', { name: 'Bad', stages: [stage('a', { gate: 'no' })] });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /needs a person's approval/);
});

test('with autopilot on, it runs stage 1, approves it automatically, starts stage 2 and stops at its review', async () => {
  const { run, go } = await newRun([stage('a', { gate: false }), stage('b'), stage('c', { gate: false })]);
  assert.deepEqual(run.autopilot.by, 'Reviewer');
  // The answer comes first and says autopilot is about to act; then the first stage starts by itself.
  assert.equal(stageOf(run, 'a').status, 'pending');
  assert.equal(run.autopilotBusy, true);
  await runState(run.id, (r) => stageOf(r, 'a').status !== 'pending', 'stage a to start');
  let now = await runState(run.id, (r) => stageOf(r, 'b').status === 'review', 'stage b in review');
  assert.deepEqual(statuses(now), { a: 'approved', b: 'review', c: 'pending' });
  const a = stageOf(now, 'a');
  assert.equal(a.approvedAuto, true);
  assert.equal(a.approvedBy, 'Reviewer');
  // The stamp is clearly different from a person's.
  const text = fs.readFileSync(a.outputPath, 'utf8');
  assert.match(text, /^> Approved automatically on \d{4}-\d{2}-\d{2}T\S+ \(autopilot started by Reviewer\)\n\n# a/);
  assert.doesNotMatch(text, /^> Approved by/);
  // The gate waits for a person, and the run says so.
  await settle();
  now = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(stageOf(now, 'b').status, 'review');
  assert.deepEqual(now.waitingForYou, ['b']);
  assert.deepEqual((await request('/api/runs')).data.find((r) => r.id === run.id).waitingForYou, ['b']);
  // The record names the person who started autopilot, marked as automatic, and keeps the version.
  const approved = events(run, 'approved');
  assert.equal(approved.length, 1);
  assert.equal(approved[0].by, 'Reviewer');
  assert.equal(approved[0].detail.auto, true);
  assert.ok(fs.existsSync(path.join(path.dirname(a.outputPath), '.history', 'a-v1.md')));
  assert.deepEqual(events(run, 'started').map((e) => [e.stage, !!e.detail.auto]), [['a', true], ['b', true]]);
  // A person approves the gate; the next stage starts and, not being a gate, is approved too.
  const ok = await go('b', 'approve');
  assert.equal(ok.status, 200);
  now = await runState(run.id, (r) => stageOf(r, 'c').status === 'approved', 'stage c approved');
  assert.match(fs.readFileSync(stageOf(now, 'b').outputPath, 'utf8'), /^> Approved by Reviewer on /);
  assert.equal(stageOf(now, 'b').approvedAuto, undefined);
  assert.deepEqual(now.waitingForYou, []);
  // History words.
  const history = (await request(`/api/runs/${run.id}/history`)).data;
  assert.ok(history.events.some((e) => e.event === 'approved' && /Approved automatically \(autopilot\) as version 1/.test(e.text)));
  assert.ok(history.events.some((e) => e.event === 'autopilot' && /Autopilot turned on/.test(e.text)));
});

test('with autopilot off, nothing starts by itself and nothing is approved automatically', async () => {
  const { run, go } = await newRun([stage('a', { gate: false }), stage('b', { gate: false })], { autopilot: false });
  assert.equal(run.autopilot, undefined);
  await settle();
  assert.deepEqual(statuses((await request(`/api/runs/${run.id}`)).data), { a: 'pending', b: 'pending' });
  assert.equal((await go('a', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting);
  await settle();
  const now = (await request(`/api/runs/${run.id}`)).data;
  assert.deepEqual(statuses(now), { a: 'review', b: 'pending' });
  assert.deepEqual(now.waitingForYou, ['a'], 'without autopilot every stage in review waits for a person');
  assert.equal(events(run, 'autopilot').length, 0);
});

test('a stage that ends in rework pauses the run, nothing else starts, and a person resumes it', async () => {
  behaviour.x = { fail: true };
  behaviour.a = { delay: 250 };
  // a and x run side by side; x fails first, so a is left for a person and b doesn't start.
  const { run, go } = await newRun([stage('a', { gate: false }), stage('b', { gate: false }), stage('x', { after: [], gate: false })]);
  let now = await runState(run.id, (r) => stageOf(r, 'a').status === 'review' && !stageOf(r, 'a').counting, 'stage a in review');
  await settle();
  now = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(stageOf(now, 'x').status, 'rework');
  assert.deepEqual(now.autopilotPaused && { reason: now.autopilotPaused.reason, stage: now.autopilotPaused.stage }, { reason: 'Stage x needs attention', stage: 'x' });
  assert.ok(now.autopilot, 'autopilot stays on while paused');
  assert.equal(stageOf(now, 'a').status, 'review', 'nothing is approved while paused');
  assert.equal(stageOf(now, 'b').status, 'pending', 'nothing else starts');
  assert.deepEqual(now.waitingForYou, ['a', 'x'], 'the failed stage waits for a person too');
  assert.ok(events(run, 'autopilot').some((e) => e.detail.action === 'paused' && e.by === 'Lumen'));
  // Resuming is a person's action: it approves a and starts b.
  delete behaviour.x; delete behaviour.a;
  const resumed = await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.autopilotPaused, undefined);
  now = await runState(run.id, (r) => stageOf(r, 'b').status === 'approved', 'stage b approved');
  assert.equal(stageOf(now, 'x').status, 'rework', 'a stage in rework is left for a person to run again');
  assert.deepEqual(events(run, 'autopilot').map((e) => e.detail.action), ['on', 'paused', 'resumed']);
  assert.equal(events(run, 'autopilot').at(-1).by, 'Reviewer');
  assert.ok((await request(`/api/runs/${run.id}`)).data.waitingForYou.includes('x'), 'a failed stage still waits for a person');
  // Sending a stage back is rework too: it pauses autopilot, and the stage waits for a person while paused.
  const sent = await go('b', 'rework');
  assert.equal(sent.status, 200);
  assert.equal(sent.data.autopilotPaused.reason, 'Stage b needs attention');
  assert.ok(sent.data.waitingForYou.includes('b'));
  // It didn't fail, so resuming runs it again (and approves it, since it doesn't need a person).
  await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true });
  now = await runState(run.id, (r) => stageOf(r, 'b').status === 'approved', 'stage b run again and approved');
  assert.equal(stageOf(now, 'x').status, 'rework');
});

test('stages autopilot leaves for a person: no decision, a set decision, a loop choice, a blocking check, unapproved inputs', async () => {
  const choices = ['Needs changes', 'Looks good'];
  // No decision stated.
  let made = await newRun([stage('d', { gate: false, choices })]);
  let now = await runState(made.run.id, (r) => stageOf(r, 'd').status === 'review' && !stageOf(r, 'd').counting);
  await settle();
  now = (await request(`/api/runs/${made.run.id}`)).data;
  assert.equal(stageOf(now, 'd').status, 'review');
  assert.deepEqual(now.waitingForYou, ['d']);
  assert.equal(now.autopilotWhy.d, 'The agent did not state a decision.');
  // A person who sets the decision is reviewing the stage, so they approve it.
  assert.equal((await made.go('d', 'decide', { decision: 'Looks good' })).status, 200);
  await settle();
  now = (await request(`/api/runs/${made.run.id}`)).data;
  assert.equal(stageOf(now, 'd').status, 'review');
  assert.equal(now.autopilotWhy.d, 'A person set its decision.');
  // A decision the agent stated is approved automatically.
  behaviour.e = { reply: 'Decision: Looks good\nBecause: fine.' };
  made = await newRun([stage('e', { gate: false, choices })]);
  now = await runState(made.run.id, (r) => stageOf(r, 'e').status === 'approved', 'stage e approved');
  assert.match(fs.readFileSync(stageOf(now, 'e').outputPath, 'utf8'), /^> Approved automatically on .*\n> Decision: Looks good\. Because: fine\.\n/);
  // The loop choice needs a person.
  behaviour.r = { reply: 'Decision: Needs changes' };
  made = await newRun([stage('w', { gate: false }), stage('r', { gate: false, choices, loops: { choice: 'Needs changes', to: 'w' } })]);
  now = await runState(made.run.id, (r) => stageOf(r, 'r').status === 'review' && !stageOf(r, 'r').counting, 'reviewer in review');
  await settle();
  now = (await request(`/api/runs/${made.run.id}`)).data;
  assert.equal(stageOf(now, 'w').status, 'approved');
  assert.equal(stageOf(now, 'r').status, 'review');
  assert.match(now.autopilotWhy.r, /sends work back/);
  delete behaviour.e; delete behaviour.r;
  // A check on the counted facts that blocks approval.
  made = await newRun([stage('f', { gate: false })], { extra: { gateCheck: { blockOn: [{ fact: 'wordCount', op: '>', value: 0 }] } } });
  now = await runState(made.run.id, (r) => stageOf(r, 'f').status === 'review' && stageOf(r, 'f').facts, 'facts counted');
  await settle();
  now = (await request(`/api/runs/${made.run.id}`)).data;
  assert.equal(stageOf(now, 'f').status, 'review');
  assert.equal(now.autopilotWhy.f, 'A check blocks its approval.');
});

test('a stage built on unapproved inputs is not approved automatically', () => {
  const { autoApproveBlocker, waitingForYou } = require('../lib/server/autopilot');
  const pipeline = { stages: [{ id: 'a', gate: false }, { id: 'b' }] };
  const run = { autopilot: { by: 'Pat', at: 1 }, stages: [{ id: 'a', status: 'review', facts: { values: {} }, unapprovedInputs: true }, { id: 'b', status: 'review', facts: { values: {} } }] };
  assert.match(autoApproveBlocker(run, pipeline, run.stages[0]).reason, /not approved/);
  assert.match(autoApproveBlocker(run, pipeline, run.stages[1]).reason, /person's approval/);
  // Facts still being counted: autopilot is about to decide, so nobody is waited for yet.
  run.stages[0] = { id: 'a', status: 'review', counting: true };
  assert.equal(autoApproveBlocker(run, pipeline, run.stages[0]).wait, true);
  assert.deepEqual(waitingForYou(run, pipeline), ['b']);
  run.stages[0] = { id: 'a', status: 'review', factsUncounted: true };
  assert.match(autoApproveBlocker(run, pipeline, run.stages[0]).reason, /couldn't count/);
  // Lumen restarted while counting: no mark, no facts. Nothing will count them by itself, so a person decides.
  run.stages[0] = { id: 'a', status: 'review' };
  assert.match(autoApproveBlocker(run, pipeline, run.stages[0]).reason, /couldn't count/);
  assert.equal(autoApproveBlocker(run, pipeline, run.stages[0]).wait, undefined);
  assert.deepEqual(waitingForYou(run, pipeline), ['a', 'b']);
  run.stages[0] = { id: 'a', status: 'review', facts: { values: {} } };
  assert.equal(autoApproveBlocker(run, pipeline, run.stages[0]).reason, '');
  assert.match(autoApproveBlocker({ ...run, autopilotPaused: { reason: 'x' } }, pipeline, run.stages[0]).reason, /paused/);
  // A traceability check still running: autopilot waits for its findings.
  run.stages[0] = { id: 'a', status: 'review', facts: { values: {} }, checkRunning: true };
  assert.match(autoApproveBlocker(run, pipeline, run.stages[0]).reason, /check is still running/);
  assert.equal(autoApproveBlocker(run, pipeline, run.stages[0]).wait, true);
});

test('at most three stages of a run run at once', async () => {
  // The stages wait until the first three are seen running, so a slow poll can't miss them (one finishing first).
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) behaviour[id] = { hold, delay: 120 };
  const { run } = await newRun(['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => stage(id, { after: [] })));
  const first = await runState(run.id, (r) => r.stages.some((s) => s.status === 'running'), 'the first stages to start');
  assert.equal(first.stages.filter((s) => s.status === 'running').length, 3);
  await settle();
  assert.equal((await request(`/api/runs/${run.id}`)).data.stages.filter((s) => s.status === 'running').length, 3, 'no fourth stage starts while three run');
  release();
  let most = 0;
  const done = await (async () => {
    for (let i = 0; i < 400; i++) {
      const { data } = await request(`/api/runs/${run.id}`);
      most = Math.max(most, data.stages.filter((s) => s.status === 'running').length);
      // A stage in review whose facts are still being counted isn't waiting for anyone yet: wait for the counts too.
      if (data.stages.every((s) => s.status === 'review' && !s.counting)) return data;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Timed out');
  })();
  assert.ok(most <= 3, `at most 3 running, saw ${most}`);
  assert.equal(events(run, 'started').length, 5, 'the rest started as the first ones finished');
  assert.deepEqual(done.waitingForYou.length, 5);
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) delete behaviour[id];
});

test('an automatic approval that fails pauses autopilot and leaves no stamp on the stage in review', async () => {
  // The output can't be written (read-only, as when Word or OneDrive holds it): the stamp fails.
  behaviour.ro = { readOnly: true };
  const { run, go } = await newRun([stage('ro', { gate: false })]);
  let now = await runState(run.id, (r) => r.autopilotPaused, 'autopilot to pause');
  delete behaviour.ro;
  const ro = stageOf(now, 'ro');
  assert.equal(ro.status, 'review');
  assert.match(now.autopilotPaused.reason, /^Stage ro couldn't be approved automatically: /);
  assert.equal(now.autopilotPaused.stage, 'ro');
  assert.doesNotMatch(fs.readFileSync(ro.outputPath, 'utf8'), /Approved/);
  assert.equal(events(run, 'approved').length, 0);
  assert.deepEqual(now.waitingForYou, ['ro'], 'a person is waited for');
  fs.chmodSync(ro.outputPath, 0o644);
  assert.equal((await go('ro', 'approve')).status, 200, 'a person can approve it once the file is free');

  // The stamp is written but saving the run then fails: the output goes back to how it was.
  const { run: second } = await newRun([stage('sv', { gate: false })], { autopilot: false });
  assert.equal((await request(`/api/runs/${second.id}/stages/sv/start`, 'POST')).status, 200);
  await runState(second.id, (r) => stageOf(r, 'sv').status === 'review' && stageOf(r, 'sv').facts, 'stage sv counted');
  const save = store.runs.save;
  let thrown = 0;
  store.runs.save = (r) => {
    if (r.id === second.id && stageOf(r, 'sv').status === 'approved' && !thrown++) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return save(r);
  };
  try {
    assert.equal((await request(`/api/runs/${second.id}/autopilot`, 'POST', { on: true })).status, 200);
    now = await runState(second.id, (r) => r.autopilotPaused, 'autopilot to pause');
  } finally { store.runs.save = save; }
  assert.equal(thrown, 1);
  const sv = stageOf(now, 'sv');
  assert.equal(sv.status, 'review');
  assert.match(now.autopilotPaused.reason, /couldn't be approved automatically: EBUSY/);
  assert.equal(fs.readFileSync(sv.outputPath, 'utf8'), '# sv\n\nWritten by the test engine.\n', 'the stamp was taken off again');
  assert.equal(events(second, 'approved').length, 0);
});

test('advance is safe to call twice: a stage is started once', async () => {
  const { advance } = require('../lib/server/lifecycle');
  behaviour.s = { delay: 100 };
  const { run } = await newRun([stage('s')], { autopilot: false });
  const saved = store.runs.get(run.id);
  saved.autopilot = { by: 'Reviewer', at: Date.now() };
  store.runs.save(saved);
  await Promise.all([advance(run.id), advance(run.id), advance(run.id)]);
  await advance(run.id);
  assert.equal(events(run, 'started').length, 1);
  await runState(run.id, (r) => stageOf(r, 's').status === 'review');
  delete behaviour.s;
});

test('autopilot pauses when the engine is not available, and needs a name to turn on', async () => {
  const { run } = await newRun([stage('a')], { autopilot: false });
  store.settings.set({ providerId: 'no-such-engine' });
  try {
    const on = await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true });
    assert.equal(on.status, 200);
    const paused = await runState(run.id, (r) => r.autopilotPaused, 'autopilot to pause');
    assert.match(paused.autopilotPaused.reason, /AI engine is not available/);
    assert.equal(stageOf(paused, 'a').status, 'pending');
    assert.equal(paused.autopilotBusy, undefined, 'a paused run is not about to act');
  } finally { store.settings.set({ providerId: 'fake' }); }
  const off = await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: false });
  assert.equal(off.data.autopilot, undefined);
  assert.equal(off.data.autopilotPaused, undefined);
  assert.equal(events(run, 'autopilot').at(-1).detail.action, 'off');
  store.settings.set({ userName: '' });
  try {
    const noName = await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true });
    assert.equal(noName.status, 400);
    assert.match(noName.data.error, /Set your name in Settings/);
    const source = path.join(workspace, 'brief.md');
    const create = await request('/api/runs', 'POST', { pipelineId: run.pipelineId, name: 'No name run', workspace, sources: [source], autopilot: true });
    assert.equal(create.status, 400);
  } finally { store.settings.set({ userName: 'Reviewer' }); }
});

test('after a restart an interrupted stage pauses autopilot, and nothing starts by itself', async () => {
  const { run } = await newRun([stage('a'), stage('b', { after: [] })], { autopilot: false });
  const saved = store.runs.get(run.id);
  saved.autopilot = { by: 'Reviewer', at: Date.now() };
  // As left by a server that stopped while stage a was running.
  saved.stages[0].status = 'running'; saved.stages[0].conversationId = 'gone';
  store.runs.save(saved);
  const now = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(stageOf(now, 'a').status, 'rework');
  assert.equal(now.autopilotPaused.reason, 'Stage a needs attention');
  await settle();
  assert.equal(stageOf((await request(`/api/runs/${run.id}`)).data, 'b').status, 'pending');
});

test('the run record, gate pack and published stamp say a stage was approved automatically', async () => {
  const { approvalOf } = require('../tools/publish');
  const { stripStamp } = require('../lib/server/stage-output');
  const { countFacts } = require('../lib/server/stage-facts');
  const stamp = '> Approved automatically on 2026-12-01T10:00:00.000Z (autopilot started by Pat Lee)\n> Decision: Go.\n\n# Body\n';
  assert.deepEqual({ ...approvalOf(stamp), body: undefined }, { approver: 'Pat Lee (autopilot)', approvedAt: '2026-12-01T10:00:00.000Z', auto: true, body: undefined });
  assert.equal(stripStamp(stamp), '# Body\n');
  assert.equal(countFacts({ output: { name: 'o.md', text: stamp } }).values.wordCount, 1, 'the stamp is not counted');
  const { run, go } = await newRun([stage('a', { gate: false }), stage('b')]);
  await runState(run.id, (r) => stageOf(r, 'b').status === 'review' && !stageOf(r, 'b').counting);
  assert.equal((await go('b', 'approve')).status, 200);
  const record = await request(`/api/runs/${run.id}/record`, 'POST', {});
  assert.equal(record.status, 200);
  const md = fs.readFileSync(record.data.files[0], 'utf8');
  assert.match(md, /\| Stage a \| v1 \| Reviewer \(autopilot\) \|/);
  const pack = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(pack.status, 200, JSON.stringify(pack.data));
  assert.ok(pack.data.openItems.some((o) => o.type === 'Approved automatically' && o.item === 'Stage a'));
  assert.ok(pack.data.approvals.some((a) => /Reviewer \(autopilot\)/.test(JSON.stringify(a))));
});

// ------------------------------------------------------------------ Final review fixes

test('"Count again" lets autopilot approve a stage whose facts could not be counted', async () => {
  const { run, go } = await newRun([stage('u', { gate: false })], { autopilot: false });
  assert.equal((await go('u', 'start')).status, 200);
  await runState(run.id, (r) => stageOf(r, 'u').status === 'review' && stageOf(r, 'u').facts && !stageOf(r, 'u').counting, 'stage u counted');
  // As if counting had failed, with autopilot on: autopilot leaves the stage for a person and isn't about to act.
  const saved = store.runs.get(run.id);
  delete stageOf(saved, 'u').facts; stageOf(saved, 'u').factsUncounted = true;
  saved.autopilot = { by: 'Reviewer', at: Date.now() };
  store.runs.save(saved);
  let now = (await request(`/api/runs/${run.id}`)).data;
  assert.match(now.autopilotWhy.u, /couldn't count/);
  assert.equal(now.autopilotBusy, undefined);
  // Counting again succeeds, and autopilot approves the stage by itself (the run is read from the store here, since
  // reading it through the API would let autopilot act too).
  const counted = await go('u', 'facts');
  assert.equal(counted.status, 200, JSON.stringify(counted.data));
  let approved = null;
  for (let i = 0; i < 300 && !approved; i++) {
    const r = store.runs.get(run.id);
    if (stageOf(r, 'u').status === 'approved') approved = r; else await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(approved, 'stage u approved by autopilot');
  assert.equal(stageOf(approved, 'u').approvedAuto, true);
  await settle();
  now = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(now.autopilotBusy, undefined, 'nothing is left for autopilot to do');
});

test('reading a run lets autopilot act when it is about to act but nothing else would make it', async () => {
  const { run } = await newRun([stage('n1', { gate: false })], { autopilot: false });
  // Autopilot on, saved without the step that follows it (as when Lumen closed right after turning it on).
  const saved = store.runs.get(run.id);
  saved.autopilot = { by: 'Reviewer', at: Date.now() };
  store.runs.save(saved);
  await settle();
  assert.equal(stageOf(store.runs.get(run.id), 'n1').status, 'pending', 'nothing moves until the run is read');
  const view = (await request(`/api/runs/${run.id}`)).data;
  assert.equal(view.autopilotBusy, true);
  await runState(run.id, (r) => stageOf(r, 'n1').status === 'approved', 'stage n1 started and approved by autopilot');
});

test('the run list reads a summary of each run: no workflow copy, facts or stage details', async () => {
  const { run } = await newRun([stage('s1'), stage('s2', { gate: false })]);
  await runState(run.id, (r) => stageOf(r, 's1').status === 'review' && !stageOf(r, 's1').counting, 'stage s1 in review');
  await settle();
  const { status, data } = await request('/api/runs?summary=1');
  assert.equal(status, 200);
  const one = data.find((r) => r.id === run.id);
  assert.deepEqual(Object.keys(one).sort(), ['autopilot', 'counts', 'createdAt', 'id', 'name', 'pipelineId', 'updatedAt', 'waitingForYou', 'waitingNames', 'workflow']);
  assert.deepEqual(one.counts, { total: 2, pending: 1, running: 0, review: 1, rework: 0, approved: 0, skipped: 0 });
  assert.deepEqual([one.waitingForYou, one.waitingNames, one.autopilot, one.workflow], [['s1'], ['Stage s1'], 'on', 'Autopilot flow']);
  for (const r of data) assert.equal('pipelineDefinition' in r || 'stages' in r, false);
  // The full list is still there for other readers.
  const full = (await request('/api/runs')).data.find((r) => r.id === run.id);
  assert.ok(full.pipelineDefinition && full.stages);
  // Paused and off read in plain words.
  assert.equal((await request(`/api/runs/${run.id}/stages/s1/rework`, 'POST')).status, 200);
  assert.equal((await request('/api/runs?summary=1')).data.find((r) => r.id === run.id).autopilot, 'paused');
});

test('a stage whose chat is replying is not counted as autopilot about to act', () => {
  const { autopilotBusy } = require('../lib/server/lifecycle');
  const { running } = require('../lib/server/chat');
  const run = { id: 'busy-check', autopilot: { by: 'Pat', at: 1 }, pipelineDefinition: { stages: [{ id: 'a', gate: false }] },
    stages: [{ id: 'a', status: 'review', conversationId: 'replying-chat', facts: { values: {} } }] };
  assert.equal(autopilotBusy(run), true);
  running.set('replying-chat', new AbortController());
  try { assert.equal(autopilotBusy(run), false); } finally { running.delete('replying-chat'); }
});

// The saved run, read without going through the server (reading a run through it also lets autopilot act).
async function savedState(id, predicate, what) {
  for (let i = 0; i < 300; i++) {
    const run = store.runs.get(id);
    if (run && predicate(run)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const counted = (id) => (r) => stageOf(r, id).status === 'review' && stageOf(r, id).facts && !stageOf(r, id).counting;

test('autopilot carries on by itself once a traceability check it waited for has finished', async () => {
  behaviour.chk = { delay: 200 };
  const { run, go } = await newRun([stage('t', { gate: false })], { autopilot: false, extra: { gateCheck: { assistantId: 'requirements-refiner', prompt: 'Write chk from {{prev}} for {{current}}' } } });
  try {
    assert.equal((await go('t', 'start')).status, 200);
    await savedState(run.id, counted('t'), 'stage t counted');
    assert.equal((await go('t', 'check')).status, 200);
    assert.equal((await request(`/api/runs/${run.id}/autopilot`, 'POST', { on: true })).status, 200);
    assert.equal(stageOf(store.runs.get(run.id), 't').status, 'review', 'autopilot waits for the check');
    const done = await savedState(run.id, (r) => stageOf(r, 't').status === 'approved', 'autopilot to approve t once the check finished');
    assert.equal(stageOf(done, 't').approvedAuto, true);
    assert.equal(stageOf(done, 't').checkSummary, 'Done');
  } finally { delete behaviour.chk; }
});

test('a "$" in the run name or a source file name reaches the instructions as it is', async () => {
  const source = path.join(workspace, "brief $& $' $$.md");
  fs.writeFileSync(source, '# Brief');
  const created = await request('/api/pipelines', 'POST', { name: 'Dollar flow', stages: [stage('d1'), stage('d2')], gateCheck: { assistantId: 'requirements-refiner', prompt: 'Check {{current}} against {{prev}}.' } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const made = await request('/api/runs', 'POST', { pipelineId: created.data.id, name: "Costs $& $' $$ run", workspace, sources: [source] });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const id = made.data.id, go = (stageId, op) => request(`/api/runs/${id}/stages/${stageId}/${op}`, 'POST', {});
  const rel = (p) => JSON.stringify(path.relative(workspace, p));
  const before = calls.length;
  assert.equal((await go('d1', 'start')).status, 200);
  const d1 = stageOf(await savedState(id, counted('d1'), 'stage d1 in review'), 'd1');
  assert.ok(d1.outputPath.includes("Costs $& $' $$ run"));
  assert.ok(calls.slice(before).some((c) => c.prompt.startsWith(`Write d1 from  ${rel(source)}`)), 'the source keeps its name');
  // The traceability check names the output and its inputs the same way.
  assert.equal((await go('d1', 'check')).status, 200);
  await savedState(id, (r) => !stageOf(r, 'd1').checkRunning, 'the check to finish');
  assert.ok(calls.slice(before).some((c) => c.prompt === `Check ${rel(d1.outputPath)} against ${rel(source)}.`), 'the check names the files as they are');
  assert.equal((await go('d1', 'approve')).status, 200);
  assert.equal((await go('d2', 'start')).status, 200);
  await savedState(id, counted('d2'), 'stage d2 in review');
  assert.ok(calls.slice(before).some((c) => c.prompt.startsWith(`Write d2 from ${rel(d1.outputPath)} ${rel(source)}`)), 'the earlier output keeps its name');
});

test('a stage whose output another program holds as its turn ends says which file to close', async () => {
  behaviour.lk = { readOnly: true }; // as if Word held the file: the "unapproved inputs" label can't be written
  const { run, go } = await newRun([stage('first'), stage('lk')], { autopilot: false });
  let file;
  try {
    assert.equal((await go('first', 'start')).status, 200);
    await savedState(run.id, counted('first'), 'stage first in review');
    // Started before "first" is approved, so its output is to be labelled as based on unapproved inputs.
    assert.equal((await go('lk', 'start', { override: true })).status, 200);
    const now = await savedState(run.id, (r) => stageOf(r, 'lk').status === 'rework', 'stage lk back for rework');
    file = stageOf(now, 'lk').outputPath;
    assert.equal(stageOf(now, 'lk').error, 'Close lk.md in Word or Excel, then continue in the stage chat or run the stage again.');
    assert.deepEqual(events(run, 'finished').filter((e) => e.stage === 'lk').map((e) => [e.by, e.detail.status]), [['agent', 'rework']]);
  } finally {
    delete behaviour.lk;
    if (file) fs.chmodSync(file, 0o644);
  }
});
