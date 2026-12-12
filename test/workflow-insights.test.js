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

test('a stage that runs another workflow is timed until that run finished; a missing run or one without an output is not timed', () => {
  const W = { id: 'flow-w', name: 'Nested flow', stages: [{ id: 'sub', name: 'Sub', kind: 'workflow', pipelineId: 'other' }] };
  const events = [created('w1', 0, W),
    ev('w1', 1, 'started', 'sub', 'Pat', { round: 1, childRun: 'k1' }),
    ev('w1', 3, 'finished', 'sub', 'Lumen', { status: 'rework', via: 'workflow', error: 'missing run', interrupted: true }),
    ev('w1', 10, 'started', 'sub', 'Pat', { round: 1, childRun: 'k2' }),
    ev('w1', 12, 'finished', 'sub', 'Lumen', { status: 'rework', via: 'workflow', childRun: 'k2', error: '"Other" finished without an output: every one of its stages was skipped.' }),
    ev('w1', 20, 'started', 'sub', 'Pat', { round: 1, childRun: 'k3' }),
    ev('w1', 27, 'finished', 'sub', 'Lumen', { status: 'review', via: 'workflow', childRun: 'k3', hash: 'h' }),
    ev('w1', 30, 'approved', 'sub', 'Pat', { version: 1 })];
  const flow = workflowInsights({ audits: [{ runId: 'w1', events }], runs: [runFile('w1', ['approved'], W)] }).workflows[0];
  const sub = stageIn(flow, 'sub');
  assert.deepEqual([sub.running.count, sub.running.median], [1, 7 * MIN]);
  assert.deepEqual([sub.waiting.count, sub.waiting.median], [1, 3 * MIN]);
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

// ------------------------------------------------------------------------------------------ part B: re-baselining

const rebaseline = require('../lib/server/rebaseline');
const { autoApproveBlocker } = require('../lib/server/autopilot');

const REQS = '# Requirements\n\n| ID | Requirement |\n|---|---|\n| REQ-1 | Users sign in with SSO. |\n| REQ-2 | Users reset their password by email. |\n| REQ-3 | Admins export reports. |\n';
const REQS_V2 = REQS.replace('reset their password by email', 'reset their password by text message');
// A workflow where Requirements feeds a functional design and a security review; the technical design and the
// operations notes build on the functional design.
const DEFS = [{ id: 'req' }, { id: 'fd' }, { id: 'sec', after: ['req'] }, { id: 'td', after: ['fd'] }, { id: 'ops', after: ['fd'] }];
const OUTPUTS = {
  req: '# Refined requirements\n\n- REQ-1: sign in with SSO\n- REQ-2: reset passwords by email\n- REQ-3: export reports\n',
  fd: '# Functional design\n\n## FD-01 Sign in\n\nCovers REQ-1.\n\n## FD-02 Password reset\n\nCovers REQ-2 with an emailed link.\n\n## FD-03 Export\n\nCovers REQ-3.\n',
  sec: '# Security review\n\nThe threat model covers REQ-1 and REQ-3. No findings.\n',
  td: '# Technical design\n\n| ID | Design | Builds on |\n|---|---|---|\n| TD-1 | Token service | FD-01 |\n| TD-2 | Mail sender | FD-02 |\n| TD-3 | CSV writer | FD-03 |\n',
  ops: '# Operations\n\nRun the token service (FD-01) with two instances.\n',
};

test('the ID comparison: a table row is its line, prose is its paragraph; added, removed and changed IDs', () => {
  const d = rebaseline.diffIds([{ name: 'a.md', text: REQS }], [{ name: 'a.md', text: `${REQS_V2.replace('| REQ-3 | Admins export reports. |\n', '')}| REQ-4 | Audit log. |\n` }]);
  assert.deepEqual([d.added, d.removed, d.changed], [['REQ-4'], ['REQ-3'], ['REQ-2']]);
  const prose = (second) => [{ name: 'b.md', text: `# Notes\n\nREQ-7 allows exports.\n${second}\n\nREQ-8 is separate.\n` }];
  const p = rebaseline.diffIds(prose('They run nightly.'), prose('They run hourly.'));
  assert.deepEqual([p.added, p.removed, p.changed], [[], [], ['REQ-7']]);
  // A heading's ID stands in the heading and the paragraph under it; an approval stamp at the top doesn't count.
  const head = (body) => [{ name: 'c.md', text: `> Approved by Pat on 2026-01-01T00:00:00.000Z\n\n## FD-09 Login\n\n${body}\n` }];
  assert.deepEqual(rebaseline.diffIds(head('Uses SSO.'), head('Uses passwords.')).changed, ['FD-09']);
  assert.deepEqual(rebaseline.diffIds(head('Uses SSO.'), [{ name: 'c.md', text: '## FD-09 Login\n\nUses SSO.\n' }]).changed, []);
});

test('impact preview: a changed requirement reaches only the outputs that mention it, through IDs introduced next to it', () => {
  const r = rebaseline.impactOf({
    oldSources: [{ name: 'reqs.md', text: REQS }], newSources: [{ name: 'reqs.md', text: REQS_V2 }],
    outputs: Object.entries(OUTPUTS).map(([stageId, text]) => ({ stageId, name: `${stageId}.md`, text })), defs: DEFS,
  });
  assert.deepEqual(r.changed, ['REQ-2']);
  const of = (id) => r.stages.find((s) => s.id === id);
  assert.deepEqual([of('req').reached, of('req').mentions], [true, ['REQ-2']]);
  assert.deepEqual([of('fd').mentions, of('fd').introduces], [['REQ-2'], ['FD-02']]);
  // The technical design never names REQ-2, but TD-2 builds on FD-02, which the functional design wrote for it.
  assert.deepEqual([of('td').reached, of('td').mentions, of('td').introduces], [true, ['FD-02'], ['TD-2']]);
  assert.equal(of('sec').reached, false);
  assert.equal(of('ops').reached, false, 'FD-01 is unaffected');
  assert.deepEqual(r.dependent, ['FD-02', 'TD-2']);
  // An ID introduced on another branch doesn't travel: the security review doesn't build on the functional design.
  const branch = rebaseline.impactOf({ oldSources: [{ name: 'r', text: REQS }], newSources: [{ name: 'r', text: REQS_V2 }], defs: DEFS,
    outputs: [{ stageId: 'fd', name: 'fd', text: OUTPUTS.fd }, { stageId: 'sec', name: 'sec', text: 'Checked FD-02.' }] });
  assert.equal(branch.stages.find((s) => s.id === 'sec').reached, false);
  // Unchanged sources reach nothing.
  assert.equal(rebaseline.impactOf({ oldSources: [{ name: 'r', text: REQS }], newSources: [{ name: 'r', text: REQS }], outputs: [{ stageId: 'req', name: 'q', text: OUTPUTS.req }], defs: DEFS }).stages[0].reached, false);
});

test('a heading stands in its whole section, up to the next heading of the same or a higher level', () => {
  const doc = (detail) => [{ name: 'fd.md', text: `# Design\n\n## FD-01 Sign in\n\nUses SSO.\n\n### Details\n\n${detail}\n\n## FD-02 Reset\n\nBy email.\n` }];
  // A change deep in the section (under a lower heading, past the first paragraph) changes the heading's ID only.
  const d = rebaseline.diffIds(doc('Tokens last an hour.'), doc('Tokens last a day.'));
  assert.deepEqual([d.added, d.removed, d.changed], [[], [], ['FD-01']]);
  // The next heading of the same level ends the section; a long document stays linear (no time-out on many headings).
  const many = Array.from({ length: 3000 }, (_, i) => `## REQ-${i + 1}\n\nText ${i}.\n\n### Note\n\nMore.\n`).join('\n');
  const t = Date.now();
  assert.deepEqual(rebaseline.diffIds([{ name: 'm', text: many }], [{ name: 'm', text: many.replace('Text 7.', 'Text seven.') }]).changed, ['REQ-8']);
  assert.ok(Date.now() - t < 2000, 'linear in the document');
});

test('the same sources chosen in another order are not a change', () => {
  const a = { name: 'a.md', text: '- REQ-1 Sign in with SSO.\n' }, b = { name: 'b.md', text: '- REQ-1 is also in the security brief.\n' };
  assert.deepEqual(rebaseline.diffIds([a, b], [b, a]).changed, []);
  assert.deepEqual(rebaseline.diffIds([a, b], [b, { ...a, text: '- REQ-1 Sign in with passwords.\n' }]).changed, ['REQ-1']);
});

test('an added ID or source file reaches the stages that read the sources directly', () => {
  const defs = [{ id: 'req', prompt: 'Refine {{sources}}' }, { id: 'fd', after: ['req'], prompt: 'Design from {{prev}}' }, { id: 'sec', after: ['req'], prompt: 'Review {{prev}} against {{sources}}' }];
  const outputs = [{ stageId: 'req', name: 'req', text: OUTPUTS.req }, { stageId: 'fd', name: 'fd', text: OUTPUTS.fd }, { stageId: 'sec', name: 'sec', text: OUTPUTS.sec }];
  const r = rebaseline.impactOf({ oldSources: [{ name: 'r', text: REQS }], newSources: [{ name: 'r', text: `${REQS}| REQ-9 | Audit log. |\n` }], outputs, defs });
  const of = (id) => r.stages.find((s) => s.id === id);
  assert.deepEqual(r.added, ['REQ-9']);
  assert.deepEqual([of('req').reached, of('req').mentions], [true, ['REQ-9 added']]);
  assert.deepEqual([of('sec').reached, of('sec').mentions], [true, ['REQ-9 added']], 'its prompt reads the sources');
  assert.equal(of('fd').reached, false, 'it builds on the requirements only');
  // A whole new source file (even one with no new IDs) reaches them the same way.
  const f = rebaseline.impactOf({ oldSources: [{ name: 'r', text: REQS }], newSources: [{ name: 'r', text: REQS }, { name: 'notes.md', text: 'Background.\n' }], outputs, defs, addedFiles: ['notes.md'] });
  assert.deepEqual(f.stages.filter((s) => s.reached).map((s) => [s.id, s.mentions]), [['req', ['notes.md added']], ['sec', ['notes.md added']]]);
});

test('the Insights page parses a run record again only when its file changed', () => {
  const runId = 'cache-check';
  const file = runAudit.auditFile(runId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ at: 1, run: runId, stage: null, event: 'created', by: 'Pat', detail: {} })}\n`);
  const first = runAudit.readAllAudits().find((a) => a.runId === runId).events;
  assert.equal(runAudit.readAllAudits().find((a) => a.runId === runId).events, first, 'unchanged: the same parsed events');
  fs.appendFileSync(file, `${JSON.stringify({ at: 2, run: runId, stage: 's', event: 'started', by: 'Pat', detail: {} })}\n`);
  assert.equal(runAudit.readAllAudits().find((a) => a.runId === runId).events.length, 2);
  fs.rmSync(file);
  assert.equal(runAudit.readAllAudits().some((a) => a.runId === runId), false);
});

test('a new version is named v2, then v3, skipping names whose folder is taken', () => {
  const ws = fs.mkdtempSync(path.join(temp, 'names-'));
  assert.equal(rebaseline.versionName({ name: 'Portal', workspace: ws }), 'Portal v2');
  assert.equal(rebaseline.versionName({ name: 'Portal v2', workspace: ws }), 'Portal v3');
  fs.mkdirSync(path.join(ws, 'Lifecycle', 'Portal v3'), { recursive: true });
  assert.equal(rebaseline.versionName({ name: 'Portal v2', workspace: ws }), 'Portal v4');
  assert.equal(rebaseline.versionName({ name: 'x'.repeat(80), workspace: ws }), `${'x'.repeat(77)} v2`);
});

const stage = (id, extra = {}) => ({ id, name: `Stage ${id}`, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
async function runState(id, predicate) {
  for (let i = 0; i < 300; i++) {
    const { data } = await request(`/api/runs/${id}`);
    if (predicate(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for run');
}
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
const settled = (id) => (r) => stageOf(r, id).status === 'review' && !stageOf(r, id).counting;
async function finish(runId, id) {
  assert.equal((await request(`/api/runs/${runId}/stages/${id}/start`, 'POST', {})).status, 200);
  await runState(runId, settled(id));
  const approved = await request(`/api/runs/${runId}/stages/${id}/approve`, 'POST', {});
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
}

test('start a new version: impact preview, carry forward with the earlier approval, approval order and later carry', async () => {
  for (const [id, text] of Object.entries(OUTPUTS)) queued.set(`${id}.md`, text);
  const source = path.join(workspace, 'reqs.md');
  fs.writeFileSync(source, REQS);
  // The security review and its pen-test plan read the sources on their own branch; the requirements feed the designs.
  queued.set('sec2.md', '# Pen-test plan\n\nTest the sign-in of REQ-1.\n');
  const pipeline = (await request('/api/pipelines', 'POST', { name: 'Rebaseline flow', stages: [stage('sec'), stage('sec2'), stage('req', { after: [] }), stage('fd', { after: ['req'] }), stage('td', { after: ['fd'] }), stage('ops', { after: ['fd'] })] })).data;
  assert.ok(pipeline.id, JSON.stringify(pipeline));
  const v1 = (await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Portal', workspace, sources: [source] })).data;
  // Nothing approved yet: there is nothing to start a new version of.
  assert.equal((await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { preview: true, sources: ['reqs.md'] })).status, 409);
  assert.ok(v1.sourceCopies && fs.readFileSync(v1.sourceCopies[source], 'utf8') === REQS, 'the source is kept as it was');
  for (const id of ['sec', 'sec2', 'req', 'fd', 'td', 'ops']) await finish(v1.id, id);

  // The requirements file is edited in place: the kept copy shows what changed.
  fs.writeFileSync(source, REQS_V2);
  const preview = await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { preview: true, sources: ['reqs.md'] });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const p = preview.data;
  assert.equal(p.name, 'Portal v2');
  assert.deepEqual([p.added, p.removed, p.changed, p.dependent], [[], [], ['REQ-2'], ['FD-02', 'TD-2']]);
  const view = (id) => p.stages.find((s) => s.id === id);
  assert.deepEqual(p.stages.filter((s) => s.reached).map((s) => s.id), ['req', 'fd', 'td']);
  // The security branch doesn't mention REQ-2, so both of its stages can be carried forward now; the operations notes
  // don't either, but they build on the functional design, which runs again.
  assert.deepEqual(p.stages.filter((s) => s.carry).map((s) => s.id), ['sec', 'sec2']);
  assert.match(view('ops').why, /Builds on "Stage fd"/);
  assert.match(view('td').why, /Reached by FD-02/);
  assert.equal(view('sec').approvedBy, 'Pat Reviewer');
  assert.equal(p.pipeline, undefined);
  assert.ok(!fs.existsSync(path.join(workspace, 'Lifecycle', 'Portal v2')), 'the preview changes nothing');

  const made = await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { sources: ['reqs.md'], carry: ['sec', 'sec2', 'td'] });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const v2 = made.data.run;
  assert.deepEqual([v2.name, v2.previousRunId, made.data.carried, made.data.notCarried.map((x) => x.id)], ['Portal v2', v1.id, ['sec', 'sec2'], ['td']]);
  assert.deepEqual(v2.pipelineDefinition.stages.map((s) => s.id), ['sec', 'sec2', 'req', 'fd', 'td', 'ops']);
  assert.deepEqual(v2.impact.changed, ['REQ-2']);
  const before = (await request(`/api/runs/${v1.id}`)).data;
  const sec = stageOf(v2, 'sec'), was = stageOf(before, 'sec');
  assert.equal(sec.status, 'review');
  assert.deepEqual(sec.carriedFrom, { runId: v1.id, version: 1, approvedBy: 'Pat Reviewer', approvedAt: was.approvedAt });
  const text = fs.readFileSync(sec.outputPath, 'utf8');
  assert.ok(text.startsWith(`> Carried forward from an approved version: "Portal" version 1, approved by Pat Reviewer on ${new Date(was.approvedAt).toISOString()}.\n\n`), text);
  assert.ok(text.endsWith(OUTPUTS.sec) && !text.includes('> Approved by'), 'the approved text, without its stamp');
  assert.deepEqual(['req', 'td', 'ops'].map((id) => stageOf(v2, id).status), ['pending', 'pending', 'pending']);
  const carried = runAudit.readAudit(v2.id).find((e) => e.event === 'carried');
  assert.deepEqual([carried.stage, carried.by, carried.detail.fromRun, carried.detail.version], ['sec', 'Pat Reviewer', v1.id, 1]);
  assert.equal(runAudit.readAudit(v2.id).find((e) => e.event === 'created').detail.previousRun, v1.id);
  // The run pages link the versions.
  assert.deepEqual(before.nextRuns, [{ id: v2.id, name: 'Portal v2' }]);
  const page = await runState(v2.id, (r) => settled('sec')(r) && settled('sec2')(r));
  assert.deepEqual(page.previousRun, { id: v1.id, name: 'Portal', approved: ['sec', 'sec2', 'req', 'fd', 'td', 'ops'] });
  assert.ok(stageOf(page, 'sec').facts, 'its facts are counted');
  assert.ok(page.waitingForYou.includes('sec'));
  assert.match(autoApproveBlocker({ ...page, autopilot: { by: 'Pat' } }, { ...page.pipelineDefinition, stages: page.pipelineDefinition.stages.map((d) => ({ ...d, gate: false })) }, { ...stageOf(page, 'sec'), facts: { values: {} } }).reason, /carried forward/);

  // A carried-forward stage is approved after the stages it builds on.
  const early = await request(`/api/runs/${v2.id}/stages/sec2/approve`, 'POST', {});
  assert.equal(early.status, 409);
  assert.match(early.data.error, /Approve "Stage sec" first/);
  assert.equal((await request(`/api/runs/${v2.id}/stages/sec/approve`, 'POST', {})).status, 200);
  assert.equal((await request(`/api/runs/${v2.id}/stages/sec2/approve`, 'POST', {})).status, 200);
  const approvedText = fs.readFileSync(sec.outputPath, 'utf8');
  assert.match(approvedText, /^> Approved by Pat Reviewer on .*\n\n> Carried forward from an approved version: "Portal" version 1/);
  // A stage the changes reach can't be carried forward; one built on a stage that runs again can, once that is approved.
  assert.match((await request(`/api/runs/${v2.id}/stages/td/carry`, 'POST', {})).data.error, /is reached by the changes \(FD-02\)/);
  assert.equal((await request(`/api/runs/${v2.id}/stages/ops/carry`, 'POST', {})).status, 409);
  queued.set('req.md', OUTPUTS.req.replace('by email', 'by text message'));
  await finish(v2.id, 'req');
  await finish(v2.id, 'fd');
  const later = await request(`/api/runs/${v2.id}/stages/ops/carry`, 'POST', {});
  assert.equal(later.status, 200, JSON.stringify(later.data));
  assert.equal(stageOf(later.data, 'ops').carriedFrom.runId, v1.id);
  // History says so.
  const history = (await request(`/api/runs/${v2.id}/history`)).data;
  assert.ok(history.events.some((e) => e.event === 'carried' && /^Carried forward from an approved version \("Portal" version 1, approved by Pat Reviewer/.test(e.text)));
  // Sent back and run again, a carried-forward stage is no longer marked as carried.
  await runState(v2.id, settled('ops'));
  assert.equal((await request(`/api/runs/${v2.id}/stages/ops/rework`, 'POST', {})).status, 200);
  await finish(v2.id, 'ops');
  assert.equal(stageOf((await request(`/api/runs/${v2.id}`)).data, 'ops').carriedFrom, undefined);

  // A version of a version is v3.
  const v3 = await request(`/api/runs/${v2.id}/rebaseline`, 'POST', { preview: true, sources: ['reqs.md'] });
  assert.equal(v3.data.name, 'Portal v3');
  // Sources must be files in the project folder.
  assert.equal((await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { preview: true, sources: ['../outside.md'] })).status, 400);
  assert.equal((await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { preview: true, sources: [] })).status, 400);
});

test('a stage a person does is carried forward the same way', async () => {
  const source = path.join(workspace, 'person-brief.md');
  fs.writeFileSync(source, '# Brief\n\n- REQ-1 Sign-off by the sponsor.\n');
  const pipeline = (await request('/api/pipelines', 'POST', { name: 'Sign-off flow', stages: [{ id: 'signoff', name: 'Sponsor sign-off', kind: 'person', output: 'signoff.md', prompt: 'Get the sponsor to sign off {{sources}}' }, stage('plan')] })).data;
  assert.ok(pipeline.id, JSON.stringify(pipeline));
  const v1 = (await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Sign-off', workspace, sources: [source] })).data;
  assert.equal((await request(`/api/runs/${v1.id}/stages/signoff/provide`, 'POST', { note: 'Signed off in the steering meeting.' })).status, 200);
  await runState(v1.id, settled('signoff'));
  assert.equal((await request(`/api/runs/${v1.id}/stages/signoff/approve`, 'POST', {})).status, 200);
  const made = await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { sources: ['person-brief.md'], carry: ['signoff'] });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const signoff = stageOf(made.data.run, 'signoff');
  assert.deepEqual([signoff.status, signoff.carriedFrom.runId, made.data.run.name], ['review', v1.id, 'Sign-off v2']);
  assert.match(fs.readFileSync(signoff.outputPath, 'utf8'), /^> Carried forward from an approved version: "Sign-off" version 1[^\n]*\n\n# Sponsor sign-off\n\nMarked as done by Pat Reviewer/);
});

test('a stage built on a skipped stage is carried forward only when what the skipped stage builds on is', async () => {
  // sk-a feeds an optional sk-b that was skipped, so sk-c was really built from sk-a.
  const source = path.join(workspace, 'skip-check.md');
  fs.writeFileSync(source, REQS);
  queued.set('sk-a.md', '# Assessment\n\nCovers REQ-2 by email.\n');
  queued.set('sk-c.md', '# Stories\n\n- Reset by email.\n');
  const pipeline = (await request('/api/pipelines', 'POST', { name: 'Skip check flow', stages: [stage('sk-a', { after: [] }), stage('sk-b', { after: ['sk-a'], optional: true }), stage('sk-c', { after: ['sk-b'], prompt: 'Plan from {{prev}}' })] })).data;
  const v1 = (await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Skip check', workspace, sources: [source] })).data;
  await finish(v1.id, 'sk-a');
  assert.equal((await request(`/api/runs/${v1.id}/stages/sk-b/skip`, 'POST', {})).status, 200);
  await finish(v1.id, 'sk-c');
  // REQ-2 changes, which reaches sk-a: it runs again, so sk-c (built from it through the skipped sk-b) can't be carried.
  fs.writeFileSync(source, REQS_V2);
  const preview = await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { preview: true, sources: ['skip-check.md'] });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const view = (id) => preview.data.stages.find((x) => x.id === id);
  assert.equal(view('sk-a').reached, true);
  assert.equal(view('sk-c').carry, false);
  assert.match(view('sk-c').why, /Builds on "Stage sk-a"/);
});

test('a stage is not carried forward when an ID it mentions changed in a stage done again in the new version', async () => {
  const source = path.join(workspace, 'carry-check.md');
  fs.writeFileSync(source, REQS);
  queued.set('cc-design.md', '# Design\n\n## FD-01 Sign in\n\nCovers REQ-1.\n\n## FD-02 Reset\n\nCovers REQ-2.\n');
  queued.set('cc-ops.md', '# Operations\n\n- Run the token service (FD-01) twice.\n');
  queued.set('cc-mail.md', '# Mail\n\n- Send the FD-02 links from the mail service.\n');
  const pipeline = (await request('/api/pipelines', 'POST', { name: 'Carry check flow', stages: [stage('cc-design', { after: [] }), stage('cc-ops', { after: ['cc-design'], prompt: 'Plan from {{prev}}' }), stage('cc-mail', { after: ['cc-design'], prompt: 'Plan from {{prev}}' })] })).data;
  const v1 = (await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Carry check', workspace, sources: [source] })).data;
  for (const id of ['cc-design', 'cc-ops', 'cc-mail']) await finish(v1.id, id);
  const made = await request(`/api/runs/${v1.id}/rebaseline`, 'POST', { sources: ['carry-check.md'], carry: [] });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const v2 = made.data.run;
  // The design is done again in the new version, and FD-01 changes there.
  queued.set('cc-design.md', '# Design\n\n## FD-01 Sign in\n\nCovers REQ-1 with passwords.\n\n## FD-02 Reset\n\nCovers REQ-2.\n');
  await finish(v2.id, 'cc-design');
  const refused = await request(`/api/runs/${v2.id}/stages/cc-ops/carry`, 'POST', {});
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /"Stage cc-ops" mentions FD-01, which was changed or removed in "Stage cc-design" in this version/);
  // The mail plan names only FD-02, which is the same: it can be carried forward.
  assert.equal((await request(`/api/runs/${v2.id}/stages/cc-mail/carry`, 'POST', {})).status, 200);
  // The earlier version's list of newer versions is read, never every run. Should the list lose one, reading the newer
  // version adds it back.
  const rec = store.runs.get(v1.id);
  delete rec.nextRunIds;
  store.runs.save(rec);
  assert.equal((await request(`/api/runs/${v1.id}`)).data.nextRuns, undefined);
  const list = store.runs.list;
  store.runs.list = () => { throw new Error('a run page read listed every run'); };
  try {
    assert.equal((await request(`/api/runs/${v2.id}`)).status, 200);
    assert.deepEqual((await request(`/api/runs/${v1.id}`)).data.nextRuns, [{ id: v2.id, name: 'Carry check v2' }]);
  } finally { store.runs.list = list; }
});
