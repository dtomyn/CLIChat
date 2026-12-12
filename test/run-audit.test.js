const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-run-audit-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
// The stand-in engine writes a slightly different output each time, so versions can be told apart.
let reply = 'Done', written = 0;
const fake = {
  id: 'fake', models: [], supportsResume: false,
  complete: async () => 'Test chat',
  run: async (opts, emit) => {
    const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(opts.prompt);
    if (output) fs.writeFileSync(path.resolve(opts.cwd, JSON.parse(output[1])), `# Test output\n\nDraft ${++written}.\n`);
    emit({ type: 'text', text: reply });
  },
};
const originalGet = registry.get;
registry.get = (id) => id === 'fake' ? fake : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
const runAudit = require('../lib/server/run-audit');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: JSON.parse(await res.text()) };
}
async function runState(id, predicate) {
  for (let i = 0; i < 200; i++) {
    const { data } = await request(`/api/runs/${id}`);
    if (predicate(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for run');
}
const stage = (id, extra = {}) => ({ id, name: `Stage ${id}`, assistantId: 'requirements-refiner', output: `${id}.md`, prompt: `Write ${id} from {{prev}} {{sources}}`, ...extra });
const stageOf = (run, id) => run.stages.find((s) => s.id === id);
const eventsOf = (runId, event, stageId) => runAudit.readAudit(runId).filter((e) => e.event === event && (stageId === undefined || e.stage === stageId));
let runs = 0;
async function newRun(definition) {
  const source = path.join(workspace, 'brief.md');
  fs.writeFileSync(source, '# Brief\n\nREQ-1 the thing.\n');
  const created = await request('/api/pipelines', 'POST', definition);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const run = (await request('/api/runs', 'POST', { pipelineId: created.data.id, name: `Audit run ${++runs}`, workspace, sources: [source] })).data;
  const go = (id, op, body = {}) => request(`/api/runs/${run.id}/stages/${id}/${op}`, 'POST', body);
  const finish = async (id, text = 'Done', approve = true, body = {}) => {
    reply = text;
    assert.equal((await go(id, 'start', body)).status, 200);
    await runState(run.id, (r) => stageOf(r, id).status === 'review' && !stageOf(r, id).counting);
    reply = 'Done';
    return approve ? go(id, 'approve') : null;
  };
  return { run, go, finish };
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

test('the log appends events and reads them back; a missing file is empty and odd lines are skipped', () => {
  const run = { id: 'unit-run-1' };
  assert.deepEqual(runAudit.readAudit(run.id), []);
  const entry = runAudit.audit(run, 'started', { stage: 'design', by: 'Pat', round: 2 });
  assert.equal(entry.event, 'started');
  assert.deepEqual(entry.detail, { round: 2 });
  runAudit.audit(run, 'created');
  fs.appendFileSync(runAudit.auditFile(run.id), 'not json\n{"half":\n[1,2]\n{"at":"soon","event":"x"}\n\n');
  runAudit.audit(run, 'approved', { stage: 'design', by: 'Pat', version: 1, hash: 'abc' });
  const events = runAudit.readAudit(run.id);
  assert.deepEqual(events.map((e) => e.event), ['started', 'created', 'approved']);
  assert.equal(events[1].by, 'Lumen');
  assert.equal(events[1].stage, null);
  assert.ok(events.every((e) => e.run === run.id && typeof e.at === 'number'));
});

test('writing the log never throws: an unknown event or a run without an id is logged and skipped', () => {
  const errors = [];
  const original = console.error;
  console.error = (...a) => errors.push(a);
  try {
    assert.equal(runAudit.audit({ id: 'unit-run-2' }, 'deleted-everything'), null);
    assert.equal(runAudit.audit(null, 'created'), null);
  } finally { console.error = original; }
  assert.equal(errors.length, 2);
  assert.deepEqual(runAudit.readAudit('unit-run-2'), []);
});

test('appends from several processes at once all arrive as whole lines', async () => {
  const run = { id: 'unit-run-concurrent' };
  const script = `const a = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'server', 'run-audit.js'))});
    for (let i = 0; i < 150; i++) a.audit({ id: 'unit-run-concurrent' }, 'check', { stage: 's' + process.argv[1], by: 'agent', outcome: 'done', hash: 'x'.repeat(64), n: i });`;
  const kids = [1, 2, 3].map((n) => spawn(process.execPath, ['-e', script, String(n)], { env: { ...process.env, LUMEN_DATA: process.env.LUMEN_DATA }, stdio: 'ignore' }));
  for (let i = 0; i < 150; i++) runAudit.audit(run, 'check', { stage: 's0', by: 'agent', outcome: 'done', hash: 'y'.repeat(64), n: i });
  await Promise.all(kids.map((k) => once(k, 'exit')));
  const lines = fs.readFileSync(runAudit.auditFile(run.id), 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 600);
  const events = runAudit.readAudit(run.id);
  assert.equal(events.length, 600);
  for (const s of ['s0', 's1', 's2', 's3']) assert.equal(events.filter((e) => e.stage === s).length, 150);
  assert.ok(runAudit.readAllAudits().some((x) => x.runId === run.id && x.events.length === 600));
});

test('sending back an approved stage twice leaves three approvals in the log and the older versions in .history', async () => {
  const { run, go, finish } = await newRun({ name: 'Two stage', stages: [stage('design'), stage('build')] });
  assert.equal((await finish('design')).status, 200);
  for (let round = 0; round < 2; round++) {
    assert.equal((await go('design', 'rework')).status, 200);
    assert.equal((await finish('design')).status, 200);
  }
  const approvals = eventsOf(run.id, 'approved', 'design');
  assert.deepEqual(approvals.map((e) => e.detail.version), [1, 2, 3]);
  assert.ok(approvals.every((e) => e.by === 'Pat Reviewer' && /^[0-9a-f]{64}$/.test(e.detail.hash)));
  assert.equal(new Set(approvals.map((e) => e.detail.hash)).size, 3, 'each version was different text');
  assert.equal(eventsOf(run.id, 'sent-back', 'design').length, 2);
  const dir = path.join(workspace, 'Lifecycle', run.name, '.history');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['design-v1.md', 'design-v2.md', 'design-v3.md']);
  // Each kept version is the text that was approved: its hash is the one in the log, and its stamp survived Send back.
  for (const e of approvals) {
    const kept = path.join(dir, `design-v${e.detail.version}.md`);
    assert.equal(runAudit.fileHash(kept), e.detail.hash);
    assert.match(fs.readFileSync(kept, 'utf8'), /^> Approved by Pat Reviewer on /);
  }
  // The history lists them, and v1 compares with v3 line by line.
  const history = (await request(`/api/runs/${run.id}/history`)).data;
  assert.deepEqual(history.stages.find((s) => s.id === 'design').versions, [1, 2, 3]);
  assert.ok(history.events.some((e) => e.event === 'approved' && e.text === 'Approved as version 3' && e.byLabel === 'Pat Reviewer'));
  const compare = await request(`/api/runs/${run.id}/compare?stage=design&from=1&to=3`);
  assert.equal(compare.status, 200);
  assert.ok(compare.data.diff.lines.some((l) => l.t === '-' && /Draft 1\./.test(l.s)));
  assert.ok(compare.data.diff.lines.some((l) => l.t === '+' && /Draft \d+\./.test(l.s)));
  assert.ok(!compare.data.diff.lines.some((l) => /Approved by/.test(l.s)), 'stamps are left out of the comparison');
  assert.equal((await request(`/api/runs/${run.id}/compare?stage=design&from=1&to=9`)).status, 404);
  assert.equal((await request(`/api/runs/${run.id}/compare?stage=nope&from=1&to=2`)).status, 400);
});

test('every stage action is recorded with who did it', async () => {
  const { run, go, finish } = await newRun({ name: 'Recorded', stages: [
    stage('assess', { choices: ['Go', 'No go'] }),
    stage('plan', { when: { stage: 'assess', is: ['Go'] } }),
    stage('extra', { optional: true, after: ['assess'] }),
  ], gateCheck: { assistantId: 'requirements-refiner', prompt: 'Check {{current}} against {{prev}}.' } });
  await finish('assess', 'Decision: No go\nBecause: the budget is gone.', false);
  // A later stage started before its input is approved: an override of kind 'start'.
  assert.equal((await go('plan', 'start', { override: true })).status, 200);
  await runState(run.id, (r) => stageOf(r, 'plan').status === 'review' && !stageOf(r, 'plan').counting);
  assert.equal((await go('assess', 'check')).status, 200);
  await runState(run.id, (r) => !stageOf(r, 'assess').checkRunning);
  assert.equal((await go('assess', 'decide', { decision: 'Go', reason: 'Budget found.' })).status, 200);
  assert.equal((await go('assess', 'approve')).status, 200);
  assert.equal((await go('extra', 'skip')).status, 200);
  assert.equal((await go('extra', 'include')).status, 200);
  const word = await go('assess', 'word');
  assert.equal(word.status, 200, JSON.stringify(word.data));

  const events = runAudit.readAudit(run.id);
  const one = (event, stageId, pred = () => true) => events.find((e) => e.event === event && e.stage === stageId && pred(e));
  assert.equal(events[0].event, 'created');
  assert.equal(events[0].by, 'Pat Reviewer');
  assert.deepEqual(one('override', 'plan').detail, { kind: 'start', waitingFor: ['assess'] });
  assert.equal(one('started', 'plan').detail.unapprovedInputs, true);
  assert.equal(one('finished', 'plan').by, 'agent');
  assert.match(one('finished', 'plan').detail.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(one('decided', 'assess', (e) => e.by === 'agent').detail, { choice: 'No go', reason: 'the budget is gone.' });
  assert.deepEqual(one('decided', 'assess', (e) => e.by === 'Pat Reviewer').detail, { choice: 'Go', reason: 'Budget found.', changedFrom: 'No go' });
  assert.equal(one('check', 'assess').detail.outcome, 'done');
  assert.match(one('check', 'assess').detail.hash, /^[0-9a-f]{64}$/);
  assert.equal(one('approved', 'assess').detail.decision, 'Go');
  assert.equal(one('skipped', 'extra').by, 'Pat Reviewer');
  assert.equal(one('included', 'extra').by, 'Pat Reviewer');
  assert.deepEqual(one('exported', 'assess').detail, { kind: 'word', file: `Lifecycle/${run.name}/assess.docx`, version: 1 });
  // No event carries document text.
  assert.ok(events.every((e) => JSON.stringify(e.detail).length < 400));

  // Sending back the deciding stage takes the plan with it, and the record says so.
  assert.equal((await go('assess', 'rework')).status, 200);
  assert.deepEqual(eventsOf(run.id, 'sent-back', 'assess')[0].detail, { from: 'approved', cascade: ['plan'] });
});

test('a stage skipped by a decision is recorded as Lumen skipping it', async () => {
  const { run, finish } = await newRun({ name: 'Conditional', stages: [stage('assess', { choices: ['Go', 'No go'] }), stage('plan', { when: { stage: 'assess', is: ['Go'] } })] });
  assert.equal((await finish('assess', 'Decision: No go')).status, 200);
  const skipped = eventsOf(run.id, 'skipped', 'plan');
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].by, 'Lumen');
  assert.deepEqual(skipped[0].detail, { condition: true });
});

test('review loop send-backs and the answers at the round limit are recorded', async () => {
  const REVIEW = ['Needs changes', 'Looks good'];
  const { run, go, finish } = await newRun({ name: 'Loop', stages: [stage('design'), stage('review', { choices: REVIEW, loops: { choice: 'Needs changes', to: 'design', max: 1 } })] });
  assert.equal((await finish('design')).status, 200);
  await finish('review', 'Decision: Needs changes', false);
  const limit = await go('review', 'approve');
  assert.equal(limit.status, 409);
  assert.equal((await go('review', 'approve', { loop: 'again' })).status, 200);
  const sent = eventsOf(run.id, 'sent-back', 'design');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].detail, { loop: true, from: 'review', round: 2, findings: `Lifecycle/${run.name}/review.md`, cascade: ['review'], loopLimit: 'again' });
  assert.equal((await finish('design')).status, 200);
  await finish('review', 'Decision: Needs changes', false);
  assert.equal((await go('review', 'approve', { loop: 'move-on' })).status, 200);
  assert.equal(eventsOf(run.id, 'approved', 'review')[0].detail.loopLimit, 'move-on');
});

test('the run record lists every override with its stage and person, and is saved as Markdown and Word', async () => {
  const { run, go, finish } = await newRun({ name: 'Overrides', stages: [stage('design'), stage('build')], gateCheck: { blockOn: [{ fact: 'wordCount', op: '>', value: 0 }] } });
  await finish('design', 'Done', false);
  const blocked = await go('design', 'approve');
  assert.equal(blocked.status, 409);
  assert.equal((await go('design', 'approve', { overrideReason: 'Signed off in the steering meeting.' })).status, 200);
  store.settings.set({ userName: 'Sam Lead' });
  try {
    assert.equal((await go('design', 'rework')).status, 200);
    assert.equal((await go('build', 'start', { override: true })).status, 200);
    await runState(run.id, (r) => stageOf(r, 'build').status === 'review' && !stageOf(r, 'build').counting);
  } finally { store.settings.set({ userName: 'Pat Reviewer' }); }
  const saved = await request(`/api/runs/${run.id}/record`, 'POST', {});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const [mdFile, docFile] = saved.data.files;
  assert.equal(mdFile, path.join(workspace, 'Lifecycle', run.name, 'run-record.md'));
  assert.ok(fs.statSync(docFile).size > 1000);
  const text = fs.readFileSync(mdFile, 'utf8');
  const overrides = text.split('## Overrides')[1].split('\n## ')[0];
  assert.match(overrides, /\| Stage design \| Approved although a check blocked it \| Pat Reviewer \| .* \| Signed off in the steering meeting\. \(blocked: more than 0 words in the output/);
  assert.match(overrides, /\| Stage build \| Started before its inputs were approved \| Sam Lead \| .* \| Waiting for: Stage design \|/);
  assert.equal(overrides.split('\n').filter((l) => /^\| Stage [a-z]/.test(l)).length, eventsOf(run.id, 'override').length);
  assert.match(text, /Withdrawn by a later Send back/);
  assert.ok(text.includes(eventsOf(run.id, 'approved', 'design')[0].detail.hash));
  const exported = eventsOf(run.id, 'exported').pop();
  assert.equal(exported.detail.kind, 'run-record');
  assert.equal(exported.stage, null);
});

test('a gate pack built from a run lists exactly the approvals in the log, with matching dates', async () => {
  const { run, go, finish } = await newRun({ name: 'Gate', stages: [stage('design'), stage('build'), stage('tests', { optional: true })] });
  assert.equal((await finish('design')).status, 200);
  const early = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(early.status, 409);
  assert.match(early.data.error, /Approve "Stage build" before building the gate pack/);
  // An approval that a Send back withdrew doesn't count; the one after it does.
  assert.equal((await go('design', 'rework')).status, 200);
  assert.equal((await finish('design')).status, 200);
  assert.equal((await finish('build')).status, 200);
  const built = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(built.status, 200, JSON.stringify(built.data));
  const current = ['design', 'build'].map((id) => eventsOf(run.id, 'approved', id).pop());
  assert.deepEqual(built.data.approvals.map((a) => ({ role: a.role, status: a.status, approver: a.approver, date: a.date })),
    current.map((e) => ({ role: `Stage ${e.stage} approval`, status: 'Approved', approver: e.by, date: new Date(e.detail.approvedAt).toISOString().slice(0, 10) })));
  // The approval time in the log is the one in the stamp, to the millisecond.
  const now = (await request(`/api/runs/${run.id}`)).data;
  for (const e of current) assert.equal(e.detail.approvedAt, stageOf(now, e.stage).approvedAt);
  assert.deepEqual(built.data.approvals.map((a) => a.source), current.map((e) => `Lumen run log, version ${e.detail.version}, approved ${new Date(e.detail.approvedAt).toISOString()}, SHA-256 ${e.detail.hash.slice(0, 12)}`));
  assert.match(built.data.approvals[0].source, /version 2/);
  // The optional stage that never ran is listed once (as missing), and it doesn't stop the pack.
  assert.deepEqual(built.data.openItems.filter((o) => o.item === 'Stage tests').map((o) => o.type), ['Missing (optional)']);
  assert.ok(built.data.files.every((f) => fs.existsSync(f) && f.startsWith(path.join(workspace, 'Lifecycle', run.name, 'Gate packs'))));
  const index = fs.readFileSync(built.data.files[1], 'utf8');
  for (const e of current) assert.ok(index.includes(`| ${e.by} | ${new Date(e.detail.approvedAt).toISOString().slice(0, 10)} |`));
  const exported = eventsOf(run.id, 'exported').pop();
  assert.equal(exported.detail.kind, 'gate-pack');
  assert.equal(exported.detail.approvals, 2);
});

test('the gate pack only takes the exact approved output, not a stale Word copy beside it', async () => {
  const { run, go, finish } = await newRun({ name: 'Exact', stages: [stage('design')] });
  assert.equal((await finish('design')).status, 200);
  assert.equal((await go('design', 'word')).status, 200);
  assert.equal((await go('design', 'rework')).status, 200);
  assert.equal((await finish('design')).status, 200);
  const built = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(built.status, 200, JSON.stringify(built.data));
  assert.equal(built.data.openItems.filter((o) => o.type === 'Newer draft').length, 0);
  const copies = fs.readdirSync(path.join(workspace, 'Lifecycle', run.name, 'Gate packs', `${run.name} gate`, 'Artefacts'));
  assert.deepEqual(copies, ['design.md']);
});

test('an output changed after approval: the pack takes the approved copy, or leaves it out when there is none', async () => {
  const { run, finish } = await newRun({ name: 'Changed', stages: [stage('design'), stage('build')] });
  assert.equal((await finish('design')).status, 200);
  assert.equal((await finish('build')).status, 200);
  const dir = path.join(workspace, 'Lifecycle', run.name);
  // Someone edits both approved outputs outside Lumen; their stamps stay.
  for (const id of ['design', 'build']) fs.appendFileSync(path.join(dir, `${id}.md`), '\nEdited after approval.\n');
  fs.rmSync(path.join(dir, '.history', 'build-v1.md'));
  const built = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(built.status, 200, JSON.stringify(built.data));
  assert.equal(built.data.ready, false);
  const items = (name) => built.data.openItems.filter((o) => o.item === name);
  // Design: the approved copy goes in the pack instead of the edited file, and the change is an open item.
  assert.ok(items('Stage design').some((o) => o.type === 'Changed since it was approved' && /\.history\/design-v1\.md/.test(o.detail)));
  assert.equal(built.data.approvals.find((a) => a.role === 'Stage design approval').status, 'Approved');
  const packed = path.join(dir, 'Gate packs', `${run.name} gate`, 'Artefacts');
  assert.deepEqual(fs.readdirSync(packed), ['design-v1.md']);
  assert.ok(!fs.readFileSync(path.join(packed, 'design-v1.md'), 'utf8').includes('Edited after approval.'));
  // Build: no copy is left, so its text is left out and its approval stays open.
  assert.deepEqual(items('Stage build').map((o) => o.type).sort(), ["Approval not in the run's record", 'Changed since it was approved']);
  assert.ok(items('Stage build approval').some((o) => o.type === 'Approval'));
  assert.equal(built.data.approvals.find((a) => a.role === 'Stage build approval').status, 'Open');
});

test('an approval missing from the log is not replaced by an older, withdrawn one', async () => {
  const { run, go, finish } = await newRun({ name: 'Lost line', stages: [stage('design')] });
  assert.equal((await finish('design')).status, 200);
  assert.equal((await go('design', 'rework')).status, 200);
  assert.equal((await finish('design')).status, 200);
  // The line for version 2 never reached the log.
  const file = runAudit.auditFile(run.id);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  fs.writeFileSync(file, `${lines.filter((l) => !(JSON.parse(l).event === 'approved' && JSON.parse(l).detail.version === 2)).join('\n')}\n`);
  const built = await request(`/api/runs/${run.id}/gate-pack`, 'POST', {});
  assert.equal(built.status, 200, JSON.stringify(built.data));
  assert.ok(built.data.openItems.some((o) => o.type === "Approval not in the run's record" && /version 2/.test(o.detail)));
  assert.ok(!built.data.approvals.some((a) => /version 1/.test(a.source || '')));
});

test('a check that was running when Lumen restarted is recorded as stopped', async () => {
  const { run } = await newRun({ name: 'Check stopped', stages: [stage('design')] });
  const saved = store.runs.get(run.id);
  Object.assign(saved.stages[0], { status: 'review', checkRunning: true, gateConversationId: 'gone' });
  store.runs.save(saved);
  await request(`/api/runs/${run.id}`);
  assert.deepEqual(eventsOf(run.id, 'check', 'design').map((e) => [e.by, e.detail]), [['Lumen', { outcome: 'stopped', interrupted: true }]]);
});
