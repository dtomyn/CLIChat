// Lumen server: the rules of autopilot ("Run automatically until a gate", plan 22), kept free of the store so the
// `lumen` tool server can use them too. The engine that acts on them (`advance`) is in lifecycle.js.
//
// A run with `autopilot: { by, at }` starts each pending stage whose inputs are approved or skipped, up to MAX_RUNNING
// at once, and approves a stage in review by itself only when its workflow says the stage doesn't need a person
// (`gate: false`; a missing `gate` means it does) and nothing else asks for one (autoApproveBlocker). It pauses
// (`autopilotPaused: { at, reason, stage }`) on a send-back, a failure or an unavailable engine; a person resumes it.
const { gateBlockers, stageDeps } = require('./conditions');
const { isPersonStage } = require('./stage-kinds');

// At most this many stages of one run run at the same time under autopilot.
const MAX_RUNNING = 3;

// Whether a workflow stage needs a person's approval. Workflows from before autopilot have no `gate`: they do.
const isGate = (def) => !def || def.gate !== false;

// Why autopilot won't approve this stage by itself, in plain words ('' when it will). `wait: true` means it is about to
// (its facts are still being counted), so a person isn't needed yet.
function autoApproveBlocker(run, pipeline, stage) {
  const def = pipeline?.stages?.find((d) => d.id === stage.id);
  if (!def) return { reason: 'The stage is missing from the workflow.' };
  if (stage.status !== 'review') return { reason: 'The stage is not ready for review.' };
  if (!run.autopilot) return { reason: 'Autopilot is off for this run.' };
  if (run.autopilotPaused) return { reason: 'Autopilot is paused.' };
  if (isGate(def)) return { reason: "The stage needs a person's approval." };
  // An output carried forward from an earlier version of the run (plan 26) is always approved by a person.
  if (stage.carriedFrom) return { reason: 'It was carried forward from an approved version, so a person approves it.' };
  if (stage.counting) return { reason: 'Lumen is counting the facts in its output.', wait: true };
  // Its traceability check is still running; its findings are for whoever approves the stage.
  if (stage.checkRunning) return { reason: 'Its traceability check is still running.', wait: true };
  // Facts that couldn't be counted can't be checked, so a person decides. That includes a stage that has none at all
  // (Lumen restarted while counting them): nothing will count them by itself, so waiting would never end.
  if (stage.factsUncounted || !stage.facts) return { reason: "Lumen couldn't count the facts in its output." };
  if (gateBlockers(pipeline, stage).length) return { reason: 'A check blocks its approval.' };
  if (Array.isArray(def.choices) && def.choices.length) {
    if (!def.choices.includes(stage.decision)) return { reason: 'The agent did not state a decision.' };
    // A person who set the decision is reviewing the stage, so they approve it.
    if (stage.decisionBy) return { reason: 'A person set its decision.' };
    // A later reply in the stage's chat may have changed the output without saying whether the decision still holds.
    if (stage.decisionNotRestated) return { reason: 'A later reply in its chat did not restate the decision.' };
    // Sending work back round a review loop needs a person.
    if (def.loops && def.loops.choice === stage.decision) return { reason: 'Its decision sends work back for another round.' };
  }
  if (stage.unapprovedInputs) return { reason: 'It was built on inputs that were not approved.' };
  return { reason: '' };
}

// A stage autopilot may start once its inputs are approved: one not started yet, or one sent back for rework (by a review
// loop, a person or a cascade) that didn't fail. A failed stage (it has an error) waits for a person to run it again.
const restartable = (stage) => stage.status === 'pending' || (stage.status === 'rework' && !stage.error);
const inputsReady = (run, pipeline, stage) => stageDeps(pipeline.stages, stage.id).every((d) => ['approved', 'skipped'].includes(run.stages.find((x) => x.id === d)?.status));

// An agent stage in rework whose inputs are ready, that autopilot won't start by itself: autopilot is off or paused, or
// the stage failed. It waits for a person to run it again (or to resume autopilot).
function reworkWaiting(run, pipeline, stage) {
  if (stage.status !== 'rework' || !pipeline || isPersonStage(pipeline.stages?.find((d) => d.id === stage.id))) return false;
  if (run.autopilot && !run.autopilotPaused && restartable(stage)) return false;
  return inputsReady(run, pipeline, stage);
}

// A stage a person does (plan 24) whose inputs are ready: it waits for them to provide its file or mark it as done.
function personReady(run, pipeline, stage) {
  if (!['pending', 'rework'].includes(stage.status) || !isPersonStage(pipeline?.stages?.find((d) => d.id === stage.id))) return false;
  return stageDeps(pipeline.stages, stage.id).every((d) => ['approved', 'skipped'].includes(run.stages.find((x) => x.id === d)?.status));
}

// The stages that wait for a person: those in review (all of them without autopilot, otherwise those autopilot won't
// approve), the stages a person does once their inputs are ready, and agent stages in rework autopilot won't start.
function waitingForYou(run, pipeline) {
  return (run?.stages || []).filter((s) => (s.status === 'review' && (() => { const b = autoApproveBlocker(run, pipeline, s); return b.reason && !b.wait; })())
    || personReady(run, pipeline, s) || reworkWaiting(run, pipeline, s)).map((s) => s.id);
}

// What the API adds to a run for the page (not stored): the stages waiting for a person, and for stages autopilot could
// approve but left for a person, why (`autopilotWhy`: stage id → reason).
function waitingView(run, pipeline) {
  const ids = waitingForYou(run, pipeline);
  const why = {};
  if (run?.autopilot && !run.autopilotPaused) {
    for (const id of ids) {
      const def = pipeline?.stages?.find((d) => d.id === id);
      const stage = run.stages.find((s) => s.id === id);
      if (def && !isGate(def) && stage.status === 'review') why[id] = autoApproveBlocker(run, pipeline, stage).reason;
    }
  }
  return { waitingForYou: ids, ...(Object.keys(why).length ? { autopilotWhy: why } : {}) };
}

module.exports = { MAX_RUNNING, autoApproveBlocker, isGate, personReady, restartable, waitingForYou, waitingView };
