// Lumen front-end: your own skills (plan 32, intent 101). The skill editor (a dialog like the agent builder), the list
// of your skills (Agents › Your skills), upload, download and delete. Your skills appear in the agent builder's
// Capabilities list through S.skills like the built-in ones. Team skills (the team library's, source 'team') are listed
// under "From your team" and open read-only, with Start from this skill.
import { icon } from './icons.js';
import { $, $$, api, esc, fieldHasFocus, toast } from './utils.js';
import { S } from './state.js';
import { modal } from './modal.js';
import { md } from './markdown.js';
import { shareWithTeam, sharedByText, teamReady } from './team-library.js';

const EMOJI_CHOICES = ['🧩', '📣', '🧮', '📋', '📝', '📊', '🗂️', '✅', '🧭', '🛠️', '📐', '🔎'];
const mine = () => S.skills.filter((s) => s.source === 'user');
const teams = () => S.skills.filter((s) => s.source === 'team');
const sortSkills = (list) => list.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));

/** Fetches the skills again into S.skills (after a change here). */
async function reloadSkills() { S.skills = sortSkills(await api('/api/skills')); }

// The small mark on a skill of yours ("Yours", or "Uploaded") or of your team's ("Team").
function skillOriginChip(s) {
  if (s?.source === 'team') return '<span class="badge skill-yours skill-team" title="From your team library">Team</span>';
  if (!s || s.source !== 'user') return '';
  return `<span class="badge skill-yours" title="A skill you added">${s.origin === 'uploaded' ? 'Uploaded' : 'Yours'}</span>`;
}
// "Shared by Priya on 3 Dec 2026" under a team skill's name; nothing for other skills.
const skillSharedBy = (s) => (s?.source === 'team' ? `<span class="oc-desc skill-shared-by">${esc(sharedByText(s))}</span>` : '');

const kb = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : '0 KB');
const bytesOf = (text) => new TextEncoder().encode(String(text || '').trim()).length;

// What a person reads about the tools a skill can use: grouped as reading and changing.
function toolChecklist(tools, on, readOnly = false) {
  const group = (write) => tools.filter((t) => t.write === write).map((t) => `<label class="skill-tool"><input type="checkbox" data-skill-tool="${esc(t.id)}" ${on.has(t.id) ? 'checked' : ''} ${readOnly ? 'disabled' : ''}> ${esc(t.title)}</label>`).join('');
  return `<div class="skill-tools"><div><div class="skill-tools-head">Read</div>${group(false)}</div>
    <div><div class="skill-tools-head">Change <span class="help-inline">(only in chats set to Create &amp; edit files)</span></div>${group(true)}</div></div>`;
}

// The Files part of the editor. A team skill's (readOnly) has no add or remove, and its sites are shown, not edited.
function filesHTML(s, draft = null) {
  const copied = draft ? [...(draft.references || []), ...(draft.templates || []), ...(draft.scripts || [])] : [];
  if (!s && copied.length) {
    const what = draft.templates || draft.scripts ? 'Its files are' : 'Its reference files are';
    return `<div class="help skill-copied-files">${what} copied when you add it: ${esc(copied.map((r) => r.replace(/^(references|templates|scripts)\//, '')).join(', '))}.</div>
      <div class="help">Add more files, templates and programs after you save the skill.</div>`;
  }
  if (!s) return '<div class="help">Add reference files and templates after you save the skill.</div>';
  const ro = !!s.readOnly;
  const row = (rel) => `<li><span>${esc(rel.replace(/^(references|templates|scripts)\//, ''))}</span>${rel.startsWith('scripts/') ? `<button type="button" class="btn ghost sm" data-view-skill-file="${esc(rel)}" aria-label="View ${esc(rel)}">View</button>` : ''}${ro ? '' : `<button type="button" class="icon-btn" data-remove-skill-file="${esc(rel)}" title="Remove ${esc(rel)}" aria-label="Remove ${esc(rel)}">${icon('trash')}</button>`}</li>`;
  const add = (kind, label) => (ro ? '' : `<button type="button" class="btn ghost sm" data-add-skill-file="${kind}">${icon('plus')}${label}</button>`);
  const none = ro ? 'None.' : 'None yet.';
  const refs = (s.references || []).map((r) => r.rel), tpls = s.templates || [];
  const sites = ro ? ((s.network || []).length ? `<div class="help skill-network">Internet sites its programs may reach: ${esc(s.network.join(', '))}.</div>` : '')
    : `<div class="field skill-network"><label for="skNetwork">Internet sites its programs may reach <span class="help-inline">(in the sandbox; separate with commas, for example api.example.com)</span></label>
          <input class="input" id="skNetwork" maxlength="1000" value="${esc((s.network || []).join(', '))}" placeholder="None: no internet"></div>`;
  return `
    <div class="skill-files">
      <div><div class="skill-tools-head">Reference files <span class="help-inline">(notes, examples, checklists the AI reads)</span></div>
        <ul class="skill-file-list" id="skRefs">${refs.map(row).join('') || `<li class="help">${none}</li>`}</ul>
        ${add('references', 'Add a reference file')}</div>
      <div><div class="skill-tools-head">Templates <span class="help-inline">(Word, Excel, PowerPoint or text files to fill in)</span></div>
        <ul class="skill-file-list" id="skTemplates">${tpls.map(row).join('') || `<li class="help">${none}</li>`}</ul>
        ${add('templates', 'Add a template')}</div>
      <div><div class="skill-tools-head">Programs <span class="help-inline">(PowerShell, Node or Python programs the AI can ask to run)</span></div>
        <ul class="skill-file-list" id="skScripts">${(s.scripts || []).map(row).join('') || '<li class="help">None.</li>'}</ul>
        ${add('scripts', 'Add a program')}
        ${sites}
        <pre class="skill-script-view" id="skScriptView" hidden></pre>
        <div class="skill-programs" id="skPrograms">${(s.scripts || []).length ? '<span class="help">Checking…</span>' : ''}</div></div>
    </div>
    <input type="file" id="skFileInput" hidden>`;
}

// Whether the skill may run its programs (plan 32, Release 2), from GET /api/skills/:id/programs.
const RISK = 'A program runs on your computer with your permissions: it can read and change your files and use your accounts. The AI can only ask to run one; Lumen asks you before each run, and only in chats set to Create &amp; edit files. Allow only programs you trust, and look at each with View first.';
const RISK_BOXED = 'A program runs on your computer. The AI can only ask to run one; Lumen asks you before each run, and only in chats set to Create &amp; edit files. Allow only programs you trust, and look at each with View first.';
// Release 3: whether programs run in the sandbox on this computer, the sites they may reach, and what the sandbox sends.
const TELEMETRY = 'The sandbox is Microsoft\'s (MXC). On Windows it sends a few required diagnostic events to Microsoft, which can\'t be turned off.';
// Why there's no sandbox (lib/skill-sandbox.js status reasons), and how to turn it on when it isn't installed.
const SANDBOX_WHY = { 'old-windows': ' It needs Windows 11 24H2 or later.', 'not-supported': ' This computer\'s Windows doesn\'t support it.' };
const SANDBOX_HOW = `<details class="skill-sandbox-how"><summary>How to turn the sandbox on</summary>
  <p class="help">For whoever looks after this computer: install Microsoft's sandbox with Node.js, then restart Lumen.</p>
  <pre>npm install -g --ignore-scripts @microsoft/mxc-sdk@1.3.0</pre>
  <p class="help">It needs Windows 11 24H2 or later. Lumen finds it on its own. Installed somewhere else? Set LUMEN_MXC_EXEC to the full path of its wxc-exec.exe.</p></details>`;
function sandboxLine(p) {
  const hosts = p.network || [];
  if (!p.sandbox) {
    const why = SANDBOX_WHY[p.sandboxReason] || '';
    const how = p.sandboxReason === 'not-installed' ? SANDBOX_HOW : '';
    return `<div class="skill-sandbox none">${icon('alert')}<span>Runs without a sandbox on this computer${hosts.length ? `. The internet isn't limited to ${esc(hosts.join(', '))}` : ''}.${why}</span></div>${how}`;
  }
  const net = hosts.length ? `the internet only at ${esc(hosts.join(', '))}` : 'no internet';
  return `<div class="skill-sandbox on">${icon('shield')}<span>Runs in a sandbox: only your project folder, ${net}.</span></div><div class="help">${TELEMETRY}</div>`;
}
function programsHTML(p) {
  if (!p.supported) return '<div class="help">Running programs from a skill is only available on Windows.</div>';
  const warn = p.dataInFolder ? '<div class="skill-warn">Lumen\'s own data folder is inside your project folder or a folder every chat uses, so the AI could change your skills there. Programs won\'t run until you use a project folder that doesn\'t contain it.</div>' : '';
  const print = p.short ? `<span class="help-inline">Fingerprint ${esc(p.short)}</span>` : '';
  const box = sandboxLine(p);
  if (p.state === 'ok') return `${warn}${box}<div class="skill-allowed">${icon('check')}<span>Allowed to run its programs, as it is now.</span> ${print}<button type="button" class="btn ghost sm" data-sk-disallow>Stop allowing</button></div>`;
  const head = p.state === 'changed' ? '<div class="skill-warn">Changed since you allowed it. Look at the programs again before you allow it.</div>'
    : p.state === 'forged' ? '<div class="skill-warn">Lumen couldn\'t confirm that you allowed this skill. Allow it again if you trust it.</div>' : '';
  const sites = (p.network || []).length ? `<div class="help">It asks to reach these sites on the internet: <b>${esc(p.network.join(', '))}</b>. Allowing the skill allows them too.</div>` : '';
  return `${warn}${head}${box}<div class="help">${p.sandbox ? RISK_BOXED : RISK}</div>${sites}<div class="skill-allow-row"><button type="button" class="btn soft sm" data-sk-allow>${icon('shield')}Allow this skill to run programs</button> ${print}</div>`;
}

/**
 * The skill editor. `existing`: a skill of yours from S.skills, or null for a new one; a team skill (readOnly) opens
 * read-only, with Start from this skill. `onSaved(skill)` runs after a save (the agent builder switches a new skill
 * on). `draft`: for a new one, a built-in or team skill's fields to start from (GET /api/skills/:id/draft); nothing is
 * saved until Add skill, which copies its files too.
 */
async function openSkillEditor(existing = null, { onSaved, draft = null } = {}) {
  let tools = [];
  try { tools = await api('/api/skills/tools'); } catch (e) { toast(e.message, 'alert'); }
  let current = existing;
  if (existing) draft = null;
  const ro = !!existing?.readOnly;
  const s = existing || draft || { title: '', emoji: '🧩', description: '', body: '', tools: [], fileTypes: [], autoExtensions: false };
  const fromSkill = draft ? S.skills.find((x) => x.id === draft.from) : null;
  const fromTitle = draft ? (fromSkill?.title || draft.from) : '';
  const off = ro ? 'disabled' : '';
  // Start from this skill (a team skill): the editor again, as a new skill of yours filled in from it.
  const startFrom = async () => {
    const d = await api(`/api/skills/${encodeURIComponent(existing.id)}/draft`);
    openSkillEditor(null, { onSaved, draft: d });
  };
  const on = new Set(s.tools || []);
  const budget = existing?.budget || 100 * 1024;
  let emoji = s.emoji || '🧩';
  const budgetText = (text) => `Uses ${kb(bytesOf(text))} of the ${kb(budget)} a chat allows for your skills' instructions together.`;
  const m = modal({
    title: ro ? existing.title : existing ? `Edit ${existing.title}` : 'Add a skill', wide: true, className: `skill-editor${ro ? ' skill-readonly' : ''}`,
    sub: ro ? `${sharedByText(existing)} in your team library. You can use it here as it is; to change it, start your own version from it.`
      : draft && fromSkill?.source === 'team' ? `A copy of your team's skill "${fromTitle}". Change it to fit how you work; the team's skill stays as it is.`
      : draft ? `A copy of Lumen's built-in skill "${fromTitle}". Change it to fit how your team works; the built-in skill stays as it is.`
      : 'A skill is a set of instructions, with any files it needs, that you can switch on for an agent. Lumen follows it in every chat with that agent.',
    body: `<div class="skill-form">
      <h3 class="skill-section">About</h3>
      <div class="field"><label for="skTitle">Name</label><input class="input" id="skTitle" maxlength="80" value="${esc(s.title)}" placeholder="e.g. Our status report steps" ${off}></div>
      <div class="field"><label for="skDesc">Description</label><input class="input" id="skDesc" maxlength="300" value="${esc(s.description)}" placeholder="What it helps with, in one line" ${off}></div>
      <div class="field"><label>Icon</label><div class="emoji-grid" id="skEmojis">${[...new Set([emoji, ...EMOJI_CHOICES])].map((e) => `<button type="button" class="emoji-opt ${e === emoji ? 'active' : ''}" data-sk-emoji="${esc(e)}" ${off}>${esc(e)}</button>`).join('')}</div></div>
      <h3 class="skill-section">Instructions</h3>
      <div class="field"><div class="seg skill-seg" role="group" aria-label="Instructions view"><button type="button" class="active" data-sk-view="write">Write</button><button type="button" data-sk-view="preview">Preview</button></div>
        <textarea class="textarea" id="skBody" rows="12" placeholder="The steps, rules and format to follow. Write it like you'd brief a new colleague. Markdown headings and lists are fine." ${ro ? 'readonly' : ''}>${esc(s.body || '')}</textarea>
        <div class="md skill-preview" id="skPreview" hidden></div>
        ${ro ? '' : `<div class="help" id="skBudget">${budgetText(s.body)}</div>`}</div>
      <h3 class="skill-section">What it can use</h3>
      <div class="help">Lumen's own tools this skill switches on. Chats still decide whether files can be read or changed.</div>
      ${tools.length ? toolChecklist(tools, on, ro) : '<div class="help">The list of tools couldn\'t be loaded.</div>'}
      ${(s.dropped || []).length ? `<div class="help skill-dropped">Left out because Lumen doesn't have them: ${esc(s.dropped.join(', '))}.</div>` : ''}
      <div class="field"><label for="skExt">Join chats automatically when these file types are attached</label>
        <input class="input" id="skExt" value="${esc((s.fileTypes || []).join(', '))}" placeholder="${ro ? 'None' : 'e.g. .xlsx, .csv (leave empty for none)'}" ${off}>
        <label class="skill-confirm" id="skExtConfirmRow" ${(s.fileTypes || []).length ? '' : 'hidden'}><input type="checkbox" id="skExtConfirm" ${s.autoExtensions ? 'checked' : ''}> <span id="skExtSentence"></span></label></div>
      <h3 class="skill-section">Files</h3>
      <div id="skFiles">${filesHTML(current, draft)}</div>
    </div>`,
    leftAction: existing && !ro ? { label: 'Delete', icon: 'trash', danger: true, run: async () => {
      const ok = await new Promise((resolve) => modal({ title: `Delete ${existing.title}?`, sub: 'Agents that use it stop using it. The skill moves to Lumen\'s trash folder.', actions: [{ label: 'Cancel', run: () => resolve(false) }, { label: 'Delete', danger: true, run: () => resolve(true) }] }));
      if (!ok) return false;
      await api(`/api/skills/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
      await reloadSkills();
      toast('Skill deleted', 'trash');
      onSaved?.(null);
    } } : null,
    actions: ro ? [{ label: 'Close' }, { label: 'Start from this skill', icon: 'copy', grad: true, run: startFrom }] : [
      ...(existing ? [{ label: 'Download', icon: 'save', run: () => { downloadSkill(existing.id); return false; } }] : []),
      ...(existing && /^my-/.test(existing.id) && teamReady() ? [{ label: 'Share with my team', icon: 'users', run: () => { shareWithTeam('skills', existing); return false; } }] : []),
      { label: 'Cancel' },
      { label: existing ? 'Save changes' : 'Add skill', grad: true, run: async () => {
        const body = collect();
        if (!body.title) { toast('Give the skill a name', 'alert'); $('#skTitle', el).focus(); return false; }
        const saved = existing ? await api(`/api/skills/${encodeURIComponent(existing.id)}`, { method: 'PUT', body }) : await api('/api/skills', { method: 'POST', body });
        await reloadSkills();
        toast(existing ? 'Skill saved' : `${saved.title} is ready. Switch it on for an agent.`, 'spark');
        onSaved?.(saved);
      } },
    ],
  });
  const el = m.el;
  const exts = () => $('#skExt', el).value.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => (x.startsWith('.') ? x : `.${x}`));
  const updateExt = () => {
    const list = exts();
    $('#skExtConfirmRow', el).hidden = !list.length;
    $('#skExtSentence', el).textContent = `This skill will join any chat where you attach ${list.join(', ')} files.`;
  };
  updateExt();
  const collect = () => ({
    title: $('#skTitle', el).value.trim(), description: $('#skDesc', el).value.trim(), emoji, body: $('#skBody', el).value,
    tools: $$('[data-skill-tool]', el).filter((c) => c.checked).map((c) => c.dataset.skillTool),
    extensions: exts(), autoExtensions: !!$('#skExtConfirm', el)?.checked && exts().length > 0,
    // Hosts kept in SKILL.md (Release 3); a new skill has no Files yet, so none.
    network: $('#skNetwork', el) ? $('#skNetwork', el).value : ((current || draft)?.network || []),
    ...(draft ? { from: draft.from } : {}),
  });
  el.addEventListener('input', (e) => {
    if (e.target.id === 'skBody' && !ro) $('#skBudget', el).textContent = budgetText(e.target.value);
    if (e.target.id === 'skExt') updateExt();
  });
  // A team skill's file types: this person's own tick, saved at once (it joins their chats only).
  if (ro) {
    $('#skExtConfirm', el)?.addEventListener('change', async (e) => {
      const box = e.target;
      box.disabled = true;
      try {
        current = await api(`/api/skills/${encodeURIComponent(current.id)}/file-types`, { method: 'POST', body: { on: box.checked } });
        await reloadSkills();
        toast(box.checked ? `${current.title} will join chats where you attach ${current.fileTypes.join(', ')} files.` : `${current.title} won't join chats by file type.`, 'check');
      } catch (err) { box.checked = !box.checked; toast(err.message, 'alert'); }
      box.disabled = false;
    });
  }
  // The Programs part of Files: whether this skill may run them (asked again after each change to its files).
  async function loadPrograms() {
    const box = $('#skPrograms', el);
    if (!box || !current?.id || !(current.scripts || []).length) { if (box) box.innerHTML = ''; return; }
    try { box.innerHTML = programsHTML(await api(`/api/skills/${encodeURIComponent(current.id)}/programs`)); }
    catch (err) { box.innerHTML = `<div class="help">${esc(err.message)}</div>`; }
  }
  const showFiles = () => { $('#skFiles', el).innerHTML = filesHTML(current); loadPrograms(); };
  loadPrograms();
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-sk-emoji],[data-sk-view],[data-add-skill-file],[data-remove-skill-file],[data-view-skill-file],[data-sk-allow],[data-sk-disallow]'); if (!t) return;
    if (t.dataset.viewSkillFile !== undefined) {
      const view = $('#skScriptView', el);
      if (!view.hidden && view.dataset.file === t.dataset.viewSkillFile) { view.hidden = true; return; }
      try {
        const r = await api(`/api/skills/${encodeURIComponent(current.id)}/files?path=${encodeURIComponent(t.dataset.viewSkillFile)}`);
        view.textContent = r.tooLarge ? 'This file is too large to show here.' : r.binary ? 'This file isn\'t text.' : r.text || '(empty)';
        view.dataset.file = t.dataset.viewSkillFile; view.hidden = false;
      } catch (err) { toast(err.message, 'alert'); }
      return;
    }
    if (t.dataset.skAllow !== undefined || t.dataset.skDisallow !== undefined) {
      t.disabled = true;
      try { $('#skPrograms', el).innerHTML = programsHTML(await api(`/api/skills/${encodeURIComponent(current.id)}/programs`, { method: t.dataset.skAllow !== undefined ? 'POST' : 'DELETE' })); }
      catch (err) { toast(err.message, 'alert'); t.disabled = false; }
      return;
    }
    if (t.dataset.skEmoji) { emoji = t.dataset.skEmoji; $$('[data-sk-emoji]', el).forEach((b) => b.classList.toggle('active', b === t)); }
    else if (t.dataset.skView) {
      const preview = t.dataset.skView === 'preview';
      $$('[data-sk-view]', el).forEach((b) => b.classList.toggle('active', b === t));
      $('#skBody', el).hidden = preview; $('#skPreview', el).hidden = !preview;
      if (preview) $('#skPreview', el).innerHTML = md($('#skBody', el).value || '_Nothing written yet._');
    } else if (t.dataset.addSkillFile) {
      const input = $('#skFileInput', el);
      input.onchange = async () => {
        const f = input.files[0]; input.value = '';
        if (!f) return;
        try {
          const r = await api(`/api/skills/${encodeURIComponent(current.id)}/files?kind=${t.dataset.addSkillFile}&name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
          current = r.skill; showFiles();
          await reloadSkills();
          toast(`Added ${f.name}`, 'check');
        } catch (err) { toast(err.message, 'alert'); }
      };
      input.click();
    } else if (t.dataset.removeSkillFile) {
      try {
        const r = await api(`/api/skills/${encodeURIComponent(current.id)}/files?path=${encodeURIComponent(t.dataset.removeSkillFile)}`, { method: 'DELETE' });
        current = r.skill; showFiles();
        await reloadSkills();
      } catch (err) { toast(err.message, 'alert'); }
    }
  });
  // The name box takes the cursor once the dialog is up, unless the person has already clicked into a box of it.
  if (!ro) setTimeout(() => { if (!fieldHasFocus(el)) $('#skTitle', el)?.focus(); }, 60);
  return m;
}

async function downloadSkill(id) {
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(id)}/export`);
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Request failed (${res.status})`); }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${id}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) { toast(e.message, 'alert'); }
}

/** Upload a SKILL.md or a .zip of a skill folder. Opens the editor on the new skill, so file types can be confirmed. */
function uploadSkill({ onSaved } = {}) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.zip,.md'; input.hidden = true;
  document.body.appendChild(input);
  input.onchange = async () => {
    const f = input.files[0]; input.remove();
    if (!f) return;
    try {
      const s = await api(`/api/skills/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': /\.zip$/i.test(f.name) ? 'application/zip' : 'text/markdown' }, body: f });
      await reloadSkills();
      const notes = [`Added ${s.title}.`];
      if ((s.dropped || []).length) notes.push(`Left out tools Lumen doesn't have: ${s.dropped.join(', ')}.`);
      if ((s.scripts || []).length) notes.push(`It has ${s.scripts.length === 1 ? 'a program' : `${s.scripts.length} programs`}: look at ${s.scripts.length === 1 ? 'it' : 'them'} under Files before you allow ${s.scripts.length === 1 ? 'it' : 'them'} to run.`);
      toast(notes.join(' '), 'check', { ms: 7000 });
      onSaved?.(s);
      openSkillEditor(S.skills.find((x) => x.id === s.id) || s, { onSaved });
    } catch (e) { toast(e.message, 'alert', { ms: 7000 }); }
  };
  input.click();
}

/**
 * Start from a built-in skill: pick one, then the editor opens with a copy of it to change. Built-in skills a skill of
 * yours can't copy (Lumen's guide, Microsoft 365) aren't listed. `onSaved` as for openSkillEditor.
 */
function pickBuiltinSkill({ onSaved } = {}) {
  const list = S.skills.filter((s) => s.source === 'builtin' && s.copyable);
  const m = modal({
    title: 'Start from a built-in skill', className: 'skills-list-modal',
    sub: 'Pick one to copy. You get your own version to change; the built-in skill stays as it is.',
    body: `<div class="option-cards skill-list" id="builtinSkills">${list.map((s) => `<button type="button" class="option-card compact skill-row" data-copy-skill="${esc(s.id)}" title="${esc(s.description || '')}">
      <span class="oc-icon">${esc(s.emoji)}</span><span class="oc-text"><span class="oc-title">${esc(s.title)}</span><span class="oc-desc">${esc(s.description || '')}</span></span>${icon('copy')}</button>`).join('') || '<div class="help">There are no built-in skills to start from.</div>'}</div>`,
    actions: [{ label: 'Cancel' }],
  });
  m.el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-copy-skill]'); if (!t || t.disabled) return;
    t.disabled = true;
    try {
      const draft = await api(`/api/skills/${encodeURIComponent(t.dataset.copySkill)}/draft`);
      m.close();
      openSkillEditor(null, { onSaved, draft });
    } catch (err) { toast(err.message, 'alert'); t.disabled = false; }
  });
  return m;
}

/** Agents › Your skills: the skills you added, with Add a skill and Upload a skill; then From your team (read-only). */
function openSkillsList() {
  const row = (s, glyph) => `<button type="button" class="option-card compact skill-row" data-edit-skill="${esc(s.id)}" title="${esc(s.description || '')}">
      <span class="oc-icon">${esc(s.emoji)}</span><span class="oc-text"><span class="oc-title">${esc(s.title)} ${skillOriginChip(s)}</span><span class="oc-desc">${esc(s.description || '')}</span>${skillSharedBy(s)}</span>${icon(glyph)}</button>`;
  const rows = () => mine().map((s) => row(s, 'pen')).join('')
    || '<div class="help">You haven\'t added any skills yet. A skill holds your team\'s steps, checklists and templates, so you don\'t paste them into every chat.</div>';
  const teamRows = () => (teams().length ? `<h3 class="skill-section">From your team</h3>
    <div class="help">Skills shared in your team library. Open one to see it, or to start your own version from it.</div>
    <div class="option-cards skill-list" id="teamSkills">${teams().map((s) => row(s, 'users')).join('')}</div>` : '');
  const m = modal({
    title: 'Your skills', sub: 'Skills you wrote, copied or uploaded. Switch one on for an agent under Capabilities.', wide: false, className: 'skills-list-modal',
    body: `<div class="option-cards skill-list" id="mySkills">${rows()}</div><div id="teamSkillsPart">${teamRows()}</div>`,
    actions: [{ label: 'Upload a skill', icon: 'upload', run: () => { uploadSkill({ onSaved: refresh }); return false; } },
      { label: 'Start from a built-in skill', icon: 'copy', run: () => { pickBuiltinSkill({ onSaved: refresh }); return false; } }, { label: 'Add a skill', grad: true, icon: 'plus', run: () => { openSkillEditor(null, { onSaved: refresh }); return false; } }],
  });
  function refresh() { const list = $('#mySkills', m.el); if (list) list.innerHTML = rows(); const part = $('#teamSkillsPart', m.el); if (part) part.innerHTML = teamRows(); }
  m.el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-edit-skill]'); if (!t) return;
    openSkillEditor(S.skills.find((s) => s.id === t.dataset.editSkill), { onSaved: refresh });
  });
  return m;
}

export { openSkillEditor, openSkillsList, pickBuiltinSkill, reloadSkills, skillOriginChip, skillSharedBy, uploadSkill };
