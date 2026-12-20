// Lumen front-end: Program map page (plan 28). How the requirements, design, stories, tests, plan tasks, RAID items,
// controls, decisions and work items in the notebook folder refer to each other. Everything shown is worked out by the
// server from the files (lib/server/routes/map.js); every link shows the file and cell or heading where it is written.
import { $, $$, api, baseName, esc, toast } from './utils.js';
import { S } from './state.js';
import { setNav } from './router.js';
import { icon } from './icons.js';
import { sendMessage } from './streaming.js';
import { diffTableHTML } from './runs.js';
import { draftAgent, staleUpdatePrompt } from './stale-prompt.js';

// The count chips, each filtering the columns to its kinds. Kinds not listed get a chip of their own when present.
const GROUPS = [
  { id: 'requirements', label: 'Requirements', kinds: ['Requirement'] },
  { id: 'design', label: 'Design', kinds: ['Functional design', 'Technical design'] },
  { id: 'stories', label: 'Stories', kinds: ['Story'] },
  { id: 'tests', label: 'Tests', kinds: ['Test case'] },
  { id: 'plan', label: 'Plan tasks', kinds: ['Plan task'] },
  { id: 'raid', label: 'RAID', kinds: ['Risk / issue / action / decision'] },
  { id: 'controls', label: 'Controls', kinds: ['Security control'] },
  { id: 'decisions', label: 'Decisions', kinds: ['Decision record'] },
  { id: 'work', label: 'Work items', kinds: ['Work item'] },
];
const PLURAL = { Requirement: 'Requirements', Story: 'Stories', 'Test case': 'Test cases', 'Plan task': 'Plan tasks', 'Risk / issue / action / decision': 'RAID', 'Security control': 'Controls', 'Decision record': 'Decisions', 'Work item': 'Work items', 'API operation': 'API operations', 'Change impact': 'Change impacts', Document: 'Documents' };
const plural = (kind) => PLURAL[kind] || kind;
const LIST_CAP = 200;

// What the page shows, kept while it is drawn again (refreshView in main.js); started over for another folder.
const blank = () => ({ ws: null, tab: 'map', group: '', q: '', card: null, ripple: null, summary: null, cols: null, gaps: null, stale: null, diffOpen: new Set(), busy: false, error: '' });
const M = blank();
// The folder the page shows: the one in Settings, or when that is empty the one the server chose (summary.workspace),
// so a file path built from it is never "/<file>".
const folderOf = () => M.ws || M.summary?.workspace || '';
const qs = (extra = '') => `?workspace=${encodeURIComponent(folderOf())}${extra}`;

function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `on ${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
const isDoc = (id) => String(id).startsWith('DOC:');
const label = (id, title) => (isDoc(id) ? baseName(title || id.slice(4)) : id);
// "Stories.xlsx › Backlog!C14", "BRD.docx › 3.2 Photo upload (line 41)".
function where(site) {
  if (!site) return '';
  const at = site.at || site.heading || '';
  const line = !site.at && site.line ? ` (line ${site.line})` : '';
  return `${baseName(site.file)}${at ? ` › ${at}` : ''}${line}`;
}
// The place a link is written, after a verb ("cited in …"); nothing at all when the link has no place, so a missing
// one shows rather than reading "cited in" with nothing after it.
const siteHTML = (verb, site) => { const w = where(site); return w ? `<span class="map-site">${verb} ${esc(w)}</span>` : ''; };
const fullPath = (file) => (/^([a-z]:|[\\/])/i.test(file) ? file : `${folderOf()}/${file}`);
const openBtn = (file) => `<button class="btn ghost sm" data-map-open="${esc(file)}" title="Open ${esc(file)}">${icon('external')}Open</button>`;
const lookBtn = (id, title) => `<button class="link map-look" data-map-look="${esc(id)}">${esc(label(id, title))}</button>`;

async function renderMapPage() {
  const opening = S.view !== 'map';
  S.view = 'map'; setNav('map');
  const ws = S.settings?.workspace || '';
  if (M.ws !== ws) Object.assign(M, blank(), { ws });
  // Opening the page checks the folder again (only changed files are read); a redraw uses what is already here.
  const start = !M.busy && (opening || !M.summary);
  if (start) M.busy = true; // drawn as "Checking the files…" until load() answers
  draw();
  if (start) await load(opening);
}

async function load(rebuild) {
  const ws = M.ws;
  M.busy = true; M.error = ''; drawHead();
  try {
    const summary = rebuild ? await api(`/api/map/build${qs()}`, { method: 'POST' }) : await api(`/api/map${qs()}`);
    if (M.ws !== ws) return;
    M.summary = summary;
    const cols = await api(`/api/map/columns${qs()}`);
    if (M.ws !== ws) return;
    Object.assign(M, { cols, gaps: null });
    if (M.card?.node) M.card = await api(`/api/map/node${qs(`&id=${encodeURIComponent(M.card.node.id)}`)}`);
    if (M.ripple?.start) M.ripple = await api(`/api/map/ripple${qs(`&id=${encodeURIComponent(M.ripple.start.id)}`)}`);
    if (M.tab === 'gaps') M.gaps = await api(`/api/map/findings${qs()}`);
    await loadStale(ws);
  } catch (e) {
    if (M.ws === ws) M.error = e.message;
  } finally {
    if (M.ws === ws) M.busy = false;
    if (S.view === 'map' && M.ws === ws) draw();
  }
}

function countsHTML() {
  const by = M.summary?.byKind || {};
  const known = new Set(GROUPS.flatMap((g) => g.kinds).concat('Document'));
  const extra = Object.keys(by).filter((k) => !known.has(k)).sort().map((k) => ({ id: `k:${k}`, label: plural(k), kinds: [k] }));
  return [...GROUPS, ...extra].map((g) => {
    const n = g.kinds.reduce((sum, k) => sum + (by[k] || 0), 0);
    return `<button class="map-count${M.group === g.id ? ' active' : ''}" data-map-group="${esc(g.id)}" ${n ? '' : 'disabled'} title="${n ? `Show only ${esc(g.label.toLowerCase())} in the columns` : 'None found in this folder'}"><span>${esc(g.label)}</span> <b>${n}</b></button>`;
  }).join('');
}

function headHTML() {
  const s = M.summary;
  const checked = M.busy ? '<span class="spinner" style="width:12px;height:12px"></span> Checking the files…' : s ? `Last checked ${esc(ago(s.builtAt))}` : '';
  return `<span class="muted" id="mapChecked">${checked}</span><button class="btn soft sm" data-map-check ${M.busy ? 'disabled' : ''}>${icon('refresh')}Check again</button>`;
}

function draw() {
  const folder = baseName(M.ws || M.summary?.workspace || '') || 'your notebook';
  $('#view').innerHTML = `<div class="page"><div class="page-inner map-page">
    <div class="page-head"><div><h1>Program map</h1><p>How the requirements, design, stories, tests, plan tasks, RAID items, controls and decisions in <b>${esc(folder)}</b> refer to each other, with the file and cell or heading where each link is written.</p></div>
      <div class="map-head-actions" id="mapHead">${headHTML()}</div></div>
    ${M.error ? `<p class="map-error">${esc(M.error)}</p>` : ''}
    ${M.summary?.capped ? `<p class="muted map-capped">This folder has more than ${M.summary.capped.read.toLocaleString('en-US')} files; the map covers the first ${M.summary.capped.read.toLocaleString('en-US')}.</p>` : ''}
    ${M.summary ? `<div class="map-counts">${countsHTML()}</div>
    <div class="tabs"><button class="tab${M.tab === 'map' ? ' active' : ''}" data-map-tab="map">Map</button><button class="tab${M.tab === 'stale' ? ' active' : ''}" data-map-tab="stale">Possibly out of date${staleTotal() ? ` <span class="badge">${staleTotal()}</span>` : ''}</button><button class="tab${M.tab === 'gaps' ? ' active' : ''}" data-map-tab="gaps">Gaps${gapCount() ? ` <span class="badge">${gapCount()}</span>` : ''}</button></div>
    <div id="mapBody">${M.tab === 'gaps' ? gapsHTML() : M.tab === 'stale' ? staleHTML() : mapTabHTML()}</div>` : `<div class="conv-empty">${M.busy ? '<span class="spinner" style="width:18px;height:18px"></span>' : 'Nothing to show yet.'}</div>`}
  </div></div>`;
  bind();
}
const drawHead = () => { const el = $('#mapHead'); if (el && S.view === 'map') el.innerHTML = headHTML(); };
const gapCount = () => { const f = M.summary?.findings; return f ? f.dangling + f.duplicates + f.uncited : 0; };

// ---------- Map tab: search, the item's card, the columns ----------
function mapTabHTML() {
  return `<div class="map-search">
      <input class="input" id="mapSearch" placeholder="An ID such as FD-012, or words from a title" value="${esc(M.q)}" aria-label="Search the program map">
      <button class="btn primary sm" data-map-search>${icon('search')}Find</button>
    </div>
    <div id="mapCard">${cardHTML()}</div>
    <div class="section-label"><span>Columns</span><span class="muted map-hint">Point at an item to see what it refers to and what refers to it. Click it to look it up.</span></div>
    ${columnsHTML()}`;
}

function linkRows(edges, about, otherEnd, verb) {
  if (!edges.length) return '<p class="muted map-none">None.</p>';
  const groups = new Map();
  for (const e of edges) {
    const id = otherEnd(e), kind = about[id]?.kind || 'Item';
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push({ id, e });
  }
  return [...groups].map(([kind, rows]) => `<div class="map-group"><div class="map-group-head">${esc(plural(kind))} <span class="muted">${rows.length}</span></div><ul>
    ${rows.slice(0, LIST_CAP).map(({ id, e }) => `<li>${lookBtn(id, about[id]?.title)} ${isDoc(id) ? '' : `<span class="map-title">${esc(about[id]?.title || '')}</span>`} ${siteHTML(verb, e.site)}</li>`).join('')}
    ${rows.length > LIST_CAP ? `<li class="muted">+ ${rows.length - LIST_CAP} more</li>` : ''}</ul></div>`).join('');
}

function cardHTML() {
  const c = M.card;
  if (!c) return '';
  if (!c.node) return `<p class="map-none">Nothing in the program map matches “${esc(M.q)}”. Try an ID such as FD-012, or other words.</p>`;
  const n = c.node, about = c.about || {};
  const defs = n.defs || [];
  const others = (c.matches || []).filter((x) => x.node.id !== n.id);
  return `<div class="map-card">
    <div class="map-card-top"><span class="badge accent">${esc(n.kind)}</span><b class="map-id">${esc(label(n.id, n.title))}</b>${isDoc(n.id) ? '' : `<span class="map-card-title">${esc(n.title || '')}</span>`}</div>
    <h4>Defined in</h4>
    ${isDoc(n.id) ? `<div class="map-def"><span>${esc(n.id.slice(4))}</span>${openBtn(n.id.slice(4))}</div>`
      : defs.length ? defs.map((d) => `<div class="map-def"><span><b>${esc(baseName(d.file))}</b>${d.at || d.heading ? ` › ${esc(d.at || d.heading)}` : ''}${!d.at && d.line ? ` (line ${d.line})` : ''}</span>${openBtn(d.file)}</div>`).join('')
      : '<p class="muted map-none">Not defined in any file. It is only mentioned.</p>'}
    <h4>Cited by</h4>${linkRows(c.citedBy, about, (e) => e.from, 'cited in')}
    <h4>Cites</h4>${linkRows(c.cites, about, (e) => e.to, 'written in')}
    <div class="map-card-actions">
      <button class="btn soft sm" data-map-ripple>${icon('branch')}What depends on this?</button>
      <button class="btn ghost sm" data-map-ask>${icon('chat')}Ask about this</button>
    </div>
    ${rippleHTML()}
    ${others.length ? `<div class="map-others"><span class="muted">Other matches:</span> ${others.map((x) => lookBtn(x.node.id, x.node.title)).join(' ')}</div>` : ''}
  </div>`;
}

function rippleHTML() {
  const r = M.ripple;
  if (!r || !M.card?.node || r.start?.id !== M.card.node.id) return '';
  const name = esc(label(r.start.id, r.start.title));
  if (!r.layers.length) return `<div class="map-ripple"><p class="muted map-none">Nothing refers to ${name} yet, so nothing else moves if it changes.</p></div>`;
  return `<div class="map-ripple"><h4>What depends on ${name}</h4>
    ${r.layers.map((l) => `<div class="map-layer" style="--depth:${l.depth - 1}"><div class="map-layer-head">${l.depth === 1 ? 'Refers to it directly' : `${l.depth} steps away`}</div>
      ${l.items.map((it) => `<div class="map-ripple-item">${lookBtn(it.id, it.title)} ${isDoc(it.id) ? '' : `<span class="map-title">${esc(it.title)}</span>`} <span class="badge">${esc(it.kind)}</span> ${siteHTML('cited in', it.via?.site)}</div>`).join('')}
    </div>`).join('')}
    ${r.truncated ? '<p class="muted">Only the first 500 items are shown.</p>' : ''}</div>`;
}

function columnsHTML() {
  const d = M.cols;
  if (!d) return '';
  const group = [...GROUPS, ...Object.keys(M.summary?.byKind || {}).map((k) => ({ id: `k:${k}`, kinds: [k] }))].find((g) => g.id === M.group);
  let i = 0;
  const cols = d.columns.map((c) => {
    const start = i; i += c.nodes.length;
    if (group && !group.kinds.includes(c.kind)) return '';
    return `<div class="map-col"><div class="map-col-head">${esc(plural(c.kind))} <span class="muted">${c.nodes.length + c.more}</span></div>
      ${c.nodes.map((n, k) => `<button class="map-chip" data-map-id="${esc(n.id)}" data-map-pos="${start + k}" title="${esc(n.title ? `${n.id} · ${n.title}` : n.id)}">${esc(n.id)}</button>`).join('')}
      ${c.more ? `<div class="muted map-more">+ ${c.more} more (use search)</div>` : ''}</div>`;
  }).join('');
  if (!d.columns.length) return '<p class="muted map-none">No IDs found in this folder yet. IDs such as BR-001, FD-012, US-031 or TC-101 in your documents and workbooks show up here.</p>';
  return `<div class="map-columns-wrap"><div class="map-columns"><svg class="map-lines" aria-hidden="true"></svg>${cols}</div></div>`;
}

// Pointing at a chip: draw its links and dim every chip it has none with.
function bindColumns() {
  const box = $('.map-columns'), svg = $('.map-lines');
  if (!box || !M.cols) return;
  const links = new Map();
  for (const [a, b] of M.cols.edges) {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b); links.get(b).add(a);
  }
  const clear = () => { box.classList.remove('hovering'); $$('.map-chip.lit', box).forEach((c) => c.classList.remove('lit', 'here')); svg.innerHTML = ''; };
  box.addEventListener('mouseover', (e) => {
    const chip = e.target.closest('.map-chip'); if (!chip) return;
    clear();
    const pos = Number(chip.dataset.mapPos), near = links.get(pos) || new Set();
    box.classList.add('hovering');
    chip.classList.add('lit', 'here');
    const at = box.getBoundingClientRect();
    svg.setAttribute('width', box.scrollWidth); svg.setAttribute('height', box.scrollHeight);
    const from = chip.getBoundingClientRect();
    let paths = '';
    for (const p of near) {
      const other = $(`.map-chip[data-map-pos="${p}"]`, box); if (!other) continue;
      other.classList.add('lit');
      const to = other.getBoundingClientRect();
      const ya = from.top + from.height / 2 - at.top, yb = to.top + to.height / 2 - at.top;
      if (Math.abs(from.left - to.left) < 4) { // the same column: a loop out to the left
        const x = from.left - at.left, bulge = Math.min(60, 14 + Math.abs(yb - ya) / 4);
        paths += `<path d="M${x},${ya} C${x - bulge},${ya} ${x - bulge},${yb} ${x},${yb}"/>`;
        continue;
      }
      const [l, r] = from.left < to.left ? [from, to] : [to, from];
      const x1 = l.right - at.left, y1 = l.top + l.height / 2 - at.top;
      const x2 = r.left - at.left, y2 = r.top + r.height / 2 - at.top;
      const bend = Math.max(30, (x2 - x1) / 2);
      paths += `<path d="M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}"/>`;
    }
    svg.innerHTML = paths;
  });
  box.addEventListener('mouseleave', clear);
}

// ---------- Gaps tab ----------
function gapsHTML() {
  const g = M.gaps;
  if (!g) return '<div class="conv-empty"><span class="spinner" style="width:18px;height:18px"></span></div>';
  const list = (rows, row, empty) => (rows.length ? `<ul>${rows.slice(0, LIST_CAP).map(row).join('')}${rows.length > LIST_CAP ? `<li class="muted">+ ${rows.length - LIST_CAP} more</li>` : ''}</ul>` : `<p class="muted map-none">${empty}</p>`);
  const sites = (s) => s.slice(0, 3).map((x) => `<span class="map-site">${esc(where(x))}</span>${openBtn(x.file)}`).join(' ') + (s.length > 3 ? ` <span class="muted">and ${s.length - 3} more</span>` : '');
  return `<div class="map-gaps">
    <section><h3>Mentioned but not defined anywhere <span class="badge">${g.dangling.length}</span></h3>
      <p class="muted">These IDs are written in a file, but no file defines them. A typing mistake, or a document that isn't in this folder.</p>
      ${list(g.dangling, (x) => `<li><b>${esc(x.id)}</b> mentioned in ${sites(x.sites || [])}</li>`, 'Every ID that is mentioned is defined somewhere.')}</section>
    <section><h3>Defined in more than one place <span class="badge">${g.duplicates.length}</span></h3>
      <p class="muted">The same ID is defined in different files. Check which one is right.</p>
      ${list(g.duplicates, (x) => `<li>${lookBtn(x.id)} defined in ${sites(x.defs || [])}</li>`, 'No ID is defined twice.')}</section>
    <section><h3>Nothing refers to these yet <span class="badge">${g.uncited.length}</span></h3>
      <p class="muted">Requirements and design items that no story, test or other item refers to.</p>
      ${list(g.uncited, (x) => `<li>${lookBtn(x.id)} <span class="badge">${esc(x.kind)}</span> defined in ${sites(x.def ? [x.def] : [])}</li>`, 'Every requirement and design item is referred to.')}</section>
    ${g.unread?.length ? `<section><h3>Files that couldn't be read <span class="badge">${g.unread.length}</span></h3>
      <p class="muted">These files were left out of the program map. A file still downloading from OneDrive, or open in another program, is read again the next time you check.</p>
      ${list(g.unread, (x) => `<li><b>${esc(x.file)}</b> <span class="muted">${esc(x.message)}</span></li>`, '')}</section>` : ''}
  </div>`;
}

// ---------- Possibly out of date tab (plan 29) ----------
// One group per item that changed, newest first, with what refers to it. Nothing is marked as checked except by a click
// here (Still correct, Mark all as checked) or by applying a drafted update.
const staleTotal = () => (M.stale?.groups || []).reduce((n, g) => n + g.citing.length, 0);
function noticed(iso) {
  const t = Date.parse(iso);
  return t ? ` · noticed ${esc(new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}` : '';
}
function staleHTML() {
  const groups = M.stale?.groups;
  if (!groups) return '<div class="conv-empty"><span class="spinner" style="width:18px;height:18px"></span></div>';
  if (!groups.length) return '<p class="muted map-none">Nothing is out of date. When a requirement, design section or control changes, everything that refers to it shows up here for you to check.</p>';
  return `<div class="map-stale">${groups.slice(0, LIST_CAP).map((g, i) => {
    const s = g.source, open = M.diffOpen.has(s.id), at = s.site?.at || s.site?.heading || '';
    const edited = g.citing.filter((c) => c.editedSince).length;
    return `<section class="map-stale-group" data-stale-source="${esc(s.id)}">
      <div class="map-stale-head"><b>${esc(s.id)} changed</b> in <i>${esc(baseName(s.file || ''))}</i>${at ? ` › ${esc(at)}` : ''}${noticed(s.detectedAt)} · <button class="link" data-stale-diff="${i}" aria-expanded="${open}">${open ? 'Hide what changed' : 'See what changed'}</button></div>
      ${open ? `<div class="map-stale-diff">${s.diff ? diffTableHTML({ kind: 'lines', changes: s.diff }) : '<p class="muted">Lumen has no record of the earlier text, only of the text now.</p>'}</div>` : ''}
      <ul class="map-stale-items">${g.citing.map((c, j) => `<li data-stale-item="${esc(c.id)}">
        <span class="map-stale-what">${lookBtn(c.id, c.title)} <span class="badge">${esc(c.kind || 'Item')}</span> ${isDoc(c.id) ? '' : `<span class="map-title">${esc(c.title)}</span>`} ${siteHTML('refers to it in', c.site)}${c.editedSince ? ' <span class="badge warn" title="Its own text was edited after the change. That isn\'t always a review.">Edited since the change</span>' : ''}</span>
        <span class="map-stale-actions">${c.file ? openBtn(c.file) : ''}<button class="btn soft sm" data-stale-ok="${i}:${j}" title="It still holds: mark it as checked">${icon('check')}Still correct</button><button class="btn primary sm" data-stale-draft="${i}:${j}" title="Start a chat that drafts the update for you to approve">${icon('pen')}Draft an update</button></span>
      </li>`).join('')}</ul>
      <div class="map-stale-group-actions"><button class="btn ghost sm" data-stale-all="${i}">Mark all as checked</button>${edited ? `<button class="btn ghost sm" data-stale-edited="${i}">Mark edited ones as checked (${edited})</button>` : ''}</div>
    </section>`;
  }).join('')}${groups.length > LIST_CAP ? `<p class="muted">+ ${groups.length - LIST_CAP} more changes</p>` : ''}</div>`;
}

async function loadStale(ws = M.ws) {
  const r = await api(`/api/map/stale${qs()}`);
  if (M.ws !== ws) return;
  M.stale = r;
  // The rail badge counts the folder in Settings (or the server's choice when that is empty): only that one sets it.
  if ((ws || M.summary?.workspace || '') === (S.settings?.workspace || M.summary?.workspace || '')) setMapBadge(staleTotal());
}

// A person says these links still hold: recorded as checked ("reviewed", with their name from Settings).
async function markChecked(keys) {
  if (!keys.length) return;
  try {
    await api('/api/map/checked', { method: 'POST', body: { workspace: M.ws, keys, how: 'reviewed' } });
    await loadStale();
  } catch (e) { toast(e.message, 'alert'); return; }
  if (S.view === 'map') draw();
}

// A new chat in the notebook folder that can edit files, with the agent for the item's kind, the file that changed and
// the item's file attached, and the message built in code (stale-prompt.js). The update arrives as an Approve card.
function draftUpdate(g, item) {
  const files = [...new Set([g.source.file, item.file].filter(Boolean))];
  const want = draftAgent(item), agent = S.assistants.some((a) => a.id === want) ? want : 'lumen';
  S.draft = { text: '', attachments: [], assistantId: agent, access: 'edit' };
  S.current = null; S.view = 'home';
  sendMessage({ text: staleUpdatePrompt(g, item), attachments: files.map((f) => ({ name: baseName(f), path: fullPath(f) })), assistantId: agent, access: 'edit', skills: ['program-map'] });
}

// ---------- the rail badge ----------
// How many references in the notebook folder may be out of date. Polled every minute (main.js), like the Lifecycle badge.
function setMapBadge(n) {
  const el = $('#mapBadge');
  if (!el) return;
  el.hidden = !n;
  el.textContent = n > 99 ? '99+' : String(n);
  el.closest('[data-nav]')?.setAttribute('title', n ? `Program map: ${n} ${n === 1 ? 'reference' : 'references'} may be out of date` : 'Program map: how the IDs in your notebook refer to each other');
}
async function pollMapBadge() {
  if (document.hidden) return;
  try { setMapBadge((await api(`/api/map/stale/count?workspace=${encodeURIComponent(S.settings?.workspace || '')}`)).count); } catch { /* the next poll tries again */ }
}

// ---------- actions ----------
async function lookup(q) {
  M.q = q.trim(); M.ripple = null;
  if (!M.q) { M.card = null; return drawCard(); }
  try { M.card = await api(`/api/map/node${qs(`&id=${encodeURIComponent(M.q)}`)}`); } catch (e) { toast(e.message, 'alert'); return; }
  drawCard();
}
const drawCard = () => { const el = $('#mapCard'); if (el && S.view === 'map') el.innerHTML = cardHTML(); };

async function ripple() {
  const id = M.card?.node?.id; if (!id) return;
  try { M.ripple = await api(`/api/map/ripple${qs(`&id=${encodeURIComponent(id)}&dir=down&depth=6`)}`); } catch (e) { toast(e.message, 'alert'); return; }
  drawCard();
}

// A new chat with Lumen that asks what would be affected, with the file that defines the item attached and the
// program map tools turned on (an edited Lumen agent may not have them), as Draft an update does.
function ask() {
  const n = M.card?.node; if (!n) return;
  const file = isDoc(n.id) ? n.id.slice(4) : n.defs?.[0]?.file;
  const attachments = file ? [{ name: baseName(file), path: fullPath(file) }] : [];
  S.draft = { text: '', attachments: [], assistantId: 'lumen', access: null };
  S.current = null; S.view = 'home';
  sendMessage({ text: `What would be affected if ${label(n.id, n.title)} changed? Use the program map.`, attachments, assistantId: 'lumen', skills: ['program-map'] });
}

function bind() {
  const view = $('#view');
  view.onclick = async (e) => {
    const t = e.target.closest('[data-map-check],[data-map-group],[data-map-tab],[data-map-search],[data-map-look],[data-map-open],[data-map-ripple],[data-map-ask],[data-stale-diff],[data-stale-ok],[data-stale-draft],[data-stale-all],[data-stale-edited],.map-chip');
    if (!t) return;
    if (t.matches('[data-map-check]')) return load(true);
    if (t.dataset.mapGroup) { M.group = M.group === t.dataset.mapGroup ? '' : t.dataset.mapGroup; M.tab = 'map'; return draw(); }
    if (t.dataset.mapTab) {
      M.tab = t.dataset.mapTab; draw();
      if (M.tab === 'stale' && !M.stale) {
        try { await loadStale(); } catch (err) { toast(err.message, 'alert'); return; }
        if (S.view === 'map' && M.tab === 'stale') draw();
      }
      if (M.tab === 'gaps' && !M.gaps) {
        try { M.gaps = await api(`/api/map/findings${qs()}`); } catch (err) { toast(err.message, 'alert'); return; }
        if (S.view === 'map' && M.tab === 'gaps') draw();
      }
      return;
    }
    if (t.matches('[data-map-search]')) return lookup($('#mapSearch')?.value || '');
    if (t.dataset.mapOpen) return api('/api/folder/open', { method: 'POST', body: { path: t.dataset.mapOpen, workspace: M.ws } }).catch((err) => toast(err.message, 'alert'));
    if (t.matches('[data-map-ripple]')) return ripple();
    if (t.matches('[data-map-ask]')) return ask();
    const groups = M.stale?.groups || [];
    if (t.dataset.staleDiff) { const id = groups[+t.dataset.staleDiff]?.source.id; if (id) { if (M.diffOpen.has(id)) M.diffOpen.delete(id); else M.diffOpen.add(id); } return draw(); }
    const pick = (v) => { const [i, j] = String(v).split(':').map(Number); const g = groups[i]; return g && g.citing[j] ? [g, g.citing[j]] : []; };
    if (t.dataset.staleOk) { const [, it] = pick(t.dataset.staleOk); return it && markChecked([it.key]); }
    if (t.dataset.staleDraft) { const [g, it] = pick(t.dataset.staleDraft); return it && draftUpdate(g, it); }
    if (t.dataset.staleAll) return markChecked((groups[+t.dataset.staleAll]?.citing || []).map((c) => c.key));
    if (t.dataset.staleEdited) return markChecked((groups[+t.dataset.staleEdited]?.citing || []).filter((c) => c.editedSince).map((c) => c.key));
    const id = t.dataset.mapLook || t.dataset.mapId;
    if (id) {
      if (M.tab !== 'map') { M.tab = 'map'; draw(); }
      const box = $('#mapSearch'); if (box) box.value = label(id);
      await lookup(id);
      $('#mapCard')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };
  $('#mapSearch')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookup(e.target.value); } });
  bindColumns();
}

export { pollMapBadge, renderMapPage };
