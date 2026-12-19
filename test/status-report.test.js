const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const project = require('../tools/project');
const status = require('../tools/status');

const DEMO = path.join(__dirname, '..', 'demo');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-status-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

function workspace() {
  const root = fs.mkdtempSync(path.join(temp, 'ws-'));
  fs.copyFileSync(path.join(DEMO, 'Contoso CRM Migration.xml'), path.join(root, 'Plan.xml'));
  fs.copyFileSync(path.join(DEMO, 'CRM Migration - RAID Log.xlsx'), path.join(root, 'RAID.xlsx'));
  return root;
}

test('readRaid recognises sheets, scores from formulas, open/closed and source cells', async () => {
  const items = await status.readRaid(path.join(DEMO, 'CRM Migration - RAID Log.xlsx'));
  const r02 = items.find((x) => x.id === 'R-02');
  assert.equal(r02.kind, 'risk');
  assert.equal(r02.score, 9);
  assert.equal(r02.severity, 'High');
  assert.equal(r02.open, true);
  assert.deepEqual(r02.source, { type: 'raid', ref: 'Risks!A3' });
  assert.equal(items.find((x) => x.id === 'R-07').open, false); // Closed
  assert.ok(items.some((x) => x.kind === 'issue') && items.some((x) => x.kind === 'decision'));
});

test('the status model is calculated from the files, with reasons and sources', async () => {
  const root = workspace();
  const m = await status.buildModel(path.join(root, 'Plan.xml'), { raid: path.join(root, 'RAID.xlsx'), root });
  assert.equal(m.statusDate, '2026-10-23');
  assert.equal(m.schedule.slipWorkingDays, 10);
  assert.ok(['Amber', 'Red'].includes(m.rag.rating));
  assert.ok(m.rag.reasons.some((r) => /10 working days behind/.test(r)));
  assert.equal(m.changesSinceLast, null); // no earlier version yet
  const build = m.milestones.find((x) => x.id === 23);
  assert.equal(build.varianceDays, 10);
  assert.ok(build.atRiskWork.length > 0);
  assert.equal(m.risks[0].id, 'R-02'); // highest score first
  assert.equal(m.provenance.review.status, 'Draft');
  assert.equal(m.provenance.sources.length, 2);
  assert.equal(m.ai.narrative, null);
});

test('buildReport writes the pack, tracks change since last version and flags a contradicting narrative', async () => {
  const root = workspace();
  const plan = path.join(root, 'Plan.xml');
  project.recordVersion(project.load(plan), root);
  const upd = project.updatePlan(plan, { statusDate: '2026-10-30', updates: [{ taskId: 23, finish: '2026-12-01' }] }, root);
  const res = await status.buildReport(upd.saved, {
    root, raid: path.join(root, 'RAID.xlsx'),
    narrative: 'Overall the project is Green and on track.', decisionsNeeded: ['Approve extra SME capacity (R-02).'],
  });
  const dir = path.join(root, 'Status reports', '2026-10-30');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Contoso CRM Migration - Executive dashboard.html', 'Contoso CRM Migration - Status report.md', 'status.json'].sort());
  assert.match(res.warnings[0], /calls the project Green, but the calculated rating is/);
  assert.equal(res.changedSinceLast, 1);

  const m = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'));
  assert.equal(m.changesSinceLast.comparedWith, '2026-10-23');
  assert.match(m.changesSinceLast.items[0].change, /\+5 days/);
  assert.equal(m.milestones.find((x) => x.id === 23).changeSinceLast, 5);

  const html = fs.readFileSync(path.join(dir, 'Contoso CRM Migration - Executive dashboard.html'), 'utf8');
  assert.match(html, /Draft: for PMO review/);
  assert.match(html, /AI-written summary/);
  assert.match(html, /role="alert"/);
  assert.match(html, /<details class="ms">/);
  assert.match(html, /RAID Risks!A3/);
  assert.doesNotMatch(html, /<script/); // static, safe to email

  const md = fs.readFileSync(path.join(dir, 'Contoso CRM Migration - Status report.md'), 'utf8');
  assert.match(md, /## Summary \*\(AI-written\)\*/);
  assert.match(md, /> \*\*Check:\*\*/);
  assert.match(md, /## What changed since/);
});

test('narrative text is escaped in the dashboard', () => {
  const html = status.renderHtml({
    project: 'P', statusDate: '2026-10-23', generatedAt: new Date().toISOString(),
    rag: { rating: 'Green', reasons: ['ok'], rule: 'r' }, schedule: { forecastFinish: null, baselineFinish: null, slipWorkingDays: 0, percentComplete: 0, expectedByNow: 0 },
    milestones: [], changesSinceLast: null, attention: { late: [], behind: [], overallocated: [], overdueRaid: [] }, risks: [], issues: [],
    ai: { narrative: '<img src=x onerror=alert(1)>', warnings: [], decisionsNeeded: [] }, provenance: { sources: [], review: { status: 'Draft' }, generatedBy: 'test' },
  });
  assert.doesNotMatch(html, /<img src=x/);
});

test('status tools are exposed; the report needs edit access', () => {
  const root = workspace();
  const run = (readonly, name, args) => {
    const input = [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }].map((x) => JSON.stringify(x)).join('\n') + '\n';
    const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'office-mcp.js')], { input, encoding: 'utf8', env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_READONLY: readonly ? '1' : '0' } });
    return out.stdout.trim().split('\n').map((l) => JSON.parse(l));
  };
  const [list, facts] = run(true, 'get_status_facts', { path: 'Plan.xml', raid: 'RAID.xlsx' });
  assert.ok(['get_status_facts', 'build_status_report'].every((n) => list.result.tools.some((t) => t.name === n)));
  assert.ok(!facts.result.isError, facts.result.content[0].text);
  assert.match(facts.result.content[0].text, /"rating"/);
  assert.doesNotMatch(facts.result.content[0].text, /"narrative"/);
  const [, denied] = run(true, 'build_status_report', { path: 'Plan.xml' });
  assert.ok(denied.result.isError);
  const [, built] = run(false, 'build_status_report', { path: 'Plan.xml', raid: 'RAID.xlsx', narrative: 'Amber.' });
  assert.ok(!built.result.isError, built.result.content[0].text);
  assert.ok(fs.existsSync(path.join(root, 'Status reports', '2026-10-23', 'status.json')));
});

test('the status model reads the approved RAID log and says what the huddle left pending', async () => {
  const raid = require('../tools/raid');
  const root = workspace();
  fs.copyFileSync(path.join(DEMO, 'Huddle 10-30 - 30 Oct 2026.vtt'), path.join(root, 'huddle.vtt'));
  const plan = path.join(root, 'Plan.xml'), log = path.join(root, 'RAID.xlsx');
  const base = await status.buildModel(plan, { raid: log, root });
  assert.equal(base.raidInput.notes.length, 0);

  const res = await raid.propose(log, path.join(root, 'huddle.vtt'), [
    { change: 'add', kind: 'risk', fields: { title: 'Performance environment not ready', owner: 'Grace Kim', probability: 'H', impact: 'H' }, evidence: { quote: "the performance environment won't be ready before performance testing starts" } },
  ], { meetingDate: '2026-10-30' });
  const m = await status.buildModel(plan, { raid: res.saved, root }); // the review copy passed by mistake
  assert.equal(m.raidInput.used, 'RAID.xlsx');
  assert.equal(m.raidInput.pending.awaitingReview, 1);
  assert.ok(!m.risks.some((x) => /Performance environment/.test(x.title)), 'unapproved risk must not appear as fact');
  assert.equal(m.provenance.sources.find((s) => s.kind === 'RAID log').file, 'RAID.xlsx');
  const md = status.renderMarkdown(m);
  assert.match(md, /## RAID log: what was used/);
  assert.match(md, /1 awaiting review/);
  assert.match(status.renderHtml(m), /<b>RAID log:<\/b>/);
});

test('a backlog export adds delivery progress with row citations and an amber reason', async () => {
  const root = workspace();
  fs.copyFileSync(path.join(DEMO, 'ADO Backlog Export - 30 Oct 2026.xlsx'), path.join(root, 'Backlog.xlsx'));
  const plan = path.join(root, 'Plan.xml');
  const m = await status.buildModel(plan, { raid: path.join(root, 'RAID.xlsx'), backlog: path.join(root, 'Backlog.xlsx'), root });
  const d = m.delivery;
  assert.equal(d.removedIgnored, 1);
  assert.ok(d.linked > 0 && d.linked <= d.items);
  assert.ok(d.pointsDone > 0 && d.pointsDone < d.pointsTotal);
  const erp = d.byEpic.find((e) => e.epic === 'ERP integration');
  assert.ok(erp.byState.Closed >= 2 && erp.byState.Active >= 2);
  assert.ok(d.byEpic.some((e) => e.epic === '(no epic or plan task)'));
  const cns = d.criticalNotStarted.find((x) => x.id === '1009');
  assert.equal(cns.taskId, 18);
  assert.deepEqual(cns.source, { type: 'backlog', ref: 'Query 1!A10' });
  assert.ok(d.linkedToLateTasks.every((x) => /^Query 1!A\d+$/.test(x.source.ref)));
  assert.ok(m.rag.reasons.some((r) => /critical-path task has linked backlog items that haven't started \(#18\)/.test(r)));
  assert.equal(m.provenance.sources.find((s) => s.kind === 'Backlog export').file, 'Backlog.xlsx');

  const md = status.renderMarkdown(m);
  assert.match(md, /## Delivery progress \(Azure DevOps\)/);
  assert.match(md, /Query 1!A10/);
  const html = status.renderHtml(m);
  assert.match(html, /Delivery progress \(Azure DevOps\)/);
  assert.match(html, /ADO Query 1!A10/);
  assert.doesNotMatch(html, /<script/);
});

test('the status pack still works without a backlog file', async () => {
  const root = workspace();
  const m = await status.buildModel(path.join(root, 'Plan.xml'), { root });
  assert.equal(m.delivery, null);
  assert.ok(!m.rag.reasons.some((r) => /backlog/.test(r)));
  assert.doesNotMatch(status.renderMarkdown(m), /Delivery progress/);
  assert.doesNotMatch(status.renderHtml(m), /Delivery progress/);
});

const ExcelJS = require('exceljs');
async function book(file, sheets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) { const ws = wb.addWorksheet(name); rows.forEach((r) => ws.addRow(r)); }
  await wb.xlsx.writeFile(file);
  return file;
}
const utc = (s) => new Date(`${s}T00:00:00Z`); // how Excel stores a date

test('readRaid: a Type column wins on a combined sheet, received and validated items are closed, text dates are never overdue', async () => {
  const root = workspace();
  const file = await book(path.join(root, 'RAID mixed.xlsx'), {
    'Risks & Issues': [['ID', 'Type', 'Title', 'Status', 'Due'], ['RI-1', 'Issue', 'Sandbox down', 'Open', utc('2026-10-01')], ['RI-2', 'Risk', 'Vendor late', 'Open', '15/11/2026']],
    Dependencies: [['ID', 'Dependency', 'On whom', 'Needed by', 'Status'], ['D-01', 'Test data', 'ERP team', utc('2026-10-01'), 'Received'], ['D-02', 'SSO', 'Identity', utc('2026-10-02'), 'Open']],
    Assumptions: [['ID', 'Assumption', 'Owner', 'Validated?'], ['A-01', 'Budget holds', 'Priya', 'Yes'], ['A-02', 'Team stays', 'Priya', 'No']],
  });
  const items = await status.readRaid(file);
  const by = Object.fromEntries(items.map((x) => [x.id, x]));
  assert.equal(by['RI-1'].kind, 'issue');
  assert.equal(by['RI-2'].kind, 'risk');
  assert.deepEqual([by['RI-2'].due, by['RI-2'].dueDate], ['15/11/2026', null]);
  assert.deepEqual([by['D-01'].open, by['D-01'].due], [false, '2026-10-01']);
  assert.equal(by['D-02'].due, '2026-10-02', '"Needed by" is the due date');
  assert.deepEqual([by['A-01'].open, by['A-02'].open], [false, true]);

  const m = await status.buildModel(path.join(root, 'Plan.xml'), { raid: file, root, statusDate: '2026-10-30', decisionsNeeded: 'Approve the extra week' });
  assert.deepEqual(m.attention.overdueRaid.map((x) => x.id).sort(), ['D-02', 'RI-1']);
  assert.deepEqual(m.ai.decisionsNeeded, ['Approve the extra week']);
});

test('readRaid reads a decision\'s own date and who made it, never a needed-by date', async () => {
  const root = workspace();
  const file = await book(path.join(root, 'RAID decisions.xlsx'), {
    Decisions: [['ID', 'Decision', 'Made by', 'Date', 'Status'], ['DEC-1', 'Phased go-live', 'Steering committee', utc('2026-09-24'), 'Approved'], ['DEC-2', 'No mobile app', '', 'TBC', 'Open']],
    'Decision log': [['ID', 'Decision', 'Owner', 'Decided on', 'Date needed'], ['DEC-3', 'Use middleware', 'Elena', utc('2026-10-02'), utc('2026-10-09')]],
    Risks: [['ID', 'Risk', 'Owner', 'Date', 'Status'], ['R-1', 'Vendor late', 'Ana', utc('2026-10-01'), 'Open']],
  });
  const by = Object.fromEntries((await status.readRaid(file)).map((x) => [x.id, x]));
  assert.deepEqual([by['DEC-1'].date, by['DEC-1'].owner], ['2026-09-24', 'Steering committee']);
  assert.deepEqual([by['DEC-2'].date, by['DEC-2'].owner], [null, '']); // "TBC" is not a date
  assert.deepEqual([by['DEC-3'].date, by['DEC-3'].owner, by['DEC-3'].dueDate], ['2026-10-02', 'Elena', '2026-10-09']);
  assert.equal('date' in by['R-1'], false, 'only decisions carry a decided date');
});

test('readRaid reads a CSV by its file name and finds the header row under a title banner', async () => {
  const root = workspace();
  const csv = path.join(root, 'Risk register.csv');
  fs.writeFileSync(csv, 'ID,Risk,Owner,Status,Due\nR-1,Data loss,Ben,Open,2026-10-01\nR-2,Late vendor,Ana,Closed,2026-10-02\n');
  const items = await status.readRaid(csv);
  assert.deepEqual(items.map((x) => [x.id, x.kind, x.open, x.due]), [['R-1', 'risk', true, '2026-10-01'], ['R-2', 'risk', false, '2026-10-02']]);

  const banner = await book(path.join(root, 'RAID banner.xlsx'), { Issues: [['CRM Migration: issues log'], [], ['ID', 'Issue', 'Owner', 'Status'], ['I-1', 'Sandbox down', 'Aisha', 'Open']] });
  const b = await status.readRaid(banner);
  assert.deepEqual(b.map((x) => [x.id, x.source.ref]), [['I-1', 'Issues!A4']]);

  const none = await book(path.join(root, 'Notes.xlsx'), { Notes: [['Anything'], ['else']] });
  const n = await status.readRaid(none);
  assert.equal(n.length, 0);
  assert.match(n.warnings[0], /No RAID items were read from Notes\.xlsx/);
  const m = await status.buildModel(path.join(root, 'Plan.xml'), { raid: none, root });
  assert.ok(m.raidInput.notes.some((x) => /No RAID items were read/.test(x)), 'the pack says the log gave nothing');
});

test('the cost tile escapes the currency symbol, and a bad status date is refused in plain words', async () => {
  const html = status.renderHtml({
    project: 'P', statusDate: '2026-10-23', generatedAt: new Date().toISOString(),
    rag: { rating: 'Green', reasons: ['ok'], rule: 'r' }, schedule: { forecastFinish: null, baselineFinish: null, slipWorkingDays: 0, percentComplete: 0, expectedByNow: 0 },
    cost: { currency: '<b>x</b>', forecast: 1000, baseline: 1000, variance: -2000 },
    milestones: [], changesSinceLast: null, attention: { late: [], behind: [], overallocated: [], overdueRaid: [] }, risks: [], issues: [],
    ai: { narrative: '', warnings: [], decisionsNeeded: [] }, provenance: { sources: [], review: { status: 'Draft' }, generatedBy: 'test' },
  });
  assert.doesNotMatch(html, /<b>x<\/b>/);
  const root = workspace();
  await assert.rejects(status.buildModel(path.join(root, 'Plan.xml'), { root, statusDate: '30 Oct 2026' }), (e) => e.friendly && /isn't a date\. Use YYYY-MM-DD/.test(e.message));
});
