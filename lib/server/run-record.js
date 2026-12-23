// Lumen server: what is built from a lifecycle run's record (run-audit.js): the History timeline, the saved run
// record (Markdown and Word), the comparison of approved versions, and the gate pack built straight from a run.
// Everything here is computed from the log and the run in code; nothing is written by an agent.
const fs = require('fs');
const path = require('path');
const governance = require('../../tools/governance');
const { lineDiff } = require('../../tools/ado/markup');
const { gateBlockers } = require('./conditions');
const { describeInputs } = require('./run-inputs');
const { stripStamp } = require('./stage-output');
const { inside, workspaceFile } = require('./workspace');
const { fileHash, versionFile } = require('./run-audit');

const iso = (at) => new Date(at).toISOString();
const day = (at) => iso(at).slice(0, 10);
const when = (at) => iso(at).slice(0, 16).replace('T', ' ');
// When an approval happened: the time in its stamp (`approvedAt`, recorded since the fix), else when it was logged.
const approvedAtOf = (e) => (Number.isFinite(e.detail?.approvedAt) ? e.detail.approvedAt : e.at);
const shortHash = (h) => String(h || '').slice(0, 12);
const relTo = (run, file) => path.relative(run.workspace, file).split(path.sep).join('/');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Who acted, in words: the person's name, or the agent / Lumen.
const byLabel = (by) => (by === 'agent' ? 'Agent' : by === 'Lumen' ? 'Lumen' : String(by || ''));
// Who approved, in words: autopilot's approvals name the person who started it.
const approverOf = (e) => (e.detail?.auto ? `${e.by} (autopilot)` : e.by);

// One event in plain words (`nameOf` names a stage id).
function describeEvent(e, nameOf = (id) => id) {
  const d = e.detail || {};
  const names = (ids) => (ids || []).map(nameOf).join(', ');
  switch (e.event) {
    case 'created': return `Run created from the workflow "${d.pipelineName || d.pipeline || ''}" with ${plural(d.sources || 0, 'source file')}${d.inputs && typeof d.inputs === 'object' && Object.keys(d.inputs).length ? `; run settings: ${Object.entries(d.inputs).map(([k, v]) => `${k} = ${v}`).join(', ')}` : ''}${d.parentRun ? ', as a stage of another run' : ''}${d.previousRun ? ', as a new version of an earlier run' : ''}`;
    case 'carried': return `Carried forward from an approved version (${d.fromRunName ? `"${d.fromRunName}" ` : ''}version ${d.version || 1}, approved by ${d.approvedBy || 'someone'} on ${Number.isFinite(d.approvedAt) ? when(d.approvedAt) : 'an earlier date'}); it needs approval in this run too`;
    case 'started': return `Started${d.auto ? ' by autopilot' : ''}${d.round > 1 ? ` (round ${d.round})` : ''}${d.unapprovedInputs ? ', based on unapproved inputs' : ''}${d.feedback ? ", with a reviewer's findings to address" : ''}${d.childRun ? ': its workflow runs as a run of its own' : ''}`;
    case 'provided': return d.how === 'note' ? 'Marked as done with a note' : d.how === 'in-place' ? `Output provided in place (${d.file || ''})`
      : `Output provided from ${d.file || 'a file'}${d.how === 'converted' ? ' (Word text)' : d.how === 'linked' ? ' (named in the output)' : ''}`;
    case 'returned': return 'Finished: its final output went back to the run it is part of';
    case 'released': return 'The run it is part of no longer waits for this run: its stage was sent back, so this output no longer goes back there';
    case 'override': return d.kind === 'start'
      ? `Started before ${names(d.waitingFor) || 'the stages it starts after'} ${(d.waitingFor || []).length === 1 ? 'was' : 'were'} approved`
      : `Approved anyway although ${(d.blocked || []).join('; ') || 'a check blocked it'}. Reason: ${d.reason || ''}`;
    case 'finished': return d.interrupted ? (d.via === 'workflow' && d.error === 'missing run' ? 'Interrupted: the run of its workflow is missing' : 'Interrupted: the stage stopped before it finished')
      : d.status === 'review' ? `Output ready for review${d.via === 'chat' ? ' (after a reply in its chat)' : d.via === 'workflow' ? ' (its workflow run finished)' : ''}` : `Needs rework${d.error ? `: ${d.error}` : ''}`;
    case 'decided': return `Decision: ${d.choice || ''}${d.changedFrom ? ` (changed from ${d.changedFrom})` : ''}${d.reason ? `. Because: ${d.reason}` : ''}`;
    case 'approved': return `Approved ${d.auto ? 'automatically (autopilot) ' : ''}as version ${d.version}${d.decision ? ` with the decision ${d.decision}` : ''}${d.loopLimit === 'move-on' ? ', moving on after the review rounds were used up' : ''}`;
    case 'sent-back': return `${d.loop ? `Sent back by ${nameOf(d.from)} for round ${d.round}${d.findings ? ` (findings in ${d.findings})` : ''}${d.loopLimit === 'again' ? ', after the review rounds were used up' : ''}` : d.parentRun ? 'Sent back from the run it is part of' : d.stopped ? 'Stopped waiting for the run of its workflow' : 'Sent back'}${d.cascade?.length ? `; ${names(d.cascade)} went back with it` : ''}`;
    case 'skipped': return d.condition ? 'Not needed: its condition ruled it out' : 'Skipped';
    case 'included': return d.condition ? 'Needed again: its condition no longer rules it out' : `Added back to the run${d.overridesCondition ? ' (overriding its condition)' : ''}`;
    case 'fallback': return `Microsoft Foundry isn't set up, so ${d.to || 'another agent'} answered instead of ${d.from || 'the Contoso agent'}${d.check ? ' (traceability check)' : ''}`;
    case 'check': return `Traceability check ${d.outcome === 'done' ? 'finished' : d.outcome || 'finished'}`;
    case 'exported': return d.kind === 'word' ? `Saved as Word (${d.file})`
      : d.kind === 'run-record' ? `Run record saved (${d.file})`
        : d.kind === 'gate-pack' ? `Gate pack built (${d.file}): ${d.ready ? 'ready' : 'has open items'}`
          : d.kind === 'azure-devops' ? `Handed to Azure DevOps (${d.target === 'workitems' ? 'work items' : 'wiki'})` : `Exported (${d.kind || ''})`;
    case 'autopilot': return d.action === 'on' ? "Autopilot turned on: ready stages start by themselves, and stages that don't need a person are approved automatically"
      : d.action === 'off' ? 'Autopilot turned off' : d.action === 'resumed' ? 'Autopilot resumed' : `Autopilot paused: ${d.reason || ''}`;
    default: return e.event;
  }
}

// The events shown in a stage's timeline: its own, and send-backs it went back with.
const stageEvents = (events, id) => events.filter((e) => e.stage === id || (e.event === 'sent-back' && e.stage !== id && (e.detail?.cascade || []).includes(id)));

// The approval of a stage that stands now: its last `approved` event while the stage is approved, or null. The event
// must be for the stage's current version: if the latest approval never reached the log, an older, withdrawn one
// doesn't stand in for it.
function currentApproval(run, events, id) {
  const stage = run.stages.find((s) => s.id === id);
  if (stage?.status !== 'approved') return null;
  const approvals = events.filter((e) => e.stage === id && e.event === 'approved');
  const last = approvals[approvals.length - 1];
  if (!last || (stage.version && last.detail?.version !== stage.version)) return null;
  return last;
}

// The run's History: every event with its words, and the versions kept for each stage.
function runHistory(run, pipeline, events) {
  const nameOf = (id) => pipeline?.stages.find((d) => d.id === id)?.name || id;
  return {
    events: events.map((e) => ({ ...e, text: describeEvent(e, nameOf), byLabel: byLabel(e.by) })),
    stages: run.stages.map((s) => ({ id: s.id, name: nameOf(s.id), status: s.status,
      versions: [...new Set(events.filter((e) => e.stage === s.id && e.event === 'approved').map((e) => e.detail?.version).filter((n) => Number.isInteger(n) && n > 0))]
        .filter((n) => workspaceFile(versionFile(s, n), run.workspace)) })),
  };
}

// A line comparison of two kept versions of a stage (approval stamps left out).
function compareVersions(run, stage, from, to) {
  const read = (n) => {
    const file = versionFile(stage, n);
    if (!workspaceFile(file, run.workspace)) return null;
    return stripStamp(fs.readFileSync(file, 'utf8'));
  };
  const a = read(from), b = read(to);
  if (a == null || b == null) return { error: 'That version of the output was not kept.' };
  return { from, to, diff: lineDiff(a, b) };
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const table = (head, rows) => (rows.length ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n') : 'None.');

// The run record as Markdown: a summary of each stage, every approval (also those a Send back later withdrew), every
// override and decision with its reason, the hashes, and each stage's timeline. Built from the log in code.
function runRecordMarkdown(run, pipeline, events, { by, now = Date.now() } = {}) {
  const nameOf = (id) => pipeline?.stages.find((d) => d.id === id)?.name || id;
  const historyRel = (s, n) => relTo(run, versionFile(s, n));
  const stageOf = (id) => run.stages.find((s) => s.id === id);
  const approvals = events.filter((e) => e.event === 'approved');
  const out = [
    `# Run record: ${run.name}`, '',
    `Workflow: ${pipeline?.name || run.pipelineId}. Created ${when(run.createdAt)} UTC. Record saved ${when(now)} UTC by ${by}.`, '',
    ...(describeInputs(pipeline?.inputs, run.inputs) ? [`Run settings: ${describeInputs(pipeline.inputs, run.inputs)}.`, ''] : []),
    `Built by Lumen from the run's log (${plural(events.length, 'event')}). Times are UTC. Hashes are SHA-256 of the output file as it was approved; each approved version is kept in \`${relTo(run, path.join(path.dirname(run.stages[0].outputPath), '.history'))}\`.`, '',
    '## Stages', '',
    table(['Stage', 'Status now', 'Approved version', 'Approved by', 'Approved at (UTC)', 'Output hash'], run.stages.map((s) => {
      const a = currentApproval(run, events, s.id);
      return [nameOf(s.id), s.status, a ? `v${a.detail.version}` : '', a ? approverOf(a) : '', a ? iso(approvedAtOf(a)) : '', a ? a.detail.hash : ''];
    })), '',
    '## Approvals', '',
    table(['Stage', 'Version', 'Approved by', 'When (UTC)', 'Decision', 'Standing', 'Output hash', 'Kept as'], approvals.map((e) => {
      const current = currentApproval(run, events, e.stage) === e;
      return [nameOf(e.stage), `v${e.detail.version}`, approverOf(e), iso(approvedAtOf(e)), e.detail.decision || '', current ? 'Current' : 'Withdrawn by a later Send back', e.detail.hash || '', stageOf(e.stage) ? historyRel(stageOf(e.stage), e.detail.version) : ''];
    })), '',
    '## Overrides', '',
    table(['Stage', 'Kind', 'By', 'When (UTC)', 'Reason or detail'], events.filter((e) => e.event === 'override').map((e) => [nameOf(e.stage), e.detail.kind === 'start' ? 'Started before its inputs were approved' : 'Approved although a check blocked it', e.by, when(e.at),
      e.detail.kind === 'start' ? `Waiting for: ${(e.detail.waitingFor || []).map(nameOf).join(', ')}` : `${e.detail.reason || ''} (blocked: ${(e.detail.blocked || []).join('; ')})`])), '',
    '## Decisions', '',
    table(['Stage', 'Decision', 'By', 'When (UTC)', 'Reason'], events.filter((e) => e.event === 'decided').map((e) => [nameOf(e.stage), `${e.detail.choice || ''}${e.detail.changedFrom ? ` (changed from ${e.detail.changedFrom})` : ''}`, byLabel(e.by), when(e.at), e.detail.reason || ''])), '',
    '## Sent back', '',
    table(['Stage', 'By', 'When (UTC)', 'How', 'Went back with it'], events.filter((e) => e.event === 'sent-back').map((e) => [nameOf(e.stage), e.by, when(e.at),
      e.detail.loop ? `Review loop from ${nameOf(e.detail.from)}, round ${e.detail.round}${e.detail.loopLimit === 'again' ? ' (after the rounds were used up)' : ''}` : e.detail.stopped ? 'Stopped waiting for the run of its workflow' : 'Send back', (e.detail.cascade || []).map(nameOf).join(', ')])), '',
  ];
  const timeline = (list) => table(['When (UTC)', 'Event', 'By', 'What happened', 'Hash'], list.map((e) => [when(e.at), e.event, byLabel(e.by), describeEvent(e, nameOf), e.detail?.hash || '']));
  const runEvents = events.filter((e) => !e.stage);
  if (runEvents.length) out.push('## The run', '', timeline(runEvents), '');
  for (const s of run.stages) out.push(`## ${nameOf(s.id)}`, '', timeline(stageEvents(events, s.id)), '');
  return out.join('\n');
}

// What blocks building a gate pack from a run: a required stage (not optional, not skipped) that isn't approved.
function gatePackBlocker(run, pipeline) {
  const waiting = run.stages.filter((s) => s.status !== 'approved' && s.status !== 'skipped' && !pipeline.stages.find((d) => d.id === s.id)?.optional);
  if (!waiting.length) return '';
  return `Approve ${waiting.map((s) => `"${pipeline.stages.find((d) => d.id === s.id)?.name || s.id}"`).join(', ')} before building the gate pack.`;
}

// The gate definition for a run's gate pack: the approved outputs, the approvals from the run's log (who approved and
// when, as Lumen recorded it), and open items for stages not approved, overrides and checks that still block.
// Each approved output is checked against its approval in the log (same version, same SHA-256). An output changed
// since then is replaced by the copy kept when it was approved (.history/<stage>-v<n>.md); with no such copy it is left
// out and its approval stays open. A stage approved before the log existed falls back to the stamp on its output.
function gatePackManifest(run, pipeline, events, gate) {
  const nameOf = (id) => pipeline.stages.find((d) => d.id === id)?.name || id;
  const optional = (s) => !!pipeline.stages.find((d) => d.id === s.id)?.optional;
  const root = path.dirname(run.stages[0].outputPath);
  const rootRel = (file) => path.relative(root, file).split(path.sep).join('/');
  const live = run.stages.filter((s) => s.status !== 'skipped');
  const artefacts = [], approvals = [], openItems = [];
  const item = (type, s, detail) => openItems.push({ type, item: nameOf(s.id), detail });
  for (const s of live) {
    const artefact = { name: nameOf(s.id), path: path.basename(s.outputPath), required: !optional(s), exact: true };
    if (s.status !== 'approved') {
      artefacts.push(artefact);
      // An optional stage with no output is already listed as missing (optional) by the pack.
      if (!(optional(s) && !workspaceFile(s.outputPath, run.workspace))) item('Not approved', s, `The stage is ${s.status === 'review' ? 'ready for review' : s.status}.`);
      continue;
    }
    const role = `${nameOf(s.id)} approval`, a = currentApproval(run, events, s.id);
    if (!a) {
      artefacts.push(artefact);
      approvals.push({ role, artefact: nameOf(s.id) });
      item('Approval not in the run\'s record', s, `Lumen has no record of approving version ${s.version || 1}; the approval is read from the stamp on the output.`);
      continue;
    }
    const v = a.detail.version, at = approvedAtOf(a);
    const recorded = { role, approver: approverOf(a), date: day(at), source: `Lumen run log, version ${v}, approved ${iso(at)}, SHA-256 ${shortHash(a.detail.hash)}` };
    if (a.detail.hash && fileHash(s.outputPath) === a.detail.hash) { artefacts.push(artefact); approvals.push(recorded); continue; }
    const copy = versionFile(s, v);
    const kept = a.detail.hash && workspaceFile(copy, run.workspace) && fileHash(copy) === a.detail.hash;
    item('Changed since it was approved', s, kept
      ? `${path.basename(s.outputPath)} was changed after version ${v} was approved; the pack includes the approved copy ${rootRel(copy)}.`
      : `${path.basename(s.outputPath)} was changed after version ${v} was approved, and the approved text wasn't kept, so it is left out of the pack.`);
    if (kept) { artefacts.push({ ...artefact, path: rootRel(copy) }); approvals.push(recorded); }
    else {
      approvals.push({ role, source: `version ${v} changed since it was approved` });
      item('Approval not in the run\'s record', s, `No copy of the approved version ${v} matches the hash in the run's record.`);
    }
  }
  for (const s of live) {
    if (s.status === 'approved' && s.gateOverride) item('Override', s, `Approved anyway by ${s.gateOverride.by} although ${(s.gateOverride.blocked || []).join('; ') || 'a check blocked it'}. Reason: ${s.gateOverride.reason}`);
    if (s.status === 'approved' && currentApproval(run, events, s.id)?.detail?.auto) item('Approved automatically', s, `Approved by autopilot (started by ${s.approvedBy || 'a person'}) because the workflow says this stage doesn't need a person's approval.`);
    if (s.status === 'approved' && s.gateUnchecked) item('Override', s, "Approved without the checks that block approval: Lumen couldn't count the facts in its output.");
    if (s.unapprovedInputs && s.status !== 'pending') item('Override', s, 'Built on inputs that were not approved when it started.');
    if (s.status === 'approved' && currentApproval(run, events, s.id)?.detail?.loopLimit === 'move-on') item('Review loop', s, 'Approved by moving on after the review rounds were used up.');
    if (s.status === 'review' && s.facts) for (const b of gateBlockers(pipeline, s)) item(b.check ? 'Failed output check' : 'Blocking fact', s, `Approval is blocked while the output has ${b.text}.`);
  }
  return { gate, artefacts, approvals, openItems };
}

// Build the gate pack beside the run's outputs (Lifecycle/<run>/Gate packs/<gate>/) with the existing gate-pack tool.
async function buildRunGatePack(run, pipeline, events, { gate } = {}) {
  const root = path.dirname(run.stages[0].outputPath);
  if (!fs.existsSync(root) || !inside(fs.realpathSync(root), fs.realpathSync(run.workspace))) throw Object.assign(new Error("The run's folder is missing from your project folder."), { friendly: true });
  const manifest = gatePackManifest(run, pipeline, events, gate || `${run.name} gate`);
  const result = await governance.assembleGatePack(manifest, { root });
  const abs = (rel) => path.join(root, rel);
  return { ...result, files: [abs(result.saved.pack), abs(result.saved.index), abs(result.saved.openItems)] };
}

module.exports = { buildRunGatePack, byLabel, compareVersions, currentApproval, describeEvent, gatePackBlocker, gatePackManifest, runHistory, runRecordMarkdown, stageEvents };
