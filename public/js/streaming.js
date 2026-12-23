// Lumen front-end: Sending messages and folding the streamed reply.
import { icon } from './icons.js';
import { $, api, baseName, toast } from './utils.js';
import { highlight } from './markdown.js';
import { S, assistantById } from './state.js';
import { renderConvList } from './sidebar.js';
import { bindComposer, composerHTML } from './composer.js';
import { assistantInner, renderChat } from './chat.js';
import { replyFinished } from './notify.js';
import { afterScriptReply } from './ado-approvals.js';

// --- streaming
// `skills`: for a new chat only, skills it starts with besides its agent's (Draft an update on the Program map).
// `workspace`: for a new chat only, its project folder when not the default notebook (the folder the Program map shows).
async function sendMessage({ text, attachments = [], assistantId, access, truncateFrom, recipeId, foundryApproval, skills, workspace }) {
  let conv = S.view === 'chat' ? S.current : null;
  const aId = conv ? conv.assistantId : (assistantId || S.draft.assistantId || 'lumen');
  const a = assistantById(aId);
  const acc = conv ? (conv.access || S.settings.access) : (access || S.draft.access || a.access || S.settings.access);
  const userMsg = { id: `u${Date.now()}`, role: 'user', content: text, attachments: attachments.map((f) => ({ name: f.name, path: f.path })), createdAt: Date.now(), ...(recipeId ? { recipeId } : {}) };
  const msg = { id: `a${Date.now()}`, role: 'assistant', content: '', tools: [], files: [], createdAt: Date.now() };
  const ac = new AbortController();

  if (!conv) {
    conv = { id: null, title: text.slice(0, 48), assistantId: aId, access: acc, ...(typeof S.draft.web === 'boolean' ? { web: S.draft.web } : {}), workspace: workspace || S.settings.workspace, pinned_files: [...(S.draft.pinned || [])], messages: [] };
    S.current = conv;
  }
  // The message goes where the page showed it, and the address says so: a chat clicked in the sidebar that is still
  // loading then stays away when it arrives (openConversation draws only the chat the address names).
  const here = conv.id ? `c/${conv.id}` : '';
  if (location.hash.replace(/^#\/?/, '') !== here) history.replaceState(null, '', `#/${here}`);
  conv.messages.push(userMsg, msg);
  const key = conv.id || `pending-${Date.now()}`;
  const live = { ac, msg, userMsg, conv, a, key };
  const onEvent = (ev) => {
    if (ev.type === 'conversation') {
      adoptIds(ev, [[userMsg, ev.userMessageId], [msg, ev.assistantMessageId]]);
      if (!conv.id) {
        conv.id = ev.conversation.id;
        S.live.delete(live.key); live.key = conv.id; S.live.set(conv.id, live);
        if (S.current === conv) history.replaceState(null, '', `#/c/${conv.id}`); // not if the person moved to another page
        S.convs.unshift({ id: conv.id, title: conv.title, assistantId: aId, updatedAt: Date.now(), preview: text });
      }
      renderConvList();
    } else foldEvent(ev, live);
  };
  S.live.set(key, live);
  S.draft = { text: '', attachments: [], assistantId: null, access: null };
  S.editing = null;
  renderChat();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({ conversationId: conv.id, message: text, attachments: attachments.map((f) => f.path), pinned_files: conv.pinned_files || [], assistantId: aId, access: acc, ...(!conv.id && typeof conv.web === 'boolean' ? { web: conv.web } : {}), ...(!conv.id && skills?.length ? { skills } : {}), workspace: conv.workspace, providerId: S.settings.providerId, model: S.settings.model, truncateFrom, recipeId, foundryApproval }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Request failed (${res.status})`);
    await readEvents(res, onEvent);
  } catch (err) {
    if (!ac.signal.aborted) msg.error = err.message || 'Connection lost';
    else msg.stopped = true;
  }
  finishReply(live);
}

// Reads a reply's NDJSON stream line by line.
async function readEvents(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (line.trim()) onEvent(JSON.parse(line));
    }
  }
}

// Adopt the server's message ids so edit / retry / branch can point at them later.
function adoptIds(ev, pairs) {
  for (const [m, id] of pairs) {
    if (!m || !id || m.id === id) continue;
    const el = $(`[data-mid="${m.id}"]`); if (el) el.dataset.mid = id;
    m.id = id;
  }
}

// Repaints the reply being streamed, at most once a frame, keeping the view at the bottom when it was there.
function schedulePaint(live) {
  if (live.frame) return;
  live.frame = requestAnimationFrame(() => {
    live.frame = 0;
    const { conv, msg } = live;
    if (S.current !== conv) return;
    const el = $(`[data-mid="${msg.id}"] .msg-body`);
    if (!el) return;
    const msgs = $('#messages');
    const atBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 120;
    el.innerHTML = assistantInner(msg, live.a, S.live.has(live.key), conv);
    if (atBottom) msgs.scrollTop = msgs.scrollHeight;
  });
}

// Folds one event of a reply into the message on the page: the same for a reply this page started (sendMessage) and
// one it joined after a refresh or from another tab (joinReply). `snapshot` is the reply so far, sent first on joining.
function foldEvent(ev, live) {
  const { msg, conv } = live;
  if (ev.type === 'snapshot') {
    if (!ev.message) return;
    adoptIds(ev, [[msg, ev.message.id]]);
    Object.assign(msg, { content: ev.message.content || '', tools: ev.message.tools || [], files: ev.message.files || [], approvals: ev.message.approvals || [] });
    if (ev.message.error) msg.error = ev.message.error;
    if (ev.message.contextNote) msg.contextNote = ev.message.contextNote;
    if (ev.message.fallback) msg.fallback = ev.message.fallback;
    live.snapshot = true;
    schedulePaint(live);
  }
  else if (ev.type === 'text') { msg.content += ev.text; schedulePaint(live); }
  else if (ev.type === 'tool') { msg.tools.push({ id: ev.id, icon: ev.icon, label: ev.label }); if (ev.writes && ev.file && !msg.files.includes(ev.file)) msg.files.push(ev.file); schedulePaint(live); }
  else if (ev.type === 'tool_done') { const t = msg.tools.find((x) => x.id === ev.id); if (t) t.ok = ev.ok; schedulePaint(live); }
  else if (ev.type === 'file') { if (!msg.files.includes(ev.path)) msg.files.push(ev.path); schedulePaint(live); }
  else if (ev.type === 'approval') { msg.approvals = [...new Set([...(msg.approvals || []), ev.id])]; schedulePaint(live); }
  else if (ev.type === 'error') { msg.error = ev.message; schedulePaint(live); }
  else if (ev.type === 'notice') { msg.contextNote = ev.kind; schedulePaint(live); } // intent 82: written from a summary, or the last 12 messages
  else if (ev.type === 'fallback') { msg.fallback = { from: ev.from, to: ev.to }; schedulePaint(live); } // a Contoso agent's regular twin answered (plan 32)
  else if (ev.type === 'done') {
    live.done = true;
    if (!ev.message) return; // joined a chat that was not replying
    msg.files = ev.message.files || [];
    if (ev.message.usage) msg.usage = ev.message.usage;
    if (ev.message.stopped) msg.stopped = true;
    if (ev.message.changes) msg.changes = ev.message.changes; // what the reply changed in the files (intent 85)
  }
  else if (ev.type === 'title') {
    conv.title = ev.title;
    const item = S.convs.find((x) => x.id === conv.id); if (item) item.title = ev.title;
    renderConvList();
    if (S.current === conv) { const t = $('#chatTitle'); if (t) t.textContent = ev.title; }
  }
}

// The reply has ended: draw it as finished, free the message box, and say so (unread dot, notification).
function finishReply(live) {
  const { conv, msg } = live;
  clearTimeout(live.stopTimer);
  S.live.delete(live.key);
  if (live.frame) cancelAnimationFrame(live.frame);
  if (S.current === conv) {
    $('#messages')?.classList.remove('is-live');
    const el = $(`[data-mid="${msg.id}"] .msg-body`);
    if (el) { el.innerHTML = assistantInner(msg, live.a, false, conv); highlight(el); }
    const foot = $('.chat-foot');
    if (foot) { foot.innerHTML = composerHTML({ conv }); bindComposer($('#view'), { conv }); $('#input')?.focus(); }
    if (msg.files?.length) toast(`Saved ${msg.files.length === 1 ? baseName(msg.files[0]) : `${msg.files.length} files`} to your folder`, 'file');
  }
  const item = S.convs.find((x) => x.id === conv.id); if (item) item.updatedAt = Date.now();
  renderConvList();
  // Only a reply the server says has ended counts (its errors included); a refused send or a lost connection doesn't.
  if (!msg.stopped && live.done) replyFinished(conv, msg);
  // A program the reply asked to run that the person allowed for this chat runs now, and the chat carries on (plan 32).
  if (!msg.stopped && live.done) afterScriptReply(conv, msg);
}

// Follows a reply that is running on the server but was not started by this page (after a refresh, or in another tab):
// the reply so far appears at once and carries on live, exactly like one this page started. Ends by showing the chat as
// saved (a chat that was not replying any more just shows the saved chat).
async function joinReply(conv, attempt = 0) {
  const id = conv.id;
  let msg = conv.messages[conv.messages.length - 1];
  // The reply so far, as saved along the way, is shown until the snapshot replaces it.
  if (!(msg && msg.role === 'assistant' && msg.partial)) { msg = { id: `bg${Date.now()}`, role: 'assistant', content: '', tools: [], files: [], approvals: [] }; conv.messages.push(msg); }
  delete msg.partial;
  msg.tools = msg.tools || []; msg.files = msg.files || [];
  const ac = new AbortController();
  const live = { ac, msg, conv, a: assistantById(conv.assistantId), key: id, joined: true };
  S.live.set(id, live);
  if (S.current === conv) renderChat();
  renderConvList();
  try {
    const res = await fetch(`/api/chat/${encodeURIComponent(id)}/stream`, { signal: ac.signal });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    await readEvents(res, (ev) => { if (ev.type === 'conversation') adoptIds(ev, [[msg, ev.assistantMessageId]]); else foldEvent(ev, live); });
  } catch (err) {
    if (ac.signal.aborted) msg.stopped = true;
    else if (!live.done) msg.error = err.message || 'Connection lost';
  }
  finishReply(live);
  // Show the chat as saved: the finished reply with everything the server keeps (or the saved chat, when it had already ended).
  const fresh = await api(`/api/conversations/${encodeURIComponent(id)}`).catch(() => null);
  if (fresh && S.current === conv && !S.live.has(id)) {
    S.current = fresh;
    if (S.view === 'chat') renderChat();
    // Still replying (the connection dropped, or another tab started a new reply): join again, waiting longer each time a
    // join brings nothing (up to 30 seconds), so a stream that keeps failing never loops.
    if (fresh.running) {
      const worked = live.snapshot || live.done;
      setTimeout(() => { if (S.current === fresh && !S.live.has(id)) joinReply(fresh, worked ? 0 : attempt + 1); }, worked ? 300 : Math.min(1000 * 2 ** attempt, 30000));
    }
  }
}

// Stop works from any page showing the reply. A joined reply's stream then ends with the reply saved as stopped; if
// the server doesn't answer within a few seconds, the page stops following it anyway.
function stopConv(conv) {
  const l = [...S.live.values()].find((x) => x.conv === conv); if (!l) return;
  if (conv.id) api(`/api/chat/${conv.id}/stop`, { method: 'POST' }).catch(() => {});
  if (l.joined) { clearTimeout(l.stopTimer); l.stopTimer = setTimeout(() => l.ac.abort(), 5000); }
  else l.ac.abort();
}

export { joinReply, sendMessage, stopConv };
