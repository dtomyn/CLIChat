// Lumen server: One chat turn: prompts, history replay, streaming the engine's events into the saved reply.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const registry = require('../../providers');
const skills = require('../skills');
const workiq = require('../workiq');
const changesets = require('../../tools/ado/changesets');
const foundryApprovals = require('../foundry/approvals');
const workflowProposals = require('../workflow-proposals');
const { WHOLE_DRIVE, cleanAccess, folderFile, foundFolders, inside, isDriveRoot, namedFolders, resolveWorkspace, usableFolders, wholeDriveChat, workspaceFile } = require('./workspace');
const { labelUnapproved } = require('./stage-output');
const { stageOfChat } = require('./stage-chats');
const teamLibrary = require('../team-library');

// Conversations with a reply in progress: conversationId -> Reply. `running.get(id)?.abort()` stops one.
const running = new Map();
// How often a reply in progress is written to the chat's file (intent 83). Tests set it lower.
const options = { partialSaveMs: 10000 };

/**
 * A reply in progress (intent 83). It holds the reply as built so far (`msg`, the object that will be saved; null until
 * the turn has got that far) and the listeners it is streamed to: the page that started it, then any page that joins
 * (GET /api/chat/:id/stream). Every event goes to every listener; a listener that fails or goes away never affects the
 * reply. `page` marks a turn started from a chat page: when it finishes and no page is listening, the chat is unread.
 */
class Reply {
  constructor() {
    this.ac = new AbortController(); this.msg = null; this.listeners = new Set(); this.page = false;
    this.finished = new Promise((resolve) => { this.end = resolve; });
  }
  get signal() { return this.ac.signal; }
  abort() { this.ac.abort(); }
  // Adds a listener: `send(ev)` gets every event; `alive()` says whether a page is still there to see them (none: the
  // listener is not a page). Returns the function that removes it.
  listen(send, alive) { const l = { send, alive }; this.listeners.add(l); return () => this.listeners.delete(l); }
  emit(ev) { for (const l of [...this.listeners]) { try { l.send(ev); } catch (e) { this.listeners.delete(l); } } }
  watched() { return [...this.listeners].some((l) => l.alive && l.alive()); }
  // What a page joining now is sent first: the reply so far, steps with their done state, files and approvals.
  snapshot() {
    const m = this.msg;
    return { type: 'snapshot', message: m ? { id: m.id, content: m.content, tools: m.tools.map((t) => ({ ...t })), files: [...m.files], approvals: [...m.approvals], ...(m.error ? { error: m.error } : {}), createdAt: m.createdAt } : null };
  }
}


function buildSystemPrompt(assistant, settings, activeSkills = [], access = 'read', skillCtx = {}) {
  const parts = [];
  if (assistant?.instructions) parts.push(assistant.instructions);
  if (settings.userName) parts.push(`The user's name is ${settings.userName}.`);
  parts.push(`You are running inside Lumen, a chat app for non-technical business users. Format answers in GitHub-flavored Markdown. Never ask the user to run terminal commands; do the work yourself or explain in plain language. Refer to the working directory as "your project folder". Today is ${new Date().toDateString()}.`);
  // Suggestion chips (plan 01, optional): a predictable closing line makes the UI's "suggested next step" extraction reliable.
  // Remove this push to revert.
  parts.push('When it genuinely helps, end a substantive reply with a final line in the form "**Suggested next step:** <one short imperative sentence>". Skip it for quick factual answers and small talk.');
  // Other folders the chat may use; the engines and Lumen's tools are given the same list.
  const others = access === 'chat' ? [] : skillCtx.folders || [];
  if (others.length) parts.push(`You may also use these folders: ${others.map((f) => `"${f}"`).join(', ')}. New files go in the project folder unless the user names one of these folders.`);
  const sk = skills.promptFor(activeSkills, access, skillCtx);
  if (sk) parts.push(sk);
  return parts.join('\n\n');
}

// Replays only the last 12 messages, so after a rewind or engine switch older context is dropped. A user message names
// the files that were attached to it, as the engine saw them then (stored messages keep only the typed text): relative
// to the project folder, or in full when elsewhere (another of the chat's folders).
function historyPrompt(conv, message) {
  const named = (p) => { const r = conv.workspace && path.isAbsolute(p) ? path.relative(conv.workspace, p) : ''; return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p; };
  const files = (m) => { const list = m.role === 'user' ? (m.attachments || []).map((a) => a?.path || a?.name).filter((p) => typeof p === 'string' && p) : []; return list.length ? `\n\n[Attached files: ${list.map((p) => `"${named(p)}"`).join(', ')}]` : ''; };
  const recent = conv.messages.slice(-12).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}${files(m)}`).join('\n\n');
  return recent ? `Conversation so far:\n\n${recent}\n\n---\n\nUser: ${message}` : message;
}

// Said when a chat's project folder can't be found (a disconnected drive, a renamed or deleted folder).
const missingFolder = (ws) => `This chat's project folder "${path.basename(String(ws || '')) || ws}" can't be found. Reconnect the drive or folder, or choose another folder for this chat, then send your message again.`;

async function autoTitle(conv, provider, firstMessage) {
  const fallback = firstMessage.replace(/\s+/g, ' ').trim().slice(0, 48) + (firstMessage.length > 48 ? '…' : '');
  conv.title = fallback;
  store.conversations.save(conv);
  const t = await provider.complete({ prompt: `Write a 2-5 word title (no quotes, no punctuation at the end) for a chat that starts with:\n\n${firstMessage.slice(0, 1500)}` }).catch(() => '');
  const clean = t.split('\n')[0].replace(/^["'#*\s]+|["'.*\s]+$/g, '').slice(0, 60);
  if (clean) { const fresh = store.conversations.get(conv.id); if (fresh) { fresh.title = clean; store.conversations.save(fresh); } return clean; }
  return fallback;
}

// The web is on unless this chat or Settings says off: the chat's own choice wins; older files have neither.
const webOn = (conv, settings) => (typeof conv?.web === 'boolean' ? conv.web : settings?.web !== false);
const modelLabel = (provider, id) => (provider.models || []).find((m) => m.id === id)?.label || id || 'Default';

// One turn of a chat. The chat counts as running from the moment the turn is asked for, before its folders are looked
// at: a workflow stage whose chat isn't running counts as interrupted (reconcileRun), and a second turn must wait. If
// the turn can't start, the chat is free again.
// `out` is the first listener of the reply; `alive` (a chat page's request) says whether that page is still there.
async function runTurn(body, out = () => {}, { alive } = {}) {
  const id = typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : null;
  if (id && running.has(id)) throw new Error('Wait for the current reply to finish first.');
  const reply = new Reply();
  reply.page = typeof alive === 'function';
  reply.listen(out, alive);
  if (id) running.set(id, reply);
  try { return await takeTurn(body, (ev) => reply.emit(ev), reply); }
  finally { if (running.get(reply.convId || id) === reply) running.delete(reply.convId || id); reply.end(); }
}

async function takeTurn(body, out, reply) {
  const settings = store.settings.get();
  let providerId = body.providerId || settings.providerId;
  let provider = registry.get(providerId);
  if (!provider) throw new Error(`Unknown provider ${providerId}`);

  // The folders this turn may use are looked at first: a network share can take a while to answer, and a copy of the
  // chat read before that wait could save over a change made meanwhile. So the chat is read for keeps afterwards, and
  // from there to the start of the reply nothing waits. A folder named only after the look counts as can't be found. A
  // whole drive or share is refused below without being looked at, so a share is never looked up on the network.
  const ahead = body.conversationId ? store.conversations.get(body.conversationId) : null;
  const found = await foundFolders([body.workspace, ahead?.workspace, ...namedFolders(ahead, settings)].filter((p) => !isDriveRoot(p)));
  let conv = body.conversationId ? store.conversations.get(body.conversationId) : null;
  const isNew = !conv;
  if (conv && body.truncateFrom) {
    // Rewind (edit / retry): drop the message and everything after it. The engine's own session still remembers the
    // dropped turns, so forget it; the next turn then replays the stored history through historyPrompt.
    if (running.has(conv.id) && running.get(conv.id) !== reply) throw new Error('Wait for the current reply to finish first.');
    const idx = conv.messages.findIndex((x) => x.id === body.truncateFrom);
    if (idx >= 0) { conv.messages = conv.messages.slice(0, idx); conv.sessions = {}; }
  }
  // A new chat is never started in a whole drive (resolveWorkspace would quietly pick the notebook instead).
  if (!conv && isDriveRoot(body.workspace)) throw new Error(WHOLE_DRIVE);
  const startWeb = typeof body.web === 'boolean' && !conv ? { web: body.web } : {}; // a new chat may start with its own choice
  if (!conv) conv = store.conversations.create({ ...startWeb, assistantId: typeof body.assistantId === 'string' && body.assistantId ? body.assistantId : 'lumen', workspace: await resolveWorkspace(body.workspace), access: cleanAccess(body.access, cleanAccess(settings.access)), pinned_files: Array.isArray(body.pinned_files) ? body.pinned_files.filter((p) => typeof p === 'string') : [] });
  if (running.has(conv.id) && running.get(conv.id) !== reply) throw new Error('Wait for the current reply to finish first.');
  if (body.access) conv.access = cleanAccess(body.access, cleanAccess(conv.access));
  if (!isNew && body.workspace && body.workspace !== conv.workspace) {
    // The chat moves to another folder. The engine's memory of the chat belongs to the old folder (Claude keeps it per
    // folder), so forget it: the next turn replays the stored history.
    if (isDriveRoot(body.workspace)) throw new Error(WHOLE_DRIVE);
    if (!found(body.workspace)) throw new Error(missingFolder(body.workspace));
    conv.workspace = body.workspace; conv.sessions = {};
  }
  // A chat saved with a whole drive before Lumen refused them: the engine would get the whole drive, so ask for a folder.
  if (isDriveRoot(conv.workspace)) throw new Error(wholeDriveChat(conv.workspace));
  // A chat never moves to another folder by itself: when its folder is missing, say so instead of working elsewhere.
  // (A new chat's folder was just made sure of by resolveWorkspace, before the chat existed.)
  if (!isNew && !found(conv.workspace)) throw new Error(missingFolder(conv.workspace));
  // The person's own agents and built-ins, then the team library's (intent 80). A shared agent carries no file access of
  // its own, so the chat keeps the access it was started with (the person's default unless they chose another). A chat
  // whose agent has gone (deleted, or no longer shared) carries on with Lumen.
  const assistant = teamLibrary.agent(conv.assistantId) || store.assistants.get('lumen');
  // Contoso agents hosted in Microsoft Foundry always run on the Foundry engine, whatever engine is set for other chats.
  if (assistant?.foundry?.agent && registry.get('foundry')) { providerId = 'foundry'; provider = registry.get('foundry'); }
  if (provider?.agentOnly && !assistant?.foundry?.agent) throw new Error('Microsoft Foundry only runs the Contoso agents. Choose another AI engine in Settings for this chat.');
  // Only the engine's own response modes reach its command line.
  const requestedModel = body.model || settings.model;
  const model = (provider.models || []).some((x) => x.id === requestedModel) ? requestedModel : 'default';

  let message = String(body.message || '').trim();
  // The project folder first, then the other folders this chat (or Settings, for every chat) lets it use.
  const folders = usableFolders(conv, settings, found);
  // Only files inside the chat's folders can be attached (uploads land in the project folder's Attachments/ folder).
  const attachments = (Array.isArray(body.attachments) ? body.attachments : []).map((p) => folderFile(p, folders)).filter(Boolean);
  const rel = (p) => { const r = path.relative(conv.workspace, p); return r.startsWith('..') || path.isAbsolute(r) ? p : r; };
  if (attachments.length) message += `\n\n[Attached files: ${attachments.map((p) => `"${rel(p)}"`).join(', ')}]`;
  const pinned = (conv.pinned_files || []).map((p) => folderFile(p, folders)).filter(Boolean);
  let access = cleanAccess(conv.access);
  if ((attachments.length || pinned.length) && access === 'chat') access = 'read';
  // Files attached earlier in the chat keep their skills on, so follow-ups ("apply the approved changes") have the same tools.
  const earlier = (conv.messages || []).flatMap((m) => (m.attachments || []).map((a) => a.path)).filter(Boolean);
  // The chat a lifecycle stage (or its check) runs in never proposes starting runs or stages itself.
  const stageChat = !!stageOfChat(conv);
  const skillCtx = { ado: settings.ado, workiq: settings.workiq, providerId, dataDir: store.DATA, conversationId: conv.id, scheduled: !!conv.scheduled, stageChat, folders: folders.slice(1) };
  const activeSkills = skills.resolve([
    ...(assistant?.skills || []), ...(conv.skills || []), skills.GUIDE, // every chat can answer questions about Lumen itself
    ...(skills.workiqReady(settings.workiq, skillCtx) ? ['microsoft-365'] : []),
  ], [...attachments, ...pinned, ...earlier]);
  const tools = skills.toolConfig(activeSkills, access, conv.workspace, skillCtx);
  const web = webOn(conv, settings); // the web tools are only given to the engine when this is true
  // Outcomes of Azure DevOps change sets and workflow proposals applied or discarded since the last turn, so the AI knows
  // what really happened.
  const notes = (conv.adoNotes || []).slice();
  if (notes.length) message = `[Lumen update: ${notes.map((n) => n.text).join(' ')}]

${message}`;

  const userMsg = { id: store.id(), role: 'user', content: String(body.message || '').trim(), attachments: attachments.map((p) => ({ path: p, name: path.basename(p) })), createdAt: Date.now() };
  if (body.recipeId) userMsg.recipeId = String(body.recipeId);
  const asstMsg = { id: store.id(), role: 'assistant', content: '', tools: [], files: [], approvals: [], createdAt: Date.now(), providerId };
  reply.msg = asstMsg;
  if (tools?.servers?.office && (access === 'edit' || access === 'full')) tools.servers.office.env.LUMEN_SNAPSHOT_DIR = path.join(conv.workspace, '.lumen', 'snapshots', asstMsg.id);
  const priorMessages = conv.messages.slice();
  conv.messages.push(userMsg);
  store.conversations.save(conv);
  out({ type: 'conversation', conversation: { id: conv.id, title: conv.title, assistantId: conv.assistantId, isNew }, userMessageId: userMsg.id, assistantMessageId: asstMsg.id });

  running.set(conv.id, reply); reply.convId = conv.id;
  // Note: closing the tab does NOT cancel the reply — it finishes and is saved. Use the Stop button (/api/chat/:id/stop) to cancel.

  // The chat's messages as they will be saved: earlier ones from disk (feedback given while this reply ran is kept), then
  // this turn's two.
  const withReply = (fresh, answer) => [...priorMessages.map((pm) => fresh.messages.find((x) => x.id === pm.id) || pm), userMsg, answer];
  // The reply so far is written to the chat's file every so often, marked partial (intent 83): a page opened meanwhile
  // reads it, and if Lumen is closed mid-reply the next start marks it interrupted (markInterrupted). Only when it changed;
  // never for a chat deleted meanwhile; `updatedAt` is left alone.
  let changed = false;
  const savePartial = () => {
    if (!changed) return;
    changed = false;
    try {
      const fresh = store.conversations.get(conv.id); if (!fresh) return;
      fresh.messages = withReply(fresh, { ...asstMsg, tools: asstMsg.tools.map((t) => ({ ...t })), files: [...asstMsg.files], approvals: [...asstMsg.approvals], partial: true });
      store.conversations.save(fresh, { touch: false });
    } catch (e) { console.error(`Lumen couldn't save the reply so far: ${e.message}`); }
  };

  const sessionId = provider.supportsResume ? conv.sessions?.[providerId] : null;
  // If this provider has no session yet but the conversation has history (e.g. switched engines), replay it.
  const prompt = (!sessionId && priorMessages.length) ? historyPrompt({ messages: priorMessages, workspace: conv.workspace }, message) : message;

  // Files the engine reports are kept only when they are inside one of the chat's folders, judged on the path alone (no
  // disk access): a path such as \\host\share\x.md is never stored, and so never looked at later.
  const inFolder = (p) => { if (typeof p !== 'string' || !p) return null; const file = path.resolve(conv.workspace, p); return folders.some((f) => inside(file, path.resolve(f))) ? file : null; };
  const addFile = (p) => { const file = inFolder(p); if (file && !asstMsg.files.includes(file)) asstMsg.files.push(file); };
  let reported = null; // the engine's own { costUsd, durationMs }, when it reports one
  let lost = false; // the engine no longer has the conversation this chat continues (session_lost)
  let streamed = false; // anything of the reply has reached the person
  const emit = (ev) => {
    if (ev.type === 'connection' && ev.server === 'm365') { workiq.record(providerId, ev); return; }
    // One engine's memory at a time: the others missed this turn, so a later switch back replays the stored history.
    if (ev.type === 'session') { conv.sessions = { [providerId]: ev.id }; return; }
    if (ev.type === 'session_lost') { lost = true; return; }
    if (ev.type === 'text') asstMsg.content += ev.text;
    if (ev.type === 'tool') asstMsg.tools.push({ id: ev.id, icon: ev.icon, label: ev.label, file: ev.file });
    if (ev.type === 'tool' && ev.file && ev.writes) addFile(ev.file);
    if (ev.type === 'tool_done') { const t = asstMsg.tools.find((x) => x.id === ev.id); if (t) t.ok = ev.ok; }
    if (ev.type === 'file' && ev.path) addFile(ev.path);
    if (ev.type === 'error') asstMsg.error = ev.message;
    if (ev.type === 'approval') { if ((!changesets.load(conv.id, ev.id) && !foundryApprovals.load(conv.id, ev.id) && !workflowProposals.load(conv.id, ev.id)) || asstMsg.approvals.includes(ev.id)) return; asstMsg.approvals.push(ev.id); }
    if (ev.type === 'usage') { reported = ev; return; }
    if (['text', 'tool', 'tool_done', 'file', 'approval'].includes(ev.type)) streamed = true;
    if (['text', 'tool', 'tool_done', 'file', 'approval', 'error'].includes(ev.type)) changed = true;
    out(ev);
  };

  const titlePromise = isNew ? autoTitle(conv, provider, userMsg.content || 'New chat') : null;

  const started = Date.now();
  const runEngine = (sid, text) => provider.run({
    prompt: text, sessionId: sid, cwd: conv.workspace, folders: folders.slice(1), model, access, web, signal: reply.signal, tools,
    // For engines that need the structured request (Microsoft Foundry): the agent, the typed text, the attached files and
    // an approval decision from an Approve card. CLI engines ignore these.
    assistant, message: String(body.message || '').trim(), attachments, conversationId: conv.id,
    approval: body.foundryApproval && typeof body.foundryApproval.id === 'string' ? { id: body.foundryApproval.id, approve: body.foundryApproval.approve === true } : null,
    systemPrompt: [buildSystemPrompt(assistant, settings, activeSkills, access, skillCtx), pinned.length ? `Key files for this chat (read them when relevant): ${pinned.map((p) => JSON.stringify(rel(p))).join(', ')}` : ''].filter(Boolean).join('\n\n'),
  }, emit);
  const partialTimer = setInterval(savePartial, options.partialSaveMs); partialTimer.unref();
  try {
    await runEngine(sessionId, prompt);
    if (lost) {
      // The engine has lost the conversation this chat continued (Claude after the folder changed, or after it cleaned up
      // old conversations). Forget it; when nothing has been shown yet, try once more with the stored history.
      lost = false;
      conv.sessions = { ...(conv.sessions || {}) };
      delete conv.sessions[providerId];
      if (!streamed && !reply.signal.aborted) {
        await runEngine(null, priorMessages.length ? historyPrompt({ messages: priorMessages, workspace: conv.workspace }, message) : message);
        if (lost) emit({ type: 'error', message: 'Lumen couldn\'t pick up this chat where it left off. Send your message again.' });
      } else if (!reply.signal.aborted) emit({ type: 'error', message: 'Lumen couldn\'t pick up this chat where it left off. Send your message again to continue from the recent messages.' });
    }
  } catch (e) { emit({ type: 'error', message: e.message }); }
  finally { clearInterval(partialTimer); }

  running.delete(conv.id);
  if (reply.signal.aborted) asstMsg.stopped = true;
  asstMsg.usage = reported
    ? { durationMs: reported.durationMs ?? Date.now() - started, costUsd: reported.costUsd, model: modelLabel(provider, model) }
    : { durationMs: Date.now() - started };
  const onDisk = store.conversations.get(conv.id);
  if (!onDisk && !store.conversations.exists(conv.id)) {
    // The chat was deleted while this reply ran (deleting also stops the reply): don't bring it back.
    out({ type: 'done', message: { id: asstMsg.id, files: [], usage: asstMsg.usage, ...(asstMsg.stopped ? { stopped: true } : {}) } });
    return { conversation: null, message: asstMsg };
  }
  const fresh = onDisk || conv;
  // Access and folder were saved with the user's message; a change made while the reply ran is newer, so it stays. A chat
  // moved to another folder meanwhile starts afresh there (the engine's memory belongs to the old folder).
  fresh.sessions = fresh.workspace === conv.workspace ? conv.sessions : {};
  // Outcomes are only consumed by a turn that went through; otherwise the next turn tells the AI again.
  if (notes.length && !asstMsg.error && !asstMsg.stopped) fresh.adoNotes = (fresh.adoNotes || []).filter((n) => !notes.some((x) => x.id === n.id));
  // Take earlier messages from disk, so feedback given while this reply was running isn't lost.
  fresh.messages = withReply(fresh, asstMsg);
  // A reply started from a chat page that finished with no page there to see it: the chat is unread (intent 83). Not a
  // stopped one: Stop (which also ends the page's request) or closing Lumen is the person's own doing.
  if (reply.page && !reply.watched() && !asstMsg.stopped) fresh.unread = true;
  store.conversations.save(fresh);
  // Required here because lifecycle.js itself requires this file.
  const lifecycle = require('./lifecycle');
  const recount = [];
  // A stage's chat: a reply there may change its output (the run is read as saved now).
  const own = stageOfChat(fresh);
  if (own && !own.check) {
    const { run, stage } = own;
    if (['rework', 'review'].includes(stage.status) && !asstMsg.error && !asstMsg.stopped && workspaceFile(stage.outputPath, run.workspace)) {
      if (stage.status === 'rework' && stage.unapprovedInputs) labelUnapproved(stage);
      // The stage goes (back) to review; its facts are counted again once the reply is done.
      // A problem noted before (e.g. "The stage was interrupted… Open its chat to continue") is settled by this reply.
      stage.status = 'review'; stage.error = ''; lifecycle.auditFinished(run, stage, 'chat');
      // A follow-up reply may restate the stage's decision (ignored once a person has set it).
      lifecycle.noteDecision(run, stage, asstMsg.content, { fromChat: true });
      lifecycle.markCounting(run, stage); store.runs.save(run);
      recount.push([run.id, stage.id]);
    }
  }
  out({ type: 'done', message: { id: asstMsg.id, files: asstMsg.files.filter((f) => inFolder(f) && fs.existsSync(f)), usage: asstMsg.usage, ...(asstMsg.stopped ? { stopped: true } : {}) } });
  for (const [runId, stageId] of recount) await lifecycle.recountStage(runId, stageId, conv.id);
  // A stage back in review may let autopilot approve it and carry on (it does nothing while autopilot is off or paused).
  for (const runId of new Set(recount.map(([runId]) => runId))) await lifecycle.advance(runId);
  if (titlePromise) out({ type: 'title', title: await titlePromise });
  return { conversation: fresh, message: asstMsg };
}

// The "Suggested next step" line is a prompt for the chat UI, not part of the deliverable.
const stripSuggestion = (text) => String(text).replace(/\n+[ \t]*[*_]*suggested next steps?:?[*_]*:?[^\n]*\s*$/i, '').trimEnd();

// At start-up (server.js): a reply still marked partial was cut off when Lumen closed without finishing it. It keeps what
// was written and is marked interrupted, so the chat shows "This reply was interrupted" with Try again. Only files that
// mention `partial` are read in full; `updatedAt` is left alone. Returns how many chats were marked.
function markInterrupted() {
  let n = 0;
  for (const id of store.conversations.ids()) {
    if (running.has(id)) continue;
    try {
      if (!fs.readFileSync(path.join(store.DATA, 'conversations', `${id}.json`), 'utf8').includes('"partial"')) continue;
      const c = store.conversations.get(id);
      const cut = (c?.messages || []).filter((m) => m && m.partial);
      if (!cut.length) continue;
      for (const m of cut) { delete m.partial; m.interrupted = true; }
      store.conversations.save(c, { touch: false }); n += 1;
    } catch (e) { console.error(`Lumen couldn't check chat ${id} for an interrupted reply: ${e.message}`); }
  }
  return n;
}

module.exports = { runTurn, running, options, markInterrupted, stripSuggestion, webOn };
