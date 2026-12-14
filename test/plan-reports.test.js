const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const project = require('../tools/project');

const PLAN = path.join(__dirname, '..', 'demo', 'Contoso CRM Migration.xml');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-reports-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

function workspace() {
  const root = fs.mkdtempSync(path.join(temp, 'ws-'));
  const plan = path.join(root, 'Plan.xml');
  fs.copyFileSync(PLAN, plan);
  project.recordVersion(project.load(plan), root);
  return { root, plan };
}

test('updating an (updated) copy again keeps its name instead of stacking "(updated) (updated)"', () => {
  const { root, plan } = workspace();
  const first = project.updatePlan(plan, { statusDate: '2026-11-06' }, root);
  assert.equal(path.basename(first.saved), 'Plan (updated).xml');
  const second = project.updatePlan(first.saved, { statusDate: '2026-11-13' }, root);
  assert.equal(second.saved, first.saved);
  assert.ok(fs.existsSync(plan), 'the original plan is untouched');
});

test('change log without an earlier version explains itself', () => {
  const root = fs.mkdtempSync(path.join(temp, 'ws-'));
  const plan = path.join(root, 'Plan.xml');
  fs.copyFileSync(PLAN, plan);
  assert.match(project.changeLog(plan, {}, root).warnings[0], /No earlier saved version/);
});

test('change log separates material from administrative changes', () => {
  const { root, plan } = workspace();
  const upd = project.updatePlan(plan, { statusDate: '2026-10-30', updates: [
    { taskId: 23, finish: '2026-12-01' },        // moves a task feeding milestones
    { taskId: 18, percentComplete: 80 },         // progress only
    { taskId: 17, notes: 'Waiting on vendor' },  // administrative
  ] }, root);
  const r = project.changeLog(upd.saved, { against: 'last' }, root);
  assert.equal(r.versionDate, '2026-10-23');
  assert.ok(r.material.some((c) => c.id === 23 && c.kind === 'dates' && /working days/.test(c.why)), JSON.stringify(r.material));
  assert.ok(r.administrative.some((c) => c.id === 17 && c.kind === 'notes'));
  assert.ok(!r.material.concat(r.administrative).some((c) => c.id === 18), 'progress is not a change');
  assert.match(r.summary, /1 task with progress updates/);
});

test('project finish follows the tasks when the header is stale', () => {
  const { root, plan } = workspace();
  const upd = project.updatePlan(plan, { statusDate: '2026-10-30', updates: [{ taskId: 42, finish: '2027-02-12' }, { taskId: 41, finish: '2027-02-12' }] }, root);
  const r = project.changeLog(upd.saved, { against: 'last' }, root);
  assert.equal(r.projectFinish.now, '2027-02-12');
  assert.ok(r.projectFinish.movedWorkingDays > 0);
  assert.match(r.summary, /project finish moved \+10 working days/);
});

test('change log honours a date and an explicit comparison file', () => {
  const { root, plan } = workspace();
  const upd = project.updatePlan(plan, { statusDate: '2026-10-30', updates: [{ taskId: 23, finish: '2026-12-01' }] }, root);
  assert.equal(project.changeLog(upd.saved, { against: '2026-10-25' }, root).versionDate, '2026-10-23');
  assert.equal(project.changeLog(upd.saved, { compareFile: plan }, root).comparedWith, 'Plan.xml');
  assert.match(project.changeLog(upd.saved, { against: '2026-10-01' }, root).warnings[0], /No earlier saved version/);
});

test('look-ahead groups next week by workstream and flags dependencies', () => {
  const r = project.lookahead(PLAN, {});
  assert.deepEqual(r.window, { from: '2026-10-24', to: '2026-10-30' });
  const build = r.workstreams.find((w) => /Build/.test(w.workstream));
  assert.deepEqual(build.starting.map((t) => t.id), [20]);
  assert.deepEqual(build.finishing.map((t) => t.id), [17, 22]);
  assert.deepEqual(build.lateCarryOver.map((t) => t.id), [21]);
  const testing = r.workstreams.find((w) => /Testing/.test(w.workstream));
  assert.match(testing.waitingOn[0].fromWorkstream, /Build/);
});

test('look-ahead can be narrowed and handles unknown branches', () => {
  assert.deepEqual(project.lookahead(PLAN, { under: 'Testing' }).workstreams.map((w) => w.workstream.slice(2)), ['Testing']);
  assert.equal(project.lookahead(PLAN, { days: 21 }).window.to, '2026-11-13');
  const bad = project.lookahead(PLAN, { under: 'Nope' });
  assert.match(bad.warnings[0], /No task or WBS/);
  assert.equal(bad.workstreams.length, 0);
});

// A small plan: Build -> "UAT" (a summary over two test cycles) -> Go-live, with Training unlinked alongside.
function summaryLinkPlan() {
  const task = (uid, name, wbs, start, finish, { summary = false, milestone = false, preds = [] } = {}) => `
    <Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name><WBS>${wbs}</WBS><OutlineLevel>${wbs.split('.').length}</OutlineLevel>
      <Summary>${summary ? 1 : 0}</Summary><Milestone>${milestone ? 1 : 0}</Milestone>
      <Start>${start}T08:00:00</Start><Finish>${finish}T17:00:00</Finish><Duration>PT8H0M0S</Duration><PercentComplete>0</PercentComplete>
      ${preds.map((u) => `<PredecessorLink><PredecessorUID>${u}</PredecessorUID><Type>1</Type></PredecessorLink>`).join('')}
    </Task>`;
  const file = path.join(fs.mkdtempSync(path.join(temp, 'ws-')), 'Summary links.xml');
  fs.writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project"><Name>Summary links</Name><StatusDate>2026-10-30T17:00:00</StatusDate><Tasks>
${task(1, 'Build', '1', '2026-11-02', '2026-11-06')}
${task(2, 'UAT', '2', '2026-11-09', '2026-11-13', { summary: true, preds: [1] })}
${task(3, 'UAT cycle 1', '2.1', '2026-11-09', '2026-11-11')}
${task(4, 'UAT cycle 2', '2.2', '2026-11-12', '2026-11-13', { preds: [3] })}
${task(5, 'Go-live', '3', '2026-11-16', '2026-11-16', { milestone: true, preds: [2] })}
${task(6, 'Training', '4', '2026-11-02', '2026-11-06')}
</Tasks></Project>`);
  return file;
}

test('links into and out of a summary task hold the tasks under it on the critical path', () => {
  const p = project.load(summaryLinkPlan());
  const critical = project.criticalPath(p).map((t) => t.name);
  // Build drives UAT (a link to the summary), and Go-live waits for all of UAT (a link from the summary).
  assert.deepEqual(critical, ['Build', 'UAT cycle 1', 'UAT cycle 2', 'Go-live']);
  const float = Object.fromEntries(p.tasks.filter((t) => !t.summary).map((t) => [t.name, t.floatDays]));
  assert.deepEqual(float, { Build: 0, 'UAT cycle 1': 0, 'UAT cycle 2': 0, 'Go-live': 0, Training: 6 });
});

test('plan tools refuse dates and numbers they cannot read, in plain words, before changing anything', () => {
  const { root, plan } = workspace();
  const refused = (fn, re) => assert.throws(fn, (e) => e.friendly === true && re.test(e.message) && !/CLI|session|token/i.test(e.message));
  refused(() => project.analyze(plan, '30 Oct 2026'), /The status date "30 Oct 2026" isn't a date\. Use YYYY-MM-DD/);
  refused(() => project.analyze(plan, '2026-02-30'), /isn't a date/);
  refused(() => project.queryPlan(plan, { from: '10/30/2026' }), /"from" date/);
  refused(() => project.queryPlan(plan, { changedSince: '2026/10/30' }, root), /"changed since" date/);
  assert.ok(project.queryPlan(plan, { changedSince: 'last', statusDate: '2026-10-30T09:00' }, root).tasks);
  refused(() => project.changeLog(plan, { thresholdDays: 'three' }, root), /threshold in working days "three" isn't a number/);
  refused(() => project.changeLog(plan, { against: 'last week' }, root), /comparison date/);
  refused(() => project.lookahead(plan, { from: 'next week' }), /"from" date/);
  refused(() => project.updatePlan(plan, { updates: [{ taskId: 18, percentComplete: 50 }, { taskId: 19, percentComplete: 'half' }] }, root), /% complete "half" isn't a number from 0 to 100/);
  refused(() => project.updatePlan(plan, { updates: [{ taskId: 19, durationDays: -2 }] }, root), /duration in days "-2"/);
  assert.ok(!fs.existsSync(path.join(root, 'Plan (updated).xml')), 'nothing is saved when a value is refused');
  assert.deepEqual(project.earlierVersions(undefined, plan, new Date()), []);
});

test('updatePlan accepts "50%", "5 days" and a single update object', () => {
  const { root, plan } = workspace();
  const r = project.updatePlan(plan, { updates: { taskId: 19, percentComplete: '50%', durationDays: '5 days' } }, root);
  assert.deepEqual(r.changes.map((c) => c.changed), ['percentComplete=50, duration=5d']);
  const saved = fs.readFileSync(r.saved, 'utf8');
  assert.doesNotMatch(saved, /NaN/);
  const t19 = project.load(r.saved).tasks.find((t) => t.id === 19);
  assert.deepEqual([t19.percent, t19.durationDays], [50, 5]);
});
