// Lumen server: Apply or Discard of a proposal from chat to start a lifecycle run or a stage (plan 27). Applying goes
// through the same createRun / startStage as the Lifecycle page, so the same checks apply, and a stage is never
// started past its approval gate. While the proposal can't be applied (a missing name, a stage not ready yet) it stays
// pending and the person can try again.
const store = require('../store');
const proposals = require('../workflow-proposals');
const { advance, createRun, stageName, startStage } = require('./lifecycle');
const { personName } = require('./run-audit');

const deciding = new Set(); // proposal ids being applied right now (blocks double clicks)

/** Apply or discard a staged proposal after a person clicked the button. Returns { code, body }. */
async function decideWorkflowProposal(conversationId, id, decision) {
  const p = proposals.load(conversationId, id);
  if (!p) return { code: 404, body: { error: 'That proposal could not be found.' } };
  if (p.status !== 'pending') return { code: 409, body: { ...proposals.describe(p), error: `This proposal was already ${p.status}.` } };
  if (deciding.has(p.id)) return { code: 409, body: { error: 'This proposal is already being applied.' } };
  deciding.add(p.id);
  try {
    if (decision === 'discard') {
      p.status = 'discarded';
      p.result = { message: 'Discarded. Nothing was created or started.', links: [] };
    } else {
      const by = personName();
      const link = (runId) => [{ label: 'Open the run', url: `#/run/${runId}` }];
      if (p.kind === 'run') {
        const q = p.request || {};
        const r = createRun({ pipelineId: q.pipelineId, name: q.name, workspace: q.workspace, sources: q.sources, autopilot: q.autopilot === true, by });
        if (r.error) return { code: r.status, body: { error: r.error, ...(/Set your name/.test(r.error) ? { needName: true } : {}) } };
        p.result = { message: `Created the run "${r.run.name}".${r.run.autopilot ? ' It runs automatically until a gate.' : ' Start its first stage on the run page.'}`, links: link(r.run.id), runId: r.run.id };
        if (r.run.autopilot) await advance(r.run.id);
      } else if (p.kind === 'stage') {
        const run = store.runs.get(p.request?.runId);
        if (!run) return { code: 404, body: { error: 'That run no longer exists.' } };
        // Never with override: a stage proposed from chat starts only once the stages it starts after are approved.
        const r = startStage(run, p.request.stageId, { by });
        if (r.error) return { code: r.status, body: { error: r.error } };
        p.result = { message: `Started "${stageName(run, p.request.stageId)}" in the run "${run.name}".`, links: link(run.id), runId: run.id };
      } else return { code: 400, body: { error: 'Lumen does not know this kind of proposal.' } };
      p.status = 'applied';
    }
    p.decidedAt = Date.now(); p.decidedBy = String(store.settings.get().userName || '').trim() || null;
    proposals.save(p);
    const conv = store.conversations.get(conversationId);
    if (conv) { conv.adoNotes = [...(conv.adoNotes || []), { id: p.id, text: proposals.outcomeNote(p) }]; store.conversations.save(conv); }
    return { code: 200, body: proposals.describe(p) };
  } finally { deciding.delete(p.id); }
}

module.exports = { decideWorkflowProposal };
