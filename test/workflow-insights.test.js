// Plan 26: insights across lifecycle runs (part A) and re-baselining a run (part B).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-workflow-insights-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
// The stand-in engine writes each stage's output: the text queued for that output file, or a short draft.
const queued = new Map();
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) {
      const file = path.resolve(opts.cwd, JSON.parse(output[1]));
      fs.writeFileSync(file, queued.get(path.basename(file)) || '# Draft\n\nWritten again.\n');
    }
    emit({ type: 'text', text: 'Done' });
  },
};
const originalGet = registry.get;
registry.get = (id) => id === 'fake' ? fake : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
const runAudit = require('../lib/server/run-audit');
const { workflowInsights, finishedFromLog } = require('../lib/server/workflow-insights');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: JSON.parse(await res.text()) };
}

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Pat Reviewer' });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------ part A: fixture logs

const MIN = 60000;
// A workflow of four stages: Review decides Approve or Changes, and Changes sends work back to Design.
const FLOW = { id: 'flow-a', name: 'Design flow', emoji: '🧭', stages: [
  { id: 'req', name: 'Requirements' }, { id: 'design', name: 'Design' },
  { id: 'review', name: 'Review', choices: ['Approve', 'Changes'], loops: { choice: 'Changes', to: 'design', max: 3 } }, { id: 'build', name: 'Build' }] };
const ev = (run, minute, event, stage, by, detail = {}) => ({ at: minute * MIN, run, stage, event, by, detail });
// A stage that starts, runs for `running` minutes, waits `waiting` minutes and is approved.
const pass = (run, stage, start, running, waiting, detail = {}) => [
  ev(run, start, 'started', stage, 'Pat', { round: 1 }),
  ev(run, start + running, 'finished', stage, 'agent', { status: 'review', via: 'run' }),
  ev(run, start + running + waiting, 'approved', stage, 'Pat', { version: 1, ...detail }),
];
const created = (run, minute = 0, flow = FLOW) => ev(run, minute, 'created', null, 'Pat', { pipeline: flow.id, pipelineName: flow.name, stages: flow.stages.length, sources: 1 });
const runFile = (id, statuses, flow = FLOW, createdAt = 0) => ({ id, name: `Run ${id}`, pipelineId: flow.id, pipelineDefinition: flow, createdAt,
  stages: flow.stages.map((s, i) => ({ id: s.id, status: statuses[i] || 'approved' })) });

function fixture() {
  const audits = [
    // r1: Requirements is sent back after both it and Design were approved; both are redone.
    { runId: 'r1', events: [created('r1'), ...pass('r1', 'req', 0, 10, 20), ...pass('r1', 'design', 31, 10, 9),
      ev('r1', 60, 'sent-back', 'req', 'Pat', { from: 'approved', cascade: ['design'] }),
      ...pass('r1', 'req', 61, 5, 4), ...pass('r1', 'design', 71, 5, 4),
      ev('r1', 81, 'started', 'review', 'Pat'), ev('r1', 86, 'finished', 'review', 'agent', { status: 'review' }), ev('r1', 86, 'decided', 'review', 'agent', { choice: 'Approve' }),
      ev('r1', 90, 'approved', 'review', 'Pat', { version: 1, decision: 'Approve' }), ...pass('r1', 'build', 91, 5, 4)] },
    // r2: autopilot approves Requirements; Review sends Design back round its loop once; a person changes the decision.
    { runId: 'r2', events: [created('r2'), ...pass('r2', 'req', 0, 5, 1, { auto: true }), ...pass('r2', 'design', 10, 10, 5),
      ev('r2', 30, 'started', 'review', 'Pat'), ev('r2', 35, 'finished', 'review', 'agent', { status: 'review' }), ev('r2', 35, 'decided', 'review', 'agent', { choice: 'Changes' }),
      ev('r2', 40, 'sent-back', 'design', 'Pat', { loop: true, from: 'review', round: 2, cascade: ['review'] }),
      ...pass('r2', 'design', 41, 5, 4),
      ev('r2', 51, 'started', 'review', 'Pat'), ev('r2', 56, 'finished', 'review', 'agent', { status: 'review' }), ev('r2', 56, 'decided', 'review', 'agent', { choice: 'Changes' }),
      ev('r2', 58, 'decided', 'review', 'Pat', { choice: 'Approve', changedFrom: 'Changes' }), ev('r2', 60, 'approved', 'review', 'Pat', { version: 1, decision: 'Approve' }),
      ...pass('r2', 'build', 61, 5, 4)] },
    // r3: Build starts before Review is approved and is approved anyway past a check.
    { runId: 'r3', events: [created('r3'), ...pass('r3', 'req', 0, 4, 2), ...pass('r3', 'design', 10, 4, 2),
      ev('r3', 20, 'started', 'review', 'Pat'), ev('r3', 25, 'finished', 'review', 'agent', { status: 'review' }),
      ev('r3', 26, 'override', 'build', 'Pat', { kind: 'start', waitingFor: ['review'] }), ...pass('r3', 'build', 26, 4, 30),
      ev('r3', 59, 'override', 'build', 'Pat', { kind: 'gate', reason: 'Known gap', blocked: ['x'] }),
      ev('r3', 60, 'approved', 'review', 'Pat', { version: 1, decision: 'Approve' })] },
    { runId: 'r4', events: [created('r4'), ...pass('r4', 'req', 0, 4, 2), ...pass('r4', 'design', 10, 4, 2), ...pass('r4', 'review', 20, 4, 2, { decision: 'Approve' }), ...pass('r4', 'build', 30, 4, 2)] },
    // r5 hasn't finished: Build is still pending, so nothing in it counts.
    { runId: 'r5', events: [created('r5'), ...pass('r5', 'req', 0, 400, 400), ev('r5', 900, 'sent-back', 'req', 'Pat', { from: 'approved', cascade: [] })] },
    // r6 is the only run of another workflow, and it hasn't finished.
    { runId: 'r6', events: [created('r6', 0, { id: 'flow-b', name: 'Other', stages: [{ id: 'x' }] }), ev('r6', 1, 'started', 'x', 'Pat')] },
  ];
  const runs = [runFile('r1', [], FLOW, 1), runFile('r2', [], FLOW, 2), runFile('r3', [], FLOW, 3), runFile('r4', [], FLOW, 4),
    runFile('r5', ['rework', 'pending', 'pending', 'pending'], FLOW, 5), runFile('r6', ['running'], { id: 'flow-b', name: 'Other', stages: [{ id: 'x', name: 'X' }] }, 6),
    // r7 finished before Lumen kept run records: it has no log and adds nothing.
    runFile('r7', [], FLOW, 7)];
  return { audits, runs };
}
const stageIn = (flow, id) => flow.stages.find((s) => s.id === id);

test('a stage sent back in 2 of 4 finished runs shows 50%, linked to those two runs, with the stage that caused it', () => {
  const { workflows, runNames } = workflowInsights({ ...fixture(), pipelines: [FLOW] });
  assert.equal(workflows.length, 1, 'only the workflow with finished runs is listed');
  const flow = workflows[0];
  assert.deepEqual(flow.runs, ['r1', 'r2', 'r3', 'r4']);
  assert.equal(runNames.r1, 'Run r1');
  const design = stageIn(flow, 'design').sentBack;
  assert.equal(design.rate, 50);
  assert.deepEqual(design.runs.sort(), ['r1', 'r2']);
  assert.equal(design.of, 4);
  assert.equal(design.approvals, 2);
  // Once because Requirements was sent back (cascade), once because Review's loop sent it back.
  assert.equal(design.cause.name, 'Requirements');
  assert.equal(design.cause.count, 1);
  const req = stageIn(flow, 'req').sentBack;
  assert.deepEqual([req.rate, req.runs, req.cause.self], [25, ['r1'], true]);
  // Review was waiting for review when the loop took it back: that isn't an approval sent back.
  assert.deepEqual([stageIn(flow, 'review').sentBack.rate, stageIn(flow, 'build').sentBack.rate], [0, 0]);
});

test('time in a stage: running from started to finished, waiting from finished to approved or sent back; median and slowest', () => {
  const flow = workflowInsights({ ...fixture(), pipelines: [FLOW] }).workflows[0];
  const req = stageIn(flow, 'req');
  // Running: r1 10 and 5, r2 5, r3 4, r4 4 → median 5; slowest r1.
  assert.deepEqual([req.running.median, req.running.slowest, req.running.count], [5 * MIN, { ms: 10 * MIN, run: 'r1' }, 5]);
  // Waiting: r1 20 and 4, r3 2, r4 2; autopilot's approval in r2 waited for no one.
  assert.deepEqual([req.waiting.median, req.waiting.slowest.ms, req.waiting.count], [3 * MIN, 20 * MIN, 4]);
  assert.deepEqual(req.waiting.runs, ['r1', 'r3', 'r4']);
  // Review waited 5 minutes in r2 before its loop sent it back, then 4 more.
  const review = stageIn(flow, 'review');
  assert.ok(review.waiting.count >= 4);
  assert.equal(stageIn(flow, 'build').waiting.slowest.run, 'r3');
});

test('overrides, decisions and review rounds come from the record', () => {
  const flow = workflowInsights({ ...fixture(), pipelines: [{ ...FLOW, name: 'Design flow (renamed)' }] }).workflows[0];
  assert.equal(flow.name, 'Design flow (renamed)', 'the current name of the workflow');
  assert.deepEqual(flow.overrides, { start: { count: 1, runs: ['r3'] }, gate: { count: 1, runs: ['r3'] } });
  const d = stageIn(flow, 'review').decisions;
  assert.deepEqual(d.choices.find((c) => c.choice === 'Approve'), { choice: 'Approve', count: 4, runs: ['r1', 'r2', 'r3', 'r4'] });
  // The loop choice in r2 sent work back instead of approving, but it was made.
  assert.deepEqual(d.choices.find((c) => c.choice === 'Changes'), { choice: 'Changes', count: 1, runs: ['r2'] });
  assert.equal(d.agent, 3);
  assert.deepEqual(d.changed, { count: 1, runs: ['r2'] });
  // Design is the loop's target: one round in r1, r3 and r4, two in r2.
  const rounds = stageIn(flow, 'design').rounds;
  assert.deepEqual([rounds.average, rounds.max, rounds.runs, rounds.of], [1.3, 2, ['r2'], 4]);
  assert.equal(stageIn(flow, 'req').rounds, null);
});

test('nothing, not zeros, for workflows without finished runs; runs without a record add nothing', () => {
  const { audits, runs } = fixture();
  assert.deepEqual(workflowInsights({ audits: audits.filter((a) => ['r5', 'r6'].includes(a.runId)), runs }).workflows, []);
  assert.deepEqual(workflowInsights({ audits: [], runs }).workflows, []);
  assert.deepEqual(workflowInsights({ audits: [{ runId: 'r7', events: [] }], runs }).workflows, []);
});

test('a run whose file is gone counts when its record shows every stage approved or skipped', () => {
  const { audits } = fixture();
  assert.equal(finishedFromLog(audits[3].events), true);
  assert.equal(finishedFromLog(audits[4].events), false);
  const skipped = [created('g1'), ...pass('g1', 'req', 0, 1, 1), ev('g1', 3, 'skipped', 'design', 'Lumen', { condition: true }),
    ...pass('g1', 'review', 4, 1, 1, { decision: 'Approve' }), ...pass('g1', 'build', 7, 1, 1)];
  const { workflows, runNames } = workflowInsights({ audits: [{ runId: 'g1', events: skipped }], runs: [] });
  assert.deepEqual([workflows[0].name, workflows[0].runs, runNames.g1], ['Design flow', ['g1'], 'Run (no longer saved)']);
});

test('GET /api/insights reads every run record once and lists workflows with finished runs', async () => {
  const dir = path.join(store.DATA, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  const { audits, runs } = fixture();
  for (const run of runs) fs.writeFileSync(path.join(dir, `${run.id}.json`), JSON.stringify(run));
  for (const a of audits) fs.writeFileSync(runAudit.auditFile(a.runId), `${a.events.map((e) => JSON.stringify(e)).join('\n')}\n{"torn line`);
  const { status, data } = await request('/api/insights');
  assert.equal(status, 200);
  const flow = data.workflows.find((w) => w.id === 'flow-a');
  assert.equal(stageIn(flow, 'design').sentBack.rate, 50);
  assert.equal(data.workflows.some((w) => w.id === 'flow-b'), false);
  for (const run of runs) fs.rmSync(path.join(dir, `${run.id}.json`));
  for (const a of audits) fs.rmSync(runAudit.auditFile(a.runId));
});
