// Lumen server: stages that run another workflow (plan 24, phase D). A stage `{ kind: 'workflow', pipelineId }` is
// started like any stage (startStage in lifecycle.js), which creates a run of that workflow: the child run. It has the
// parent's source files plus the outputs this stage starts after, the parent's run settings that it declares under the
// same names, and the parent's autopilot (on or off) at the moment it starts. It is kept in Lifecycle/<run>/<stage>/ and
// remembers its parent (`parentRunId`, `parentStageId`); the parent stage remembers it (`childRunId`) and stays
// `running` meanwhile. Each run is driven on its own page: autopilot on the parent never acts in the child.
//
// When every stage of the child is approved or skipped, its last approved output (stamp removed) is copied to the parent
// stage's output, which goes to review (returnToParent, called at the end of advance() for the child). Sending the parent
// stage back sends the child's final stage back (reopenChild, called from sendBack) and the parent waits again. A parent
// stage still waiting can stop waiting ("Stop waiting for this run"), and goes back when a stage it builds on is sent back:
// it goes to rework and the child's autopilot pauses (releaseChild); running the stage again starts a new child run.
// Nesting stops at one level: validatePipeline refuses a workflow stage whose workflow runs one itself. A run keeps its
// workflow as it was when it started, so unfinishedRunsUsing lists the unfinished runs that still run a workflow as a
// stage (deleting it would leave that stage unable to start).
const fs = require('fs');
const path = require('path');
const store = require('../store');
const lc = require('./lifecycle');
const { audit, auditConditionChanges, fileHash, personName, statusesOf } = require('./run-audit');
const { clearUnapproved, labelUnapproved, stripStamp } = require('./stage-output');
const { finalStage, isWorkflowStage, runComplete } = require('./stage-kinds');
const { inside, workspaceFile, writableFile } = require('./workspace');
const { waitingForYou } = require('./autopilot');

const piloting = (run) => !!run?.autopilot && !run.autopilotPaused;

// Where the child run is kept: Lifecycle/<run>/<stage>/, or <stage>-2, -3 … when an earlier run of the stage is there.
function childDir(stage) {
  const base = path.join(path.dirname(stage.outputPath), stage.id);
  for (let n = 1; n <= 99; n++) {
    const dir = n === 1 ? base : `${base}-${n}`;
    if (!fs.existsSync(dir)) return dir;
  }
  return null;
}

// The parent's run settings that pass on: only those the child workflow declares under the same name.
function passedInputs(run, child) {
  const values = run.inputs && typeof run.inputs === 'object' ? run.inputs : {};
  return Object.fromEntries((child.inputs || []).filter((d) => Object.hasOwn(values, d.id)).map((d) => [d.id, values[d.id]]));
}

/**
 * Start a stage that runs another workflow: create the child run, mark the stage running and record the start on the
 * parent (`started` with `childRun`, after an `override` when the person started it before its inputs were approved).
 * Called by startStage after its checks; saves the parent.
 * @returns {{ run: object } | { status: number, error: string }}
 */
function startChild(run, stage, def, { inputs, by, auto = false, waitingFor = [] }) {
  const child = store.pipelines.get(def.pipelineId);
  // A run keeps its workflow as it was when it started, so changing the workflow in the editor doesn't help this run.
  if (!child) return { status: 400, error: `The workflow that "${def.name}" runs has been deleted. This run keeps its workflow as it was when the run started, so it can't use another one: ${def.optional ? 'skip this stage, or start a new run.' : 'start a new run instead.'}` };
  if ((child.stages || []).some(isWorkflowStage)) return { status: 400, error: `"${child.name}" now runs another workflow itself, so "${def.name}" can't run it. Workflows can be nested one level deep.` };
  const dir = childDir(stage);
  if (!dir) return { status: 409, error: `"${def.name}" has been run too many times in this run's folder.` };
  const created = lc.createRun({
    pipelineId: child.id, name: `${run.name} - ${def.name}`, workspace: run.workspace,
    sources: [...new Set([...run.sources, ...inputs.map((s) => s.outputPath)])], inputs: passedInputs(run, child),
    autopilot: piloting(run), by, parent: { runId: run.id, stageId: stage.id, dir, autopilotBy: run.autopilot?.by },
  });
  if (created.error) return { status: created.status, error: `Couldn't start "${child.name}": ${created.error}` };
  const sub = created.run;
  stage.childRunId = sub.id; stage.status = 'running'; lc.resetAttempt(stage);
  stage.unapprovedInputs = inputs.some((s) => s.status !== 'approved' || !!s.unapprovedInputs);
  store.runs.save(run);
  if (waitingFor.length) audit(run, 'override', { stage: stage.id, by, kind: 'start', waitingFor });
  audit(run, 'started', { stage: stage.id, by, round: stage.round || 1, unapprovedInputs: stage.unapprovedInputs, childRun: sub.id, ...(auto ? { auto: true } : {}) });
  // With autopilot the child's ready stages start by themselves; a child whose conditions left nothing to do hands back.
  lc.advanceLater(sub.id);
  return { run };
}

/**
 * When a child run is done (every stage approved or skipped), copy its last approved output to the parent stage's
 * output, put that stage in review, count its facts and let the parent's autopilot take its next step. A child whose
 * stages were all skipped has no output: the parent stage goes back for rework with a reason. Does nothing for
 * a run without a parent, a child still in progress, or a parent stage that isn't waiting for this child. Never throws
 * for an ordinary reason; the caller (advance) logs anything unexpected.
 */
async function returnToParent(childId) {
  const child = store.runs.get(childId);
  if (!child?.parentRunId || !runComplete(child)) return;
  const parent = store.runs.get(child.parentRunId);
  const stage = parent?.stages.find((s) => s.id === child.parentStageId);
  if (!stage || stage.childRunId !== child.id || stage.status !== 'running') return;
  const final = finalStage(child);
  let text = null;
  try { if (final && workspaceFile(final.outputPath, child.workspace)) text = stripStamp(fs.readFileSync(final.outputPath, 'utf8')); } catch { text = null; }
  const dir = path.dirname(stage.outputPath);
  const folderOk = fs.existsSync(dir) && inside(fs.realpathSync(dir), fs.realpathSync(parent.workspace));
  // Writing follows a link, so an output that is a link leading out of the project folder is refused.
  const fileOk = folderOk && writableFile(stage.outputPath, parent.workspace);
  if (text === null || !fileOk) {
    stage.status = 'rework';
    stage.error = !folderOk ? "The run's folder is missing from your project folder."
      : !fileOk ? `The output file of "${lc.stageName(parent, stage.id)}" leads outside your project folder. Remove it, then run this stage again.`
        : final ? `"${child.name}" finished without an output Lumen could read.` : `"${child.name}" finished without an output: every one of its stages was skipped.`;
    audit(parent, 'finished', { stage: stage.id, by: 'Lumen', status: 'rework', via: 'workflow', childRun: child.id, error: stage.error });
    lc.pauseAutopilot(parent, `${lc.stageName(parent, stage.id)} needs attention`, stage.id);
    store.runs.save(parent);
    return;
  }
  try { fs.writeFileSync(stage.outputPath, text); } catch (e) {
    if (e.code !== 'EBUSY' && e.code !== 'EPERM') throw e;
    // Word (or OneDrive) holds the output: the stage keeps waiting, and the next read of the parent run tries again.
    const error = `Close ${path.basename(stage.outputPath)} in Word: Lumen adds the output of "${child.name}" when it can.`;
    if (stage.error !== error) { stage.error = error; store.runs.save(parent); }
    return;
  }
  stage.status = 'review'; stage.error = ''; stage.childStageId = final.id;
  if (stage.unapprovedInputs) labelUnapproved(stage); else clearUnapproved(stage);
  const hash = fileHash(stage.outputPath);
  audit(parent, 'finished', { stage: stage.id, by: 'Lumen', status: 'review', via: 'workflow', childRun: child.id, hash });
  audit(child, 'returned', { by: 'Lumen', parentRun: parent.id, parentStage: stage.id, from: final.id, hash });
  lc.markCounting(parent, stage);
  store.runs.save(parent);
  await lc.recountStage(parent.id, stage.id, stage.conversationId);
  await lc.advance(parent.id);
}

/**
 * Sending a parent stage back: its child run's final stage goes back too, through sendBack on the child (saved and
 * recorded there, with the child's autopilot paused), and the parent stage waits for the child again.
 * @returns {null | { waiting: true, childRunId: string } | { error: string }} null when the child run has gone (the
 *   parent stage goes back for rework, and running it again starts a new child run).
 */
function reopenChild(run, stage) {
  const child = store.runs.get(stage.childRunId);
  if (!child && store.runs.exists(stage.childRunId)) return { error: "Lumen couldn't read the run of the other workflow just now. Try again." };
  if (!child) return null;
  if (!runComplete(child)) return { waiting: true, childRunId: child.id };
  const pipeline = lc.runPipeline(child);
  const final = child.stages.find((s) => s.id === stage.childStageId && s.status === 'approved') || finalStage(child);
  if (!pipeline || !final) return null;
  const before = statusesOf(child);
  const sent = lc.sendBack(child, pipeline.stages, final.id);
  if (sent.error) return { error: `"${child.name}" can't take back its final stage now: ${sent.error}` };
  audit(child, 'sent-back', { stage: final.id, by: personName(), from: before[final.id], cascade: sent.cascade, parentRun: run.id, parentStage: stage.id });
  auditConditionChanges(child, before);
  lc.pauseAutopilot(child, `${lc.stageName(child, final.id)} was sent back from "${run.name}"`, final.id);
  store.runs.save(sent.run);
  return { waiting: true, childRunId: child.id };
}

/**
 * A parent stage stopped waiting for its child run: a person chose "Stop waiting for this run", or a stage it builds on
 * was sent back (sendBack in lifecycle.js). The child's autopilot pauses, and its record says the run it is part of no
 * longer waits for it (`released`). The parent stage keeps `childRunId`, so this run shows as replaced once the stage
 * starts a new run. Saves the child; never throws (the parent's change goes ahead either way).
 */
function releaseChild(run, stageId, childId, by) {
  try {
    const child = store.runs.get(childId);
    if (!child) return;
    audit(child, 'released', { by, parentRun: run.id, parentStage: stageId });
    lc.pauseAutopilot(child, `The run "${run.name}" no longer waits for this run`);
    store.runs.save(child);
  } catch (e) { console.error('Releasing the run of a workflow stage failed:', e); }
}

// Why a stage of a child run can't be sent back or added back now: its result went back to the parent run, which is
// in review or approved there. '' when nothing stops it.
function childLock(child) {
  if (!child?.parentRunId) return '';
  const parent = store.runs.get(child.parentRunId);
  const stage = parent?.stages.find((s) => s.id === child.parentStageId);
  if (!stage || stage.childRunId !== child.id || !['review', 'approved'].includes(stage.status)) return '';
  return `This run's result went back to the run "${parent.name}". To change it, send back "${lc.stageName(parent, stage.id)}" there.`;
}

// For a child run, its parent as the API shows it (not stored): { id, name, stage, stageName, locked, replaced, released },
// or null. `replaced`: the parent stage has since started a newer run of the workflow; `released`: the parent stage
// stopped waiting for this run (it was sent back) and hasn't started a new one yet. Either way this run's output no
// longer goes back there.
function parentRunView(run) {
  if (!run?.parentRunId) return null;
  const p = store.runs.get(run.parentRunId);
  if (!p) return null;
  const stage = p.stages.find((s) => s.id === run.parentStageId);
  const current = stage?.childRunId === run.id;
  return { id: p.id, name: p.name, stage: run.parentStageId, stageName: lc.stageName(p, run.parentStageId), locked: !!childLock(run),
    ...(current ? {} : { replaced: true }), ...(current && !['running', 'review', 'approved'].includes(stage.status) ? { released: true } : {}) };
}

// What the API adds to a run (not stored): for each stage running another workflow, that run's progress
// (`childRuns`: stage id → { id, name, workflow, approved, skipped, total, waitingForYou, autopilot }), and for a child
// run, its parent (`parentRun`, parentRunView).
function familyView(run) {
  const out = {};
  const childRuns = {};
  for (const s of run?.stages || []) {
    if (!s.childRunId) continue;
    const c = store.runs.get(s.childRunId);
    if (!c) continue;
    const pipeline = lc.runPipeline(c);
    childRuns[s.id] = {
      id: c.id, name: c.name, workflow: pipeline?.name || c.pipelineId, total: c.stages.length,
      approved: c.stages.filter((x) => x.status === 'approved').length, skipped: c.stages.filter((x) => x.status === 'skipped').length,
      waitingForYou: waitingForYou(c, pipeline).map((id) => pipeline?.stages.find((d) => d.id === id)?.name || id),
      autopilot: piloting(c) ? 'on' : c.autopilot ? 'paused' : 'off',
    };
  }
  if (Object.keys(childRuns).length) out.childRuns = childRuns;
  const parent = parentRunView(run);
  if (parent) out.parentRun = parent;
  return out;
}

/**
 * The unfinished runs (some stage not yet approved or skipped) whose copy of their workflow has a stage that runs the
 * workflow `pipelineId`. A run keeps its workflow as it was when it started, so deleting that workflow would leave such
 * a stage unable to start. Pure: `runs` are the saved runs (store.runs.list()).
 * @param {string} pipelineId
 * @param {object[]} runs
 * @returns {object[]} those runs, in the order given
 */
function unfinishedRunsUsing(pipelineId, runs) {
  return (Array.isArray(runs) ? runs : []).filter((r) => r && !runComplete(r)
    && (r.pipelineDefinition?.stages || []).some((s) => isWorkflowStage(s) && s.pipelineId === pipelineId));
}

// Why a workflow can't be deleted while unfinished runs use it (unfinishedRunsUsing), in plain words; '' when none do.
function runsUsingMessage(runs) {
  if (!runs?.length) return '';
  const more = runs.length - 1;
  return `The run "${runs[0].name}"${more ? ` and ${more} other ${more === 1 ? 'run' : 'runs'}` : ''} still ${more ? 'use' : 'uses'} this workflow for one of ${more ? 'their' : 'its'} stages. Finish ${more ? 'those runs' : 'that run'} before deleting it.`;
}

module.exports = { childLock, familyView, parentRunView, passedInputs, releaseChild, reopenChild, returnToParent, runsUsingMessage, startChild, unfinishedRunsUsing };
