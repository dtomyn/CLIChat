// Lumen server: Apply or Discard of a proposal from chat to start a lifecycle run or a stage (plan 27). Applying goes
// through the same createRun / startStage as the Lifecycle page, so the same checks apply, and a stage is never
// started past its approval gate. While the proposal can't be applied (a missing name, a stage not ready yet) it stays
// pending and the person can try again.
const path = require('path');
const store = require('../store');
const { agentFor } = require('../retired-agents');
const proposals = require('../workflow-proposals');
const { advanceLater, createRun, startStage } = require('./lifecycle');
const { personName } = require('./run-audit');
const { addNote } = require('./notes');

const deciding = new Set(); // proposal ids being applied right now (blocks double clicks)

// What the card shows, looked up from the store: the same values Apply acts on.
const look = { pipeline: (id) => store.pipelines.get(id), run: (id) => store.runs.get(id), assistant: (id) => agentFor(id, store) };
const describeProposal = (p) => proposals.describe(p, look);

/** Apply or discard a staged proposal after a person clicked the button. Returns { code, body }. */
async function decideWorkflowProposal(conversationId, id, decision) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That proposal could not be found.' } };
  if (p.status !== 'pending') return { code: 409, body: { ...describeProposal(p), error: `This proposal was already ${p.status}.` } };
  if (deciding.has(p.id)) return { code: 409, body: { error: 'This proposal is already being applied.' } };
  const conv = store.conversations.get(conversationId);
  if (!conv) return { code: 404, body: { error: 'That chat could not be found.' } };
  deciding.add(p.id);
  try {
    // The title as the card showed it, worked out from the request (the note to the AI uses it too).
    p.title = describeProposal(p).title;
    if (decision === 'discard') {
      p.status = 'discarded';
      p.result = { message: 'Discarded. Nothing was created or started.', links: [] };
    } else {
      const by = personName();
      const link = (runId) => [{ label: 'Open the run', url: `#/run/${runId}` }];
      const q = p.request || {};
      if (p.kind === 'run') {
        // A run goes in this chat's project folder; the proposal must have been made for that folder.
        if (!conv.workspace || !q.workspace || path.resolve(q.workspace) !== path.resolve(conv.workspace)) {
          return { code: 409, body: { error: "This chat's project folder isn't the one the run was proposed for. Ask for the run again." } };
        }
        const r = createRun({ pipelineId: q.pipelineId, name: q.name, workspace: conv.workspace, sources: q.sources, autopilot: q.autopilot === true, inputs: q.inputs, by });
        if (r.error) return { code: r.status, body: { error: r.error, ...(/Set your name/.test(r.error) ? { needName: true } : {}) } };
        p.result = { message: `Created the run "${r.run.name}".${r.run.autopilot ? ' It runs automatically until a gate.' : ' Start its first stage on the run page.'}`, links: link(r.run.id), runId: r.run.id };
        // Autopilot takes its first step after the card has its answer.
        if (r.run.autopilot) advanceLater(r.run.id);
      } else if (p.kind === 'stage') {
        const run = store.runs.get(q.runId);
        if (!run) return { code: 404, body: { error: 'That run no longer exists.' } };
        // A stage starts in its run's project folder, which must be this chat's (as for a run).
        if (!conv.workspace || path.resolve(run.workspace) !== path.resolve(conv.workspace)) {
          return { code: 409, body: { error: `This chat's project folder isn't the folder of the run "${run.name}". Start the stage on the run page instead.` } };
        }
        // Never with override: a stage proposed from chat starts only once the stages it starts after are approved.
        const r = startStage(run, q.stageId, { by });
        if (r.error) return { code: r.status, body: { error: r.error } };
        p.result = { message: `Started "${describeProposal(p).rows[0].after}" in the run "${run.name}".`, links: link(run.id), runId: run.id };
      } else return { code: 400, body: { error: 'Lumen does not know this kind of proposal.' } };
      p.status = 'applied';
    }
    p.decidedAt = Date.now(); p.decidedBy = String(store.settings.get().userName || '').trim() || null;
    proposals.save(p);
    addNote(conv, p.id, proposals.outcomeNote(p));
    return { code: 200, body: describeProposal(p) };
  } finally { deciding.delete(p.id); }
}

module.exports = { decideWorkflowProposal, describeProposal };
