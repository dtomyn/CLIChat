// Lumen front-end: the shared team library (intent 80). The Settings block (folder, Browse, Clear, Refresh and what was
// read), the Shared badge, Share with my team, Make my own copy, and the quiet "new shared items" note.
// Shared items come in the usual lists (GET /api/assistants, /api/recipes, /api/prompts) marked `shared: true`.
import { icon } from './icons.js';
import { $, api, esc, toast } from './utils.js';
import { S, setAssistants } from './state.js';
import { saveSettings } from './main.js';
import { route } from './router.js';
import { modal } from './modal.js';
import { pickFolder } from './folder.js';
import { rerenderCurrent } from './chat-actions.js';
import { renderConvList } from './sidebar.js';

const NOUN = { assistants: 'agent', recipes: 'guided task', prompts: 'prompt', skills: 'skill' };
const URL_OF = { assistants: '/api/assistants', recipes: '/api/recipes', prompts: '/api/prompts' };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
const when = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const itemName = (x) => x?.name || x?.title || 'this item';
// What deleting a shared item takes: one file, or a skill's whole folder.
const REMOVE_HINT = { skills: 'delete its folder there' };
const teamReady = () => !!S.settings?.teamLibrary;

// "Shared by Ana on 1 Dec 2026", for the badge's tooltip and the prompt list.
const sharedByText = (x) => [x.sharedBy ? `Shared by ${x.sharedBy}` : 'Shared', x.sharedAt ? `on ${day(x.sharedAt)}` : ''].filter(Boolean).join(' ');
const sharedBadge = (x) => (x?.shared ? `<span class="status-tag shared-tag" title="${esc(`${sharedByText(x)}. From your team library: read-only here. Make your own copy to change it.`)}">${icon('users')}Shared</span>` : '');

// The three lists and the skills (team skills come with the library) again after a change to the library, then the open
// page (unless the caller redraws its own part).
async function reloadShared({ redraw = true } = {}) {
  const [agents, recipes, prompts, skills] = await Promise.all([api(URL_OF.assistants), api(URL_OF.recipes), api(URL_OF.prompts), api('/api/skills')]);
  setAssistants(agents); S.recipes = recipes; S.prompts = prompts;
  S.skills = skills.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));
  if (!redraw) return;
  if (['assistants', 'recipes', 'prompts'].includes(S.view)) route(); else rerenderCurrent();
  renderConvList();
}

// Make my own copy: the shared item without its id and shared marks, saved as one of mine (where it can be edited).
async function makeOwnCopy(kind, item, { redraw = true } = {}) {
  const { id, shared, sharedBy, sharedAt, builtin, customized, updateAvailable, createdAt, updatedAt, ...rest } = item;
  try {
    const saved = await api(URL_OF[kind], { method: 'POST', body: rest });
    await reloadShared({ redraw });
    toast(`Your own copy of “${itemName(item)}” is saved. You can change it now.`, 'copy');
    return saved;
  } catch (e) { toast(e.message, 'alert'); return null; }
}

// Share with my team: a confirmation naming the folder, then one file in it. If a file for the item is there already,
// say who shared it and when, and ask before replacing it.
function shareWithTeam(kind, item, { redraw = true } = {}) {
  if (!teamReady()) { toast('Choose a team library folder in Settings first.', 'alert'); return; }
  // An agent also offers the skills of yours it uses: each one ticked is shared with it (an agent is never linked to a
  // skill that stays only on this computer). A skill whose name the library already has is left out of the agent, and
  // the person is asked once whether to replace it.
  const mySkills = kind === 'assistants' ? (item.skills || []).filter((id) => /^my-/.test(id)).map((id) => ({ id, title: S.skills.find((s) => s.id === id)?.title || id })) : [];
  const tickedIn = (el) => [...el.querySelectorAll('[data-share-skill]')].filter((c) => c.checked)
    .map((c) => ({ id: c.dataset.shareSkill, replace: !!el.querySelector(`[data-replace-skill="${CSS.escape(c.dataset.shareSkill)}"]`)?.checked }));
  // A skill already in the library: Replace comes ticked when it was this person's own earlier share.
  const skillRow = (s, x) => `<div class="team-skill-row"><label><input type="checkbox" data-share-skill="${esc(s.id)}" checked> ${esc(s.title)}</label>${x ? `<p class="help">${x.mine ? 'An earlier version you shared is in the library' : `Already in the library, shared by ${esc(x.sharedBy || 'someone')}`}${x.sharedAt ? ` on ${esc(day(x.sharedAt))}` : ''}. <label><input type="checkbox" data-replace-skill="${esc(s.id)}"${x.mine ? ' checked' : ''}> Replace it with mine</label></p>` : ''}</div>`;
  const send = async (replace, skills = [], again = false) => {
    try {
      const r = await api('/api/team-library/share', { method: 'POST', body: { kind, id: item.id, replace, ...(mySkills.length ? { skills } : {}) } });
      reloadShared({ redraw }).catch(() => {});
      const title = (x) => `“${mySkills.find((s) => s.id === x.id)?.title || x.id}”`;
      const list = (xs) => xs.map(title).join(', ');
      const went = (r.skills || []).filter((x) => x.shared), out = (r.skills || []).filter((x) => !x.shared);
      const taken = out.filter((x) => x.exists), failed = out.filter((x) => !x.exists);
      if (r.unchanged) { toast(`“${itemName(item)}” is already in your team library just as it is here.`, 'check'); return; }
      const summary = `Shared “${itemName(item)}” with your team (${r.file})${went.length ? `, with the skills ${list(went)}` : ''}.${taken.length ? ` Left out, already in the library: ${list(taken)}.` : ''}${failed.length ? ` Left out, could not be shared: ${list(failed)}.` : ''}`;
      if (taken.length && !again) { // no success toast ahead of this: the dialog says what was shared and what was left out
        const done = went.map((x) => ({ id: x.id, replace: true })); // ours from a moment ago
        const m = modal({
          title: 'Some skills are already in the library', className: 'team-share team-share-skills',
          sub: `${summary} A skill left out won't be used by the shared agent. To put yours there instead, tick Replace and share again.`,
          body: taken.map((x) => skillRow(mySkills.find((s) => s.id === x.id) || { id: x.id, title: x.id }, x.exists)).join(''),
          actions: [{ label: 'Leave them out' }, { label: 'Share again', primary: true, run: () => send(true, [...done, ...tickedIn(m.el)], true) }],
        });
      } else toast(summary, out.length ? 'alert' : 'check', { ms: out.length ? 8000 : 5000 });
    } catch (e) {
      if (e.status !== 409 || !e.data?.exists) { toast(e.message, 'alert', { ms: 6000 }); return; }
      const x = e.data.exists;
      modal({
        title: 'Replace the shared copy?', className: 'team-replace',
        sub: `${x.sharedBy || 'Someone'} already shared ${x.name ? `“${x.name}”` : `this ${NOUN[kind]}`} in the team library${x.sharedAt ? ` on ${day(x.sharedAt)}` : ''}. Replace it with yours? Everyone who uses the library will get your version.`,
        actions: [{ label: 'Cancel' }, { label: 'Replace', primary: true, run: () => send(true, skills) }],
      });
    }
  };
  const shareModal = modal({
    title: `Share “${itemName(item)}” with your team?`, className: 'team-share',
    sub: `Lumen saves a copy of this ${NOUN[kind]} in your team library folder, ${S.settings.teamLibrary}. Everyone who can open that folder will see it. To take it out later, ${REMOVE_HINT[kind] || 'delete its file there'}.`,
    body: mySkills.length ? `<p class="help">Share these skills of yours too</p>${mySkills.map((s) => skillRow(s)).join('')}` : '',
    actions: [{ label: 'Cancel' }, { label: 'Share', primary: true, run: () => send(false, tickedIn(shareModal.el)) }],
  });
}

// A quiet note when the library brought items this browser hasn't seen ("2 new shared agents"). Shown until the page
// is loaded again.
const noted = {};
function newSharedNote(kind, list) {
  const ids = list.filter((x) => x.shared).map((x) => x.id);
  const key = `lumen-team-seen-${kind}`;
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(key) || '[]'); localStorage.setItem(key, JSON.stringify(ids)); } catch { /* no storage: no note */ return ''; }
  const fresh = ids.filter((id) => !(Array.isArray(seen) && seen.includes(id)));
  if (fresh.length) noted[kind] = [...new Set([...(noted[kind] || []), ...fresh])];
  const n = (noted[kind] || []).filter((id) => ids.includes(id)).length;
  if (!n) return '';
  const what = kind === 'assistants' ? (n === 1 ? 'agent' : 'agents') : kind === 'recipes' ? (n === 1 ? 'guided task' : 'guided tasks') : (n === 1 ? 'prompt' : 'prompts');
  return `<p class="help team-new">${icon('users')}${n} new shared ${what} in your team library.</p>`;
}

// ---- Settings › Team library

function teamFieldHTML() {
  const f = S.settings.teamLibrary || '';
  return `<div class="field" id="teamField"><label for="sTeam">Team library</label>
    <div class="row" style="align-items:center;gap:6px"><input class="input" id="sTeam" value="${esc(f)}" readonly placeholder="No team library" style="flex:1">
      <button type="button" class="btn soft" id="sTeamBrowse" style="flex:0 0 auto">${icon('folder')}Browse</button>
      <button type="button" class="btn ghost" id="sTeamClear" style="flex:0 0 auto" ${f ? '' : 'hidden'}>Clear</button>
      <button type="button" class="btn ghost" id="sTeamRefresh" style="flex:0 0 auto" ${f ? '' : 'hidden'}>${icon('refresh')}Refresh</button></div>
    <div class="team-status" id="sTeamStatus" aria-live="polite"></div>
    <div class="help">A shared folder, such as a OneDrive or SharePoint folder synced to this computer, where your team keeps agents, guided tasks and prompts. They appear with a Shared badge, and you can use them or make your own copy. Who can see or add to the library is decided by the folder's own sharing, not by Lumen. Changes here are saved at once.</div></div>`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function statusHTML(st) {
  if (!st?.configured) return '';
  const parts = [];
  if (st.reachable === false) parts.push(`<p class="help team-unreachable">${st.readAt ? `The team library can't be reached right now. Showing what was read on ${esc(when(st.readAt))}.` : "The team library can't be reached right now."}</p>`);
  else if (!st.readAt) parts.push('<p class="help">Reading the team library…</p>');
  if (st.readAt) {
    const c = st.counts;
    parts.push(`<p class="help team-counts">Shared with you: ${plural(c.agents, 'agent', 'agents')}, ${plural(c.tasks, 'guided task', 'guided tasks')}, ${plural(c.prompts, 'prompt', 'prompts')} and ${plural(c.skills || 0, 'skill', 'skills')}.${st.reachable === false ? '' : ` Read ${esc(when(st.readAt))}.`}</p>`);
  }
  if (st.skipped?.length) {
    const n = st.skipped.length;
    // Skill folders are skipped as a whole, so the list may name folders as well as files.
    const what = st.skipped.some((s) => String(s.file).startsWith('skills')) ? (n === 1 ? '1 item' : `${n} items`) : (n === 1 ? '1 file' : `${n} files`);
    parts.push(`<div class="team-skipped"><p class="help">${what} in the team library couldn't be read:</p>
      <ul>${st.skipped.slice(0, 20).map((s) => `<li><b>${esc(s.file)}</b> ${esc(s.why)}</li>`).join('')}${n > 20 ? `<li>and ${n - 20} more</li>` : ''}</ul></div>`);
  }
  // Team skills not taken yet, or taken as changed by hand (lib/team-skills.js).
  if (st.notes?.length) {
    parts.push(`<div class="team-notes"><ul>${st.notes.slice(0, 20).map((x) => `<li>${esc(x.note)}</li>`).join('')}${st.notes.length > 20 ? `<li>and ${st.notes.length - 20} more</li>` : ''}</ul></div>`);
  }
  return parts.join('');
}

function bindTeamLibrary(el) {
  const show = (st) => {
    const box = $('#sTeamStatus', el); if (!box) return;
    box.innerHTML = statusHTML(st);
    const f = S.settings.teamLibrary || '';
    $('#sTeam', el).value = f; $('#sTeamClear', el).hidden = !f; $('#sTeamRefresh', el).hidden = !f;
  };
  const refresh = async () => {
    const st = await api('/api/team-library/refresh', { method: 'POST', body: {} });
    show(st);
    await reloadShared();
  };
  const set = async (folder) => {
    try { await saveSettings({ teamLibrary: folder }); } catch (e) { toast(e.message, 'alert', { ms: 6000 }); return; }
    show(null);
    try { await refresh(); } catch (e) { toast(e.message, 'alert'); }
  };
  api('/api/team-library').then(show, () => {});
  $('#sTeamBrowse', el).addEventListener('click', async () => {
    const p = await pickFolder(S.settings.teamLibrary || undefined, { title: 'Choose the team library folder', sub: 'Open the shared folder your team uses for Lumen, such as a OneDrive or SharePoint folder synced to this computer, then choose “Use this folder”.' });
    if (p) await set(p);
  });
  $('#sTeamClear', el).addEventListener('click', () => set(''));
  $('#sTeamRefresh', el).addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await refresh(); toast('Team library read again.', 'refresh'); } catch (err) { toast(err.message, 'alert'); } finally { b.disabled = false; }
  });
}

export { bindTeamLibrary, makeOwnCopy, newSharedNote, reloadShared, shareWithTeam, sharedBadge, sharedByText, teamFieldHTML, teamReady };
