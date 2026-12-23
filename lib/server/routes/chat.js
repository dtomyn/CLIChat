// Lumen server: Chats: sending, stopping, conversations and Approve cards (Azure DevOps changes, Foundry pauses, and
// proposals to start lifecycle runs or stages).
const store = require('../../store');
const registry = require('../../../providers');
const changesets = require('../../../tools/ado/changesets');
const foundryApprovals = require('../../foundry/approvals');
const workflowProposals = require('../../workflow-proposals');
const fileProposals = require('../../file-proposals');
const scriptProposals = require('../../script-proposals');
const { json, send } = require('../http-util');
const { runTurn, running, foundryConfigured, FOUNDRY_ADDRESS } = require('../chat');
const { decideChangeSet } = require('../ado-decisions');
const { decideWorkflowProposal, describeProposal } = require('../workflow-decisions');
const { decideFileProposal } = require('../file-decisions');
const scriptDecisions = require('../script-decisions');
const { cleanAccess, cleanFolders, isDriveRoot, missingFolders, samePath, wholeDriveChat, workspaceProblem } = require('../workspace');
const { stageDependents } = require('../lifecycle');
const { stageOfChat } = require('../stage-chats');
const chatSearch = require('../chat-search');
const teamLibrary = require('../../team-library');

async function handleChat(req, res) {
  const body = await json(req);
  if (body.providerId && !registry.get(body.providerId)) return send(res, 400, { error: `Unknown provider ${body.providerId}` });
  if (body.conversationId && running.has(body.conversationId)) return send(res, 409, { error: 'Wait for the current reply to finish first.' });
  // A stage's chat (stage-chats.js): what the stage and the stages after it allow.
  const own = body.conversationId ? stageOfChat(store.conversations.get(body.conversationId)) : null;
  if (own && !own.check) {
    const { run, stage } = own, index = run.stages.indexOf(stage), defs = (run.pipelineDefinition || store.pipelines.get(run.pipelineId))?.stages;
    if (stage.status === 'approved') return send(res, 409, { error: 'Send this approved stage back before changing it.' });
    const later = defs ? stageDependents(run, defs, stage.id) : run.stages.slice(index + 1);
    if (stage.status === 'skipped') return send(res, 409, { error: 'Add this stage back to the run before continuing its chat.' });
    if (stage.checkRunning || later.some((s) => s.status === 'running' || s.checkRunning || running.has(s.conversationId))) return send(res, 409, { error: 'Wait for the traceability check and later stages to finish first.' });
    // Only later stages that have started use this stage's output; skipped ones don't (stages after them are in `later` too).
    if (stage.status === 'review' && later.some((s) => !['pending', 'skipped'].includes(s.status))) return send(res, 409, { error: 'Send this stage back before changing inputs used by later stages.' });
    stage.checkSummary = ''; stage.gateConversationId = null; store.runs.save(run);
  }
  res.writeHead(200, NDJSON);
  // This page is the reply's first listener; once it has gone (tab closed or refreshed) the reply carries on unseen.
  let gone = false; res.on('close', () => { gone = true; });
  try { await runTurn(body, (ev) => { if (!res.destroyed) res.write(JSON.stringify(ev) + '\n'); }, { alive: () => !gone && !res.destroyed }); }
  catch (e) { res.write(JSON.stringify({ type: 'error', message: e.message }) + '\n'); }
  res.end();
}
const NDJSON = { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' };

// Joining a reply in progress (intent 83): the reply so far as one `snapshot` event, then its live events, then `done`.
// A chat that is not replying gets `done` at once. Leaving never affects the reply.
async function joinReply(res, id) {
  res.writeHead(200, NDJSON);
  const reply = running.get(id);
  if (!reply || typeof reply.listen !== 'function') return res.end(JSON.stringify({ type: 'done' }) + '\n');
  let gone = false;
  const write = (ev) => { if (!gone && !res.destroyed) res.write(JSON.stringify(ev) + '\n'); };
  write(reply.snapshot());
  const leave = reply.listen(write, () => !gone && !res.destroyed);
  res.on('close', () => { gone = true; leave(); });
  await reply.finished;
  leave();
  res.end();
}

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  // Approve cards for proposed Azure DevOps changes. Only these endpoints write to Azure DevOps (decision D3).
  if (resource === 'chat' && rid && action === 'approvals') {
    const conv = store.conversations.get(rid);
    if (!conv) return send(res, 404, { error: 'That chat could not be found.' });
    if (m === 'GET' && !sub) return send(res, 200, [...changesets.list(rid).map(changesets.describe), ...foundryApprovals.list(rid).map(foundryApprovals.describe), ...workflowProposals.list(rid).map(describeProposal), ...fileProposals.list(rid).map(fileProposals.describe), ...(await Promise.all(scriptProposals.list(rid).map(scriptDecisions.describe)))]);
    // Proposals from the Lumen guide to start a lifecycle run or stage: Apply creates or starts it (workflow-decisions.js).
    if (sub && workflowProposals.isProposalId(sub)) {
      if (m === 'GET') { const p = workflowProposals.load(rid, sub); return p ? send(res, 200, describeProposal(p)) : send(res, 404, { error: 'That proposal could not be found.' }); }
      if (m === 'POST' || m === 'DELETE') { const r = await decideWorkflowProposal(rid, sub, m === 'POST' ? 'apply' : 'discard'); return send(res, r.code, r.body); }
    }
    // Drafted updates to a section of a Markdown or text file: Apply writes the "(updated)" copy (file-decisions.js).
    if (sub && fileProposals.isProposalId(sub)) {
      if (m === 'GET') { const p = fileProposals.load(rid, sub); return p ? send(res, 200, fileProposals.describe(p)) : send(res, 404, { error: 'That proposal could not be found.' }); }
      if (m === 'POST' || m === 'DELETE') { const r = await decideFileProposal(rid, sub, m === 'POST' ? 'apply' : 'reject'); return send(res, r.code, r.body); }
    }
    // Requests to run a program of the person's own skill (plan 32): Run runs it on this computer (script-decisions.js).
    // Body { hash: the folder fingerprint the card showed, always: "don't ask again in this chat" } or { stopAllowing }.
    if (sub && scriptProposals.isScriptId(sub)) {
      if (m === 'GET') { const p = scriptProposals.load(rid, sub); return p ? send(res, 200, await scriptDecisions.describe(p)) : send(res, 404, { error: 'That request could not be found.' }); }
      if (m === 'POST') {
        const b = await json(req);
        if (b.stopAllowing === true) { const r = scriptDecisions.stopAllowing(rid, sub); return send(res, r.code, r.body); }
        const r = await scriptDecisions.decideScript(rid, sub, 'run', { hash: typeof b.hash === 'string' ? b.hash : null, always: b.always === true });
        return send(res, r.code, r.body);
      }
      if (m === 'DELETE') { const r = await scriptDecisions.decideScript(rid, sub, 'reject'); return send(res, r.code, r.body); }
    }
    // Approval pauses from Contoso agents in Microsoft Foundry. Deciding only records the choice; the chat then sends it to the
    // agent as the next turn (providers/foundry-agents.js), so the agent's reply appears in the conversation.
    if (sub && foundryApprovals.isFoundryId(sub)) {
      if (m === 'GET') { const a = foundryApprovals.load(rid, sub); return a ? send(res, 200, foundryApprovals.describe(a)) : send(res, 404, { error: 'That approval request could not be found.' }); }
      // Without the project address the decision couldn't reach the agent, so it isn't recorded and the card keeps waiting.
      if ((m === 'POST' || m === 'DELETE') && !foundryConfigured()) return send(res, 409, { error: FOUNDRY_ADDRESS });
      if (m === 'POST' || m === 'DELETE') { const r = foundryApprovals.decide(rid, sub, m === 'POST', store.settings.get().userName); return send(res, r.code, r.body); }
    }
    if (m === 'GET' && sub) { const cs = changesets.load(rid, sub); return cs ? send(res, 200, changesets.describe(cs)) : send(res, 404, { error: 'That proposal could not be found.' }); }
    if (m === 'POST' && sub === 'apply-all') {
      const body = await json(req);
      // Azure DevOps change sets only: Foundry pauses, workflow proposals, file updates and programs are decided one at a time.
      const ids = (Array.isArray(body.ids) ? body.ids.map(String) : changesets.list(rid).filter((x) => x.status === 'pending').map((x) => x.id))
        .filter((id) => !workflowProposals.isProposalId(id) && !fileProposals.isProposalId(id) && !scriptProposals.isScriptId(id) && !foundryApprovals.isFoundryId(id));
      const out = [];
      for (const id of ids) {
        const r = await decideChangeSet(rid, id, 'apply');
        out.push(r.body);
        if (r.code === 400) return send(res, 400, r.body);
      }
      return send(res, 200, out);
    }
    if ((m === 'POST' || m === 'DELETE') && sub) {
      const r = await decideChangeSet(rid, sub, m === 'POST' ? 'apply' : 'discard');
      return send(res, r.code, r.body);
    }
  }

  if (resource === 'conversations') {
    // Chat ids are letters, digits and dashes. Anything else would be cut down to another id (or to nothing) on the
    // way to a file name, and removing "nothing" would remove a whole folder of pending approvals.
    if (rid && !/^[A-Za-z0-9-]+$/.test(rid)) return send(res, 404, { error: 'Not found' });
    // `running`: a reply sent from a chat page is in progress there (the page asks again until it ends, to see the chat
    // become unread). Replies Lumen starts by itself (schedules, workflow stages) never make a chat unread, so aren't marked.
    if (m === 'GET' && !rid) return send(res, 200, store.conversations.list().map((c) => (running.get(c.id)?.page ? { ...c, running: true } : c)));
    // The trash (intent 78). Before the :id routes, so "trash" is never read as a chat id.
    if (rid === 'trash') {
      if (m === 'GET' && !action) return send(res, 200, store.conversations.trashed());
      if (m === 'DELETE') {
        if (action && !/^[A-Za-z0-9-]+$/.test(action)) return send(res, 404, { error: 'Not found' });
        const n = store.conversations.purge(action || undefined);
        return action && !n ? send(res, 404, { error: 'Not found' }) : send(res, 200, { ok: true, removed: n });
      }
    }
    if (m === 'POST' && rid && action === 'restore') return store.conversations.restore(rid) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'That chat is no longer in Deleted chats.' });
    // Search inside chats (intent 84). Before the :id routes, so "search" is never read as a chat id.
    if (m === 'GET' && rid === 'search' && !action) return send(res, 200, chatSearch.search(url.searchParams.get('q') || '', 30));
    if (m === 'POST' && rid && action === 'fork') {
      const c = store.conversations.get(rid); if (!c) return send(res, 404, { error: 'Not found' });
      // A chat saved with a whole drive before Lumen refused them isn't copied: its branch would get the drive too.
      if (isDriveRoot(c.workspace)) return send(res, 400, { error: wholeDriveChat(c.workspace) });
      const { uptoMessageId } = await json(req);
      // No uptoMessageId → an empty branch (used when branching before the first message).
      const idx = uptoMessageId ? c.messages.findIndex((x) => x.id === uptoMessageId) : -1;
      if (uptoMessageId && idx < 0) return send(res, 400, { error: "That message isn't in this chat any more." });
      const messages = JSON.parse(JSON.stringify(c.messages.slice(0, idx + 1))).map(({ feedback, partial, changes, undone, undoneFiles, ...x }) => ({ ...x, id: store.id(), copied: true })); // copied: insights skip them; Undo stays with the original reply (intent 85)
      // The summary of the earlier conversation (intent 82) goes with the branch only when the message it ends at is in it.
      const upTo = c.summary?.upTo ? c.messages.slice(0, idx + 1).findIndex((x) => x.id === c.summary.upTo) : -1;
      const summary = upTo >= 0 && typeof c.summary.text === 'string' ? { summary: { ...c.summary, upTo: messages[upTo].id } } : {};
      // The chat's own skills (such as Azure DevOps on a hand-off chat) go with it; its workflow-stage link doesn't.
      const fork = store.conversations.create({ assistantId: c.assistantId, access: c.access, ...(typeof c.web === 'boolean' ? { web: c.web } : {}), workspace: c.workspace, pinned_files: c.pinned_files || [], ...(Array.isArray(c.extraFolders) ? { extraFolders: (await cleanFolders(c.extraFolders, { previous: c.extraFolders, workspace: c.workspace })).folders } : {}), ...(Array.isArray(c.skills) && c.skills.length ? { skills: [...c.skills] } : {}), title: `${c.title} (branch)`, messages, ...summary, sessions: {}, forkedFrom: { id: c.id, messageId: uptoMessageId || null, title: c.title } });
      return send(res, 200, fork);
    }
    if (m === 'GET' && rid) { const c = store.conversations.get(rid); return c ? send(res, 200, { ...c, running: running.has(c.id), missingFolders: await missingFolders(c, store.settings.get()) }) : send(res, 404, { error: 'Not found' }); }
    // PATCHes read the body before the chat: a reply that ends while the body arrives saves the chat, and saving a copy
    // read before that would lose the reply.
    if (m === 'PATCH' && rid && action === 'messages' && sub) {
      const { feedback } = await json(req);
      const c = store.conversations.get(rid); if (!c) return send(res, 404, { error: 'Not found' });
      const msg = c.messages.find((x) => x.id === sub); if (!msg || msg.role !== 'assistant') return send(res, 404, { error: "That reply isn't in this chat any more." });
      if (!feedback || !feedback.rating) delete msg.feedback;
      else if (['up', 'down'].includes(feedback.rating)) {
        msg.feedback = { rating: feedback.rating, at: Date.now() };
        const reason = String(feedback.reason || '').trim().slice(0, 80), note = String(feedback.note || '').trim().slice(0, 2000);
        if (reason) msg.feedback.reason = reason;
        if (note) msg.feedback.note = note;
      } else return send(res, 400, { error: 'Unknown rating.' });
      store.conversations.save(c);
      return send(res, 200, { feedback: msg.feedback || null });
    }
    if (m === 'PATCH' && rid) {
      const p = await json(req);
      const before = store.conversations.get(rid); if (!before) return send(res, 404, {});
      if ('pinned_files' in p && (!Array.isArray(p.pinned_files) || p.pinned_files.some((x) => typeof x !== 'string'))) return send(res, 400, { error: 'Pinned files must be a list of paths.' }); if ('unread' in p && typeof p.unread !== 'boolean') return send(res, 400, { error: 'Unread must be true or false.' });
      // The folder checks wait on the disk (a network share can be slow to answer), so, like the body, they come before
      // the chat is read for keeps.
      if ('workspace' in p) { const problem = await workspaceProblem(p.workspace); if (problem) return send(res, 400, { error: problem }); }
      // Other folders the chat can use. The engines are told them on every turn, so the engine's memory of the chat stays.
      if ('extraFolders' in p) {
        const r = await cleanFolders(p.extraFolders, { previous: before.extraFolders || [], workspace: p.workspace || before.workspace });
        if (r.error) return send(res, 400, { error: r.error });
        p.extraFolders = r.folders;
      }
      const c = store.conversations.get(rid); if (!c) return send(res, 404, {});
      if ('web' in p && typeof p.web !== 'boolean') return send(res, 400, { error: 'Choose whether Lumen may use the web.' });
      if ('access' in p) p.access = cleanAccess(p.access, cleanAccess(c.access)); if ('title' in p) p.title = String(p.title ?? '').slice(0, 200);
      if ('assistantId' in p) {
        // Switching agents mid-chat: the engine's saved session carries the old agent's instructions, so forget it;
        // the next turn replays the stored history (replayPlan / replayText in chat.js) under the new agent.
        if (typeof p.assistantId !== 'string' || !teamLibrary.agent(p.assistantId)) return send(res, 400, { error: 'That agent could not be found.' });
        if (running.has(c.id)) return send(res, 409, { error: 'Wait for the current reply to finish first.' });
        if (stageOfChat(c)?.check === false) return send(res, 409, { error: 'Workflow stages keep the agent the workflow chose.' });
        if (p.assistantId !== c.assistantId) { c.assistantId = p.assistantId; c.sessions = {}; }
      }
      // Moving the chat to another folder: the engine's memory of it belongs to the old folder, so the next turn replays the history.
      if ('workspace' in p && p.workspace !== c.workspace) {
        c.sessions = {};
        // The new project folder is no longer one of the chat's other folders.
        const extra = 'extraFolders' in p ? p.extraFolders : c.extraFolders;
        if (Array.isArray(extra)) p.extraFolders = extra.filter((f) => !samePath(f, p.workspace));
      }
      for (const k of ['title', 'pinned', 'pinned_files', 'access', 'web', 'workspace', 'unread', 'extraFolders']) if (k in p) c[k] = p[k]; const saved = store.conversations.save(c); return send(res, 200, { ...saved, missingFolders: await missingFolders(saved, store.settings.get()) }); }
    // Deleting a chat also stops its reply, which then isn't saved back.
    if (m === 'DELETE' && rid) { running.get(rid)?.abort(); store.conversations.trash(rid); changesets.removeConversation(rid); foundryApprovals.removeConversation(rid); workflowProposals.removeConversation(rid); fileProposals.removeConversation(rid); scriptProposals.removeConversation(rid); return send(res, 200, { ok: true }); }
  }

  if (resource === 'chat' && m === 'POST' && !rid) return handleChat(req, res);
  if (resource === 'chat' && rid && action === 'stream' && m === 'GET') return /^[A-Za-z0-9-]+$/.test(rid) ? joinReply(res, rid) : send(res, 404, { error: 'Not found' });
  if (resource === 'chat' && action === 'stop' && m === 'POST') { running.get(rid)?.abort(); return send(res, 200, { ok: true }); }
};
