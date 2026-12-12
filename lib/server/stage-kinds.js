// Lumen server: who does a lifecycle stage (plan 24, phases C and D). A workflow stage's `kind` is:
//   'agent'     (the default; workflows from before stage kinds have no `kind`): an agent writes the output in a chat.
//   'person'    a person provides the output: they choose a file in the project folder, or mark the stage as done with
//               a note (person-stages.js). There is no agent and no chat; autopilot never starts it.
//   'workflow'  the stage runs another saved workflow (`pipelineId`) as a run of its own, one level deep
//               (sub-workflows.js). Its output is the other run's last approved output.
// Free of the store, so autopilot's rules and the `lumen` tool server can use it.
const KINDS = Object.freeze(['agent', 'person', 'workflow']);

const kindOf = (def) => (def?.kind === 'person' || def?.kind === 'workflow' ? def.kind : 'agent');
const isPersonStage = (def) => kindOf(def) === 'person';
const isWorkflowStage = (def) => kindOf(def) === 'workflow';

// The stages of a run that ran or run another workflow are waiting on that run while `running`, not on an agent's turn.
const waitsOnChild = (stage) => !!stage?.childRunId;

// A run whose every stage is approved or skipped: its work is done. When every stage was skipped (conditions ruled them
// all out) it is done too, without an output to hand on (finalStage is null).
const runComplete = (run) => (run?.stages || []).length > 0 && run.stages.every((s) => ['approved', 'skipped'].includes(s.status));

// The stage whose output a finished run hands on: the last approved stage in workflow order, or null.
const finalStage = (run) => [...(run?.stages || [])].reverse().find((s) => s.status === 'approved') || null;

module.exports = { KINDS, finalStage, isPersonStage, isWorkflowStage, kindOf, runComplete, waitsOnChild };
