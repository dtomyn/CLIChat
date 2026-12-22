// Lumen front-end: Entry point: boot, theme, settings save, user badge, global key and drop bindings.
import { hydrateIcons } from './icons.js';
import { $, $$, api, esc, toast } from './utils.js';
import { assistantById, enginesKnown, folderOf, isLive, provider, S, setAssistants } from './state.js';
import { go, markRedrawn, route } from './router.js';
import { convMenu, loadTrash, onSearchInput, openDeletedChats, openHit, pollSchedules, renderConvList } from './sidebar.js';
import { closeMenu, menuEl } from './menu.js';
import { modal } from './modal.js';
import { currentWorkspace, pinsFor, setPins, uploadFiles } from './composer.js';
import { rerenderCurrent } from './chat-actions.js';
import { stopConv } from './streaming.js';
import { changeFolder, closeDrawer, openDrawer } from './folder.js';
import { openSettings } from './settings.js';
import { showReloadNote } from './backup.js';
import { openOnboarding } from './onboarding.js';
import { pollRuns, updateRunsBadge } from './runs.js';
import { pollMapBadge } from './map.js';
import { openFind } from './find.js';
import { noteConvs } from './notify.js';

async function boot() {
  hydrateIcons();
  // First paint needs only the settings, the agents and the chats. The engine check (which starts each AI program to
  // ask its version) and the other lists load behind it, so a slow one never leaves the page blank.
  const [status, assistants, convs] = await Promise.all([api('/api/status?fast=1'), api('/api/assistants'), api('/api/conversations')]);
  S.settings = status.settings; S.providers = Array.isArray(status.providers) ? status.providers : null; setAssistants(assistants); S.convs = convs; S.osUser = status.user; S.limits = status.limits || {};
  S.retired = status.retiredAgents || {}; S.retiredNotice = Array.isArray(status.retiredNotice) ? status.retiredNotice : [];
  applyTheme(S.settings.theme);
  if (innerWidth <= 860) $('#app').classList.add('collapsed'); // the chats panel overlays the page on small screens
  renderUser();
  renderConvList();
  noteConvs(S.convs); // the unread count in the tab's title (intent 83)
  loadTrash();
  bindChrome();
  route();
  window.addEventListener('hashchange', route);
  setInterval(pollSchedules, 60000);
  // Runs move on while you do other work (autopilot), so the Lifecycle badge is refreshed every half minute.
  setInterval(pollRuns, 30000);
  // The Program map badge: how many links in the notebook folder may be out of date, every minute (plan 29).
  pollMapBadge();
  setInterval(pollMapBadge, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollRuns(); pollMapBadge(); } }); // catch up when the tab comes back
  if (!S.settings.onboarded) openOnboarding();
  builtinsNote(status.builtinsUpdated);
  showReloadNote(); // after a restore or Restore defaults (intent 79)
  loadLists();
  loadEngines();
}

// After a start that updated built-ins the user never changed (intent 81): a quiet note, once per start (not again on reload).
function builtinsNote(note) {
  if (!note?.count) return;
  try { if (localStorage.getItem('lumen-builtins-note') === String(note.at)) return; localStorage.setItem('lumen-builtins-note', String(note.at)); } catch { /* no storage: show it */ }
  toast(note.count === 1 ? '1 built-in agent or prompt was updated.' : `${note.count} built-in agents and prompts were updated.`, 'refresh', { ms: 6000 });
}

// The lists the first paint does not need. Each fills in when its own request answers; one that fails is named in a
// small notice with a Try again button, and the rest still show.
const LISTS = {
  recipes: { label: 'guided tasks', url: '/api/recipes', set: (v) => { S.recipes = v; } },
  prompts: { label: 'prompts', url: '/api/prompts', set: (v) => { S.prompts = v; } },
  skills: { label: 'skills', url: '/api/skills', set: (v) => { S.skills = v.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' })); } },
  pipelines: { label: 'workflows', url: '/api/pipelines', set: (v) => { S.pipelines = v; } },
  runs: { label: 'runs', url: '/api/runs?summary=1', set: (v) => { S.runs = v; updateRunsBadge(); } },
  schedules: { label: 'schedules', url: '/api/schedules', set: (v) => { S.schedules = v; } },
};
const failedLists = new Set();

async function loadLists(names = Object.keys(LISTS)) {
  await Promise.all(names.map(async (n) => {
    // A list saved and reloaded while this request was out (S[n] replaced) is newer than this answer: keep it.
    const asked = S[n];
    try { const v = await api(LISTS[n].url); if (S[n] === asked) LISTS[n].set(v); failedLists.delete(n); }
    catch { failedLists.add(n); }
  }));
  showListNotice();
  refreshView(); // fill in what was waiting
}

// Draws the open page again once something it shows has arrived, unless that would disturb a reply or a message being typed.
let refreshTimer = null, pointerDown = false;
function refreshView() {
  // Never rebuild the page under someone who is typing, pressing, or has a menu open; try again shortly (a held-back
  // redraw lands once focus leaves, the button is released or the menu closes). The draft text is kept by the redraw.
  const a = document.activeElement;
  const busy = pointerDown || document.querySelector('.menu') || (a && a.matches?.('input, textarea, select, [contenteditable]') && (a.id !== 'input' || a.value)); // an empty message box is refocused by the redraw
  const chatBusy = S.view === 'chat' && isLive(S.current);
  if (busy || chatBusy) { clearTimeout(refreshTimer); refreshTimer = setTimeout(refreshView, 400); return; }
  clearTimeout(refreshTimer); refreshTimer = null;
  const inBox = a?.id === 'input';
  if (['home', 'runs', 'prompts', 'recipes', 'assistants', 'samples', 'insights', 'map', 'onboarding'].includes(S.view)) route({ redraw: true });
  else if (S.view === 'chat') { markRedrawn(); rerenderCurrent(); }
  // The empty message box had the focus: give it to the new box at once, so a key pressed right now is not lost.
  if (inBox && !$('#modalRoot').children.length) $('#input')?.focus();
}
const retryRefresh = () => { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = setTimeout(refreshView, 150); } };
document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
document.addEventListener('pointerup', () => { pointerDown = false; retryRefresh(); }, true);
document.addEventListener('pointercancel', () => { pointerDown = false; retryRefresh(); }, true);
document.addEventListener('focusout', retryRefresh);

function showListNotice() {
  let el = $('#listNotice');
  if (!failedLists.size) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'listNotice'; el.className = 'list-notice'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.innerHTML = `<span>Couldn't load your ${esc([...failedLists].map((n) => LISTS[n].label).join(', '))}.</span><button class="btn soft sm" id="listRetry">Try again</button>`;
  $('#listRetry', el).addEventListener('click', () => loadLists([...failedLists]));
}

// The full engine check; the page already shows "Checking…" for the engine until it answers.
async function loadEngines() {
  try { S.providers = (await api('/api/status')).providers; }
  catch { if (!S.providers) S.providers = []; } // could not ask: show "no engine" rather than "Checking…" forever
  renderUser();
  document.dispatchEvent(new CustomEvent('lumen:engines'));
  refreshView();
}

function applyTheme(t) {
  if (!t || t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  try { localStorage.setItem('lumen-theme', t || 'system'); } catch {}
}

async function saveSettings(patch) {
  S.settings = await api('/api/settings', { method: 'PUT', body: patch });
  renderUser();
}

function renderUser() {
  const name = S.settings.userName || 'Welcome';
  $('#userName').textContent = name;
  $('#userAvatar').textContent = (S.settings.userName || '✦').trim().charAt(0).toUpperCase();
  if (!enginesKnown()) { $('#engineStatus').innerHTML = `<i class="dot"></i><span>Checking…</span>`; return; }
  const p = provider();
  const ok = p && p.available;
  $('#engineStatus').innerHTML = `<i class="dot ${ok ? 'ok' : 'bad'}"></i><span>${p ? esc(p.name) : 'No engine'} · ${ok ? 'Ready' : 'Not set up'}</span>`;
}

// ---------------------------------------------------------------- chrome bindings
function newChat() { S.draft = { text: '', attachments: [], assistantId: null, access: null }; S.current = null; go(''); }

function openShortcuts() {
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const rows = [
    ['Find agents, tasks, prompts and chats (Enter on an empty box starts a new chat)', [MOD, 'K']],
    ['Send your message', ['Enter']],
    ['New line in your message', ['Shift', 'Enter']],
    ['Fill in the suggested next step (empty message box)', ['↑']],
    ['Jump to the message box', ['/']],
    ['Reference a file in your notebook (in the message box)', ['/']],
    ['Stop the reply', ['Esc']],
    ['Copy the last reply', [MOD, 'Shift', 'C']],
    ['Show this list', [MOD, '/']],
  ];
  modal({
    title: 'Keyboard shortcuts', sub: 'Handy keys for working faster. Clicking works just as well.',
    body: `<div class="kbd-list">${rows.map(([label, keys]) => `<span>${esc(label)}</span><span class="kbd-keys">${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>`).join('')}</div>`,
    actions: [{ label: 'Done', primary: true }],
    leftAction: { label: 'Show the welcome again', icon: 'spark', run: () => { /* after this dialog has closed */ setTimeout(() => openOnboarding({ again: true }), 0); } },
  });
}

function bindChrome() {
  $('#newChatBtn').addEventListener('click', newChat);
  $('#findBtn').addEventListener('click', openFind);
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('#findBtn kbd').textContent = '⌘ K';
  $$('[data-nav]').forEach((n) => n.addEventListener('click', () => go(n.dataset.nav === 'home' ? '' : n.dataset.nav)));
  $('#filesNavBtn').addEventListener('click', openDrawer);
  $('#settingsBtn').addEventListener('click', () => openSettings());
  $('#collapseBtn').addEventListener('click', () => $('#app').classList.toggle('collapsed'));
  $('#agentList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-agent]'); if (!b) return;
    const a = assistantById(b.dataset.agent);
    S.draft = { text: '', attachments: [], assistantId: a.id, access: a.access || null }; S.current = null; go('');
  });
  $('#searchInput').addEventListener('input', (e) => onSearchInput(e.target.value));
  $('#convList').addEventListener('click', (e) => {
    const menu = e.target.closest('[data-conv-menu]');
    if (menu) { e.stopPropagation(); return convMenu(menu.dataset.convMenu, menu); }
    if (e.target.closest('[data-open-trash]')) return openDeletedChats();
    const hit = e.target.closest('[data-hit]'); if (hit) return openHit(hit.dataset.hit, hit.dataset.hitMid);
    const c = e.target.closest('[data-cid]'); if (c) go(`c/${c.dataset.cid}`);
  });
  $('#convList').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-hit]')) { e.preventDefault(); openHit(e.target.dataset.hit, e.target.dataset.hitMid); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-cid]')) { e.preventDefault(); go(`c/${e.target.dataset.cid}`); }
  });
  $('[data-close-drawer]').addEventListener('click', closeDrawer);
  $('#drawerOpenFolder').addEventListener('click', () => api('/api/folder/open', { method: 'POST', body: { workspace: currentWorkspace() } }).catch((err) => toast(err.message, 'alert')));
  $('#drawerChangeFolder').addEventListener('click', changeFolder);
  $('#drawerFiles').addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin-file]'); if (pin) return setPins(S.current, [...new Set([...pinsFor(S.current), pin.dataset.pinFile])]);
    const jump = e.target.closest('[data-jump-message]'); if (jump) { closeDrawer(); const el = $$('[data-mid]').find((x) => x.dataset.mid === jump.dataset.jumpMessage); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const f = e.target.closest('[data-open-file]'); if (f) api('/api/folder/open', { method: 'POST', body: { path: f.dataset.openFile, workspace: folderOf(f.dataset.openFile) } }).catch((err) => toast(err.message, 'alert'));
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const typing = e.target.closest?.('input,textarea,select,[contenteditable="true"]');
    const modalOpen = $('#modalRoot').children.length > 0;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!modalOpen) openFind(); }
    else if (e.key === 'Escape' && !e.defaultPrevented) {
      const open = menuEl || modalOpen || $('#filesDrawer').classList.contains('open');
      closeMenu(); closeDrawer();
      // Esc stops the reply from the page or the message box, not from another box (e.g. the chats search).
      if (!open && S.view === 'chat' && isLive(S.current) && (!typing || e.target.id === 'input')) { e.preventDefault(); stopConv(S.current); }
    }
    else if (mod && e.shiftKey && e.code === 'KeyC') {
      e.preventDefault();
      const m = S.view === 'chat' && [...(S.current?.messages || [])].reverse().find((x) => x.role === 'assistant' && x.content);
      if (!m) return toast('No reply to copy yet', 'alert');
      navigator.clipboard.writeText(m.content).then(() => toast('Last reply copied'), () => toast("Couldn't copy the reply", 'alert'));
    }
    else if (mod && e.key === '/') { e.preventDefault(); if (!modalOpen) openShortcuts(); }
    else if (e.key === '/' && !mod && !e.altKey && !typing && !modalOpen) { const i = $('#input'); if (i) { e.preventDefault(); i.focus(); } }
  });

  // drag & drop anywhere
  let depth = 0;
  const overlay = $('#dropOverlay');
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e) || !$('#input')) return; depth++; overlay.classList.add('show'); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove('show'); });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; overlay.classList.remove('show'); if ($('#input')) uploadFiles([...e.dataTransfer.files]); });
}

boot().catch((e) => { document.body.innerHTML = `<div style="padding:40px;font-family:system-ui"><h2>Lumen couldn't start</h2><p>${esc(e.message)}</p></div>`; });

export { applyTheme, newChat, openShortcuts, renderUser, saveSettings };
