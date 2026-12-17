// Lumen front-end: Find: one search box for agents, guided tasks, prompts, workflows, chats and pages (Ctrl+K).
// What matches is worked out in find-match.js; this module draws the dialog and opens what was picked.
import { icon } from './icons.js';
import { $, api, esc, timeAgo } from './utils.js';
import { S, assistantById, foundryReady, isFoundryAgent } from './state.js';
import { go } from './router.js';
import { modal } from './modal.js';
import { closeMenu } from './menu.js';
import { findGroups } from './find-match.js';
import { agentSearchText, openAssistantBuilder } from './agents.js';
import { pinnedAgentIds } from './sidebar.js';
import { lumenOnlyBadge, needsLocalTools } from './home.js';
import { openRecipeBuilder, openRecipeRunner } from './prompts.js';
import { usePrompt } from './prompt-lab.js';
import { startNewRun } from './runs.js';
import { openDrawer } from './folder.js';
import { openSettings } from './settings.js';
import { newChat, openShortcuts } from './main.js';

// The agents Find offers: those the Agents page's All tab shows (Microsoft Foundry agents only once Foundry is set up),
// plus any agent the person has pinned.
function findableAgents(pins) {
  return S.assistants.filter((a) => !isFoundryAgent(a) || foundryReady() || pins.includes(a.id));
}

function sources(chatHits) {
  const pins = pinnedAgentIds();
  return {
    agents: findableAgents(pins), recipes: S.recipes || [], prompts: S.prompts || [], pipelines: S.pipelines || [], convs: S.convs || [],
    pinnedAgents: pins, agentText: agentSearchText, lumenOnly: needsLocalTools,
    chatEmoji: (c) => assistantById(c.assistantId).emoji, chatWhen: (c) => (c.updatedAt ? timeAgo(c.updatedAt) : ''), chatHits,
  };
}

// What picking a row does. Each runs after the dialog has closed, so a dialog it opens takes over cleanly.
function pick(row, q) {
  switch (row.kind) {
    case 'new': return newChat();
    case 'ask': S.draft = { text: q, attachments: [], assistantId: null, access: null }; S.current = null; return go('');
    case 'agent': { const a = assistantById(row.id); S.draft.assistantId = a.id; S.draft.access = a.access || null; return go(''); }
    case 'task': return openRecipeRunner(row.id);
    case 'prompt': return usePrompt((S.prompts || []).find((p) => p.id === row.id));
    case 'workflow': return startNewRun(row.id);
    case 'chat': S.jumpTo = row.messageId ? { id: row.id, messageId: row.messageId } : null; return go(`c/${row.id}`);
    case 'go': return ({
      settings: () => openSettings(), notebook: openDrawer, samples: () => go('samples'), insights: () => go('insights'),
      'new-agent': () => openAssistantBuilder(), 'new-task': () => openRecipeBuilder(), shortcuts: openShortcuts,
    })[row.id]?.();
    default: return undefined;
  }
}

function openFind() {
  if ($('#modalRoot').children.length) return; // never over another dialog (nor over itself)
  closeMenu();
  const st = { q: '', expanded: new Set(), focus: 0, rows: [], hits: null, seq: 0, timer: null }; // hits: { q, results } from searching inside chats
  const m = modal({
    className: 'find-modal',
    head: `<div class="find-head">${icon('search')}<input class="find-input" type="text" role="combobox" aria-expanded="true" aria-controls="findList" aria-autocomplete="list" aria-label="Find agents, guided tasks, prompts, workflows and chats" placeholder="Find agents, tasks, prompts, workflows and chats" autocomplete="off" spellcheck="false"></div>`,
    body: '<div class="find-list" id="findList" role="listbox" aria-label="Results"></div>',
  });
  const wrap = m.el, input = $('.find-input', wrap), list = $('#findList', wrap), close = m.close;
  $('.modal', wrap).setAttribute('aria-label', 'Find');

  const rowHTML = (r, i) => `<div class="find-row" role="option" id="findRow${i}" data-i="${i}" data-kind="${esc(r.kind)}"${r.id ? ` data-id="${esc(r.id)}"` : ''} aria-selected="false">
      <span class="find-emoji" aria-hidden="true">${r.more ? icon('chevron') : esc(r.emoji)}</span>
      <span class="find-text"><span class="find-name"><span class="find-label">${esc(r.name)}</span>${r.badge ? ` ${lumenOnlyBadge()}` : ''}</span>${r.sub ? `<span class="find-sub">${esc(r.sub)}</span>` : ''}</span>
    </div>`;
  const paintFocus = () => {
    list.querySelectorAll('.find-row').forEach((el) => { const on = +el.dataset.i === st.focus; el.classList.toggle('focus', on); el.setAttribute('aria-selected', String(on)); });
    const cur = list.querySelector(`#findRow${st.focus}`);
    if (cur) { input.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const render = (keepFocus = false) => {
    const q = input.value.trim();
    st.q = q;
    const groups = findGroups(sources(st.hits && st.hits.q === q ? st.hits.results : []), q, { expanded: st.expanded });
    st.rows = [];
    let html = '';
    for (const g of groups) {
      const rows = [...g.rows];
      if (g.total > g.rows.length) rows.push({ kind: 'more', more: true, group: g.key, name: `Show all ${g.total}`, sub: '' });
      html += `<div class="find-group" role="group"${g.label ? ` aria-label="${esc(g.label)}"` : ''}>${g.label ? `<div class="find-group-label" aria-hidden="true">${esc(g.label)}</div>` : ''}${rows.map((r) => rowHTML(r, st.rows.push(r) - 1)).join('')}</div>`;
    }
    if (!st.rows.length) {
      const ask = { kind: 'ask', emoji: '✨', name: 'Ask Lumen instead', sub: 'Start a new chat with what you typed' };
      st.rows.push(ask);
      html = `<p class="find-empty">Nothing matches “${esc(q)}”.</p><div class="find-group" role="group">${rowHTML(ask, 0)}</div>`;
    }
    list.innerHTML = html;
    if (!keepFocus) st.focus = 0;
    st.focus = Math.min(st.focus, st.rows.length - 1);
    paintFocus();
  };
  const choose = (i) => {
    const row = st.rows[i]; if (!row) return;
    clearTimeout(st.timer); st.seq += 1;
    if (row.kind === 'more') { st.expanded.add(row.group); st.focus = i; render(true); input.focus(); return; }
    const q = st.q;
    close();
    pick(row, q);
  };

  // Chats are also searched by what was said in them: 250 ms after the last key, with two or more characters. An older
  // answer that arrives late is ignored, and so is one that arrives after the dialog closed.
  const searchInside = () => {
    clearTimeout(st.timer); st.seq += 1;
    const q = input.value.trim(), mine = st.seq;
    if (q.length < 2) { st.hits = null; return; }
    st.timer = setTimeout(async () => {
      try {
        const r = await api(`/api/conversations/search?q=${encodeURIComponent(q)}`);
        if (mine !== st.seq || !wrap.isConnected) return;
        st.hits = { q, results: Array.isArray(r.results) ? r.results : [] };
        render(true);
      } catch { /* the title matches stay */ }
    }, 250);
  };
  input.addEventListener('input', () => { st.expanded.clear(); render(); searchInside(); });
  list.addEventListener('mousedown', (e) => { if (e.target.closest('.find-row')) e.preventDefault(); }); // keep the focus in the box
  list.addEventListener('click', (e) => { const r = e.target.closest('.find-row'); if (r) choose(+r.dataset.i); });
  list.addEventListener('mousemove', (e) => { const r = e.target.closest('.find-row'); if (r && +r.dataset.i !== st.focus) { st.focus = +r.dataset.i; paintFocus(); } });
  // Keys are handled here and not passed on: the page's own Escape would otherwise stop a reply that is being written.
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation(); if (!st.rows.length) return;
      st.focus = (st.focus + (e.key === 'ArrowDown' ? 1 : -1) + st.rows.length) % st.rows.length; paintFocus();
    } else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); choose(st.focus); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); } // already open
  });
  render();
  input.focus();
}

export { openFind };
