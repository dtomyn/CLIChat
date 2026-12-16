// Lumen front-end: Sidebar: pinned agents and the chats list.
import { icon } from './icons.js';
import { $, api, esc, timeAgo, toast } from './utils.js';
import { S, assistantById, isFoundryAgent } from './state.js';
import { saveSettings } from './main.js';
import { go } from './router.js';
import { openMenu } from './menu.js';
import { modal } from './modal.js';
import { renderRecipesPage } from './prompts.js';

// Pinned agents, like the agent list in Microsoft 365 Copilot. Until someone pins their own, show the agents they
// used most recently (topped up with the first built-ins).
function pinnedAgentIds() {
  if (Array.isArray(S.settings.pinnedAgents)) return S.settings.pinnedAgents.filter((id) => S.assistants.some((a) => a.id === id));
  const recent = [...new Set(S.convs.map((c) => c.assistantId))].filter((id) => id !== 'lumen' && S.assistants.some((a) => a.id === id));
  // The top-up follows the shipped order and leaves out Lumen and Microsoft Foundry agents (they need a project set up first).
  const fill = S.assistantOrder.filter((id) => id !== 'lumen' && !recent.includes(id) && S.assistants.some((a) => a.id === id && !isFoundryAgent(a)));
  return [...recent, ...fill].slice(0, 4);
}
async function togglePinAgent(id) {
  const ids = pinnedAgentIds();
  try { await saveSettings({ pinnedAgents: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] }); } catch (e) { toast(e.message, 'alert'); return; }
  renderConvList();
  toast(ids.includes(id) ? 'Removed from the sidebar' : 'Pinned to the sidebar', 'pin');
}
function renderAgentList() {
  const el = $('#agentList'); if (!el) return;
  const ids = pinnedAgentIds();
  const sel = S.view === 'home' ? (S.draft.assistantId || 'lumen') : S.view === 'chat' ? S.current?.assistantId : null;
  el.innerHTML = ids.length ? ids.map((id) => { const a = assistantById(id); return `<button class="agent-item ${sel === id ? 'active' : ''}" data-agent="${esc(id)}" data-color="${esc(a.color)}" title="${esc(a.tagline || a.name)}"><span class="a-badge sm">${esc(a.emoji)}</span><span class="conv-title">${esc(a.name)}</span></button>`; }).join('')
    : '<div class="conv-empty" style="padding:6px 10px;text-align:left">Pin agents here from the Agents page.</div>';
}

// Search inside chats (intent 84): the title filter runs on every key; 250 ms after the last key the server is asked
// for chats with the words in a message. `msgHits` holds the newest answer; an older answer that arrives late is ignored.
let msgHits = null, msgTimer = null, msgSeq = 0;
const MSG_DELAY = 250;
function onSearchInput(value) {
  S.search = value;
  const q = value.trim();
  clearTimeout(msgTimer); msgSeq += 1;
  if (q.length < 2) { msgHits = null; renderConvList(); return; }
  if (msgHits && msgHits.q !== q) msgHits = null;
  renderConvList();
  const mine = msgSeq;
  msgTimer = setTimeout(async () => {
    try {
      const r = await api(`/api/conversations/search?q=${encodeURIComponent(q)}`);
      if (mine !== msgSeq) return;
      msgHits = { q, results: Array.isArray(r.results) ? r.results : [], truncated: !!r.truncated };
    } catch { if (mine !== msgSeq) return; msgHits = { q, results: [], truncated: false, failed: true }; }
    renderConvList();
  }, MSG_DELAY);
}

// Opens a chat and scrolls to the message a search found (chat.js does the scrolling once the chat is drawn).
function openHit(id, messageId) { S.jumpTo = messageId ? { id, messageId } : null; go(`c/${id}`); }

function renderConvList() {
  renderAgentList();
  const q = S.search.toLowerCase();
  const list = S.convs.filter((c) => !q || c.title.toLowerCase().includes(q) || (c.preview || '').toLowerCase().includes(q));
  const el = $('#convList');
  const settled = msgHits && msgHits.q === S.search.trim() ? msgHits : null;
  // Chats the filter already lists are not repeated, unless the match is in an older message than the last.
  const shown = new Set(list.map((c) => c.id));
  const hits = settled ? settled.results.filter((r) => !(shown.has(r.id) && r.last)) : [];
  const hitHTML = hits.length ? `<div class="conv-group">In messages</div>${hits.map((r) => `
      <div class="conv msg-hit ${S.current?.id === r.id ? 'active' : ''}" data-hit="${esc(r.id)}" data-hit-mid="${esc(r.messageId || '')}" title="${esc(r.title)}" role="button" tabindex="0">
        <span class="conv-text">
          <span class="conv-title">${esc(r.title)}</span>
          <span class="hit-excerpt">${r.excerpt || ''}</span>
          <span class="hit-meta">${r.updatedAt ? esc(timeAgo(r.updatedAt)) : ''}${r.more ? `${r.updatedAt ? ' · ' : ''}+${r.more} more in this chat` : ''}</span>
        </span>
      </div>`).join('')}${settled.truncated ? '<div class="conv-empty">Showing the 30 newest chats. Add a word to narrow it down.</div>' : ''}` : '';
  if (!list.length) {
    const none = settled && !hits.length && !settled.failed;
    el.innerHTML = hitHTML || `<div class="conv-empty">${none ? `No chats mention “${esc(S.search.trim())}”.` : q ? 'No chats match your search.' : 'Your conversations will show up here.'}</div>`;
    return;
  }
  const day = 86400000; const today = new Date(); today.setHours(0, 0, 0, 0);
  const groups = [['Pinned', []], ['Today', []], ['Yesterday', []], ['Previous 7 days', []], ['Older', []]];
  for (const c of list) {
    const g = c.pinned ? 0 : c.updatedAt >= +today ? 1 : c.updatedAt >= +today - day ? 2 : c.updatedAt >= +today - 7 * day ? 3 : 4;
    groups[g][1].push(c);
  }
  el.innerHTML = groups.filter(([, items]) => items.length).map(([name, items]) => `
    <div class="conv-group">${name}</div>
    ${items.map((c) => `
      <div class="conv ${S.current?.id === c.id ? 'active' : ''}" data-cid="${esc(c.id)}" title="${esc(c.title)}" role="button" tabindex="0">
        <span class="conv-emoji">${esc(assistantById(c.assistantId).emoji)}</span>
        <span class="conv-title">${esc(c.title)}</span>
        ${c.scheduled ? '<span title="Scheduled chat" aria-label="Scheduled chat">🕘</span>' : ''}
        ${c.unread ? '<i class="unread-dot" title="Unread" aria-label="Unread"></i>' : ''}
        ${S.live.has(c.id) ? '<i class="live-dot"></i>' : ''}
        <span class="conv-actions"><button data-conv-menu="${esc(c.id)}" title="More">${icon('dots')}</button></span>
      </div>`).join('')}`).join('') + hitHTML;
}

async function refreshConvs() { S.convs = await api('/api/conversations'); renderConvList(); }

async function pollSchedules() {
  if (!S.schedules.length) return;
  try {
    const schedules = await api('/api/schedules');
    for (const s of schedules) {
      const previous = S.schedules.find((p) => p.id === s.id);
      if (previous && ['ok', 'late'].includes(s.lastStatus) && (previous.lastRunAt !== s.lastRunAt || previous.lastStatus === 'running')) {
        const recipe = S.recipes.find((r) => r.id === s.recipeId);
        toast(`Your ${recipe?.name || 'scheduled prompt'} is ready`, 'spark');
      }
    }
    S.schedules = schedules;
    await refreshConvs();
    if (S.view === 'recipes' && S.recipeTab === 'Scheduled') renderRecipesPage();
  } catch (e) { toast(`Couldn't refresh scheduled prompts: ${e.message}`, 'alert'); }
}

function convMenu(cid, anchor) {
  const c = S.convs.find((x) => x.id === cid);
  if (!c) return;
  openMenu(anchor, [
    { icon: 'edit', label: 'Rename', run: () => renameConv(cid) },
    { icon: 'pin', label: c.pinned ? 'Unpin' : 'Pin to top', run: async () => { try { await api(`/api/conversations/${cid}`, { method: 'PATCH', body: { pinned: !c.pinned } }); await refreshConvs(); } catch (e) { toast(e.message, 'alert'); } } },
    { sep: true },
    { icon: 'trash', label: 'Delete', danger: true, run: () => deleteConv(cid) },
  ]);
}

function renameConv(cid) {
  const c = S.convs.find((x) => x.id === cid);
  modal({
    title: 'Rename chat',
    body: `<input class="input" id="renameInput" value="${esc(c.title)}" maxlength="80" aria-label="Chat name">`,
    actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, run: async () => {
      const title = $('#renameInput').value.trim(); if (!title) return false;
      await api(`/api/conversations/${cid}`, { method: 'PATCH', body: { title } });
      if (S.current?.id === cid) { S.current.title = title; const t = $('.chat-title'); if (t) t.textContent = title; }
      refreshConvs();
    } }],
    onOpen: () => { const i = $('#renameInput'); i.focus(); i.select(); },
  });
}

function deleteConv(cid) {
  modal({
    title: 'Delete this chat?', sub: "This can't be undone. Files it created in your project folder are kept.",
    actions: [{ label: 'Cancel' }, { label: 'Delete', danger: true, run: async () => {
      S.live.get(cid)?.ac.abort();
      await api(`/api/conversations/${cid}`, { method: 'DELETE' });
      await refreshConvs();
      if (S.current?.id === cid) go('');
      toast('Chat deleted', 'trash');
    } }],
  });
}

export { convMenu, deleteConv, onSearchInput, openHit, pinnedAgentIds, pollSchedules, refreshConvs, renameConv, renderConvList, togglePinAgent };
