// Lumen front-end: Settings dialog.
import { icon } from './icons.js';
import { $, $$, api, esc, toast } from './utils.js';
import { ACCESS, S, provider } from './state.js';
import { applyTheme, openShortcuts, renderUser, saveSettings } from './main.js';
import { go } from './router.js';
import { modal } from './modal.js';
import { openOnboarding } from './onboarding.js';
import { rerenderCurrent } from './chat-actions.js';
import { otherFoldersList, pickFolder } from './folder.js';
import { engineCards, useEngineList } from './engine-card.js';
import { adoReady, openAdoSettings, openWorkiqSettings } from './connections.js';
import { backupFieldHTML, bindBackup, noteAfterReload } from './backup.js';
import { bindTeamLibrary, teamFieldHTML } from './team-library.js';
import { bindBriefing, briefingFieldHTML } from './briefing-settings.js';
import { askToNotify } from './notify.js';

useEngineList(() => S.providers);
const providerCards = (selected) => engineCards(S.providers, selected);

function foundryTag() {
  const f = (S.providers || []).find((p) => p.id === 'foundry');
  if (!f) return '';
  return f.available ? '<span class="status-tag ok"><i class="dot ok" style="box-shadow:none"></i>Ready</span>' : `<span class="status-tag bad" title="${esc(f.message || '')}">Not set up</span>`;
}

function openSettings(focus) {
  const s = { ...S.settings };
  const m = modal({
    title: 'Settings', sub: 'Make Lumen work the way you like.', wide: false,
    body: `
      <div class="field"><label for="sName">Your name</label><input class="input" id="sName" value="${esc(s.userName || '')}" placeholder="What should Lumen call you?"></div>
      <div class="field" id="engineField"><label style="display:flex;align-items:center;justify-content:space-between">AI engine <button class="link" id="refreshEngines" style="font-weight:500">${icon('refresh')} Check again</button></label>
        <div class="option-cards" id="providerCards">${providerCards(s.providerId)}</div>
        <div class="help">Lumen uses an AI tool installed on this computer. Choose the one to use by default.</div></div>
      <div class="field" id="connectionsField"><label>Connections</label><div class="option-cards">
        <button type="button" class="option-card" id="sAdo"><span class="oc-icon">🔷</span><span class="oc-text"><span class="oc-title">Azure DevOps ${adoReady() ? `<span class="status-tag ok"><i class="dot ok" style="box-shadow:none"></i>Connected</span>` : '<span class="status-tag">Not set up</span>'}</span>
          <span class="oc-desc">${adoReady() ? esc(`${S.settings.ado.project}${S.settings.ado.team ? ` · ${S.settings.ado.team}` : ''} · ${S.settings.ado.orgUrl.replace(/^https:\/\//, '')}`) : 'Search and update work items and wiki pages. Every change waits for your approval.'}</span></span></button>
        <button type="button" class="option-card" id="sWorkiq"><span class="oc-icon">🟦</span><span class="oc-text"><span class="oc-title">SharePoint &amp; Microsoft 365 ${S.settings.workiq?.enabled ? `<span class="status-tag ok"><i class="dot ok" style="box-shadow:none"></i>On</span>` : '<span class="status-tag">Off</span>'}</span>
          <span class="oc-desc">Find and read documents on SharePoint, plus your email, meetings and Teams. Read only.</span></span></button></div></div>
      <div class="field" id="foundryField"><label for="sFoundry">Microsoft Foundry project <span class="muted" style="font-weight:400">(for the Contoso agents)</span> ${foundryTag()}</label>
        <input class="input" id="sFoundry" value="${esc(s.foundry?.endpoint || '')}" placeholder="https://<name>.services.ai.azure.com/api/projects/<project>" spellcheck="false">
        <div class="help">The Contoso agents run in this Foundry project. Lumen signs in with your Azure account (run "az login" once on this computer).</div></div>
      <div class="field"><label>Default file access</label><div class="seg" id="sAccess">${Object.entries(ACCESS).map(([k, v]) => `<button data-v="${k}" class="${s.access === k ? 'active' : ''}">${v.emoji} ${esc(v.label)}</button>`).join('')}</div></div>
      <div class="field"><label>Web</label><button type="button" class="option-card skill-toggle ${s.web !== false ? 'active' : ''}" id="sWeb"><span class="oc-icon">🌐</span><span class="oc-text"><span class="oc-title">Let Lumen use the web</span><span class="oc-desc">Turn off to stop Lumen searching or reading web pages. A chat can still turn it back on. Your messages still go to your AI engine, and connections you have set up, such as Azure DevOps and Microsoft 365, keep working. Microsoft Foundry agents follow their Foundry project.</span></span><span class="switch"></span></button></div>
      <div class="field"><label>Default notebook (project folder)</label><div class="row" style="align-items:center"><input class="input" id="sFolder" value="${esc(s.workspace)}" readonly style="flex:1"><button class="btn soft" id="sFolderBtn" style="flex:0 0 auto">${icon('folder')}Change</button></div><div class="help">Your notebook: where Lumen reads and saves documents unless a chat uses a different folder. Keep it in OneDrive so Microsoft 365 Copilot can find the same files later.</div></div>
      <div class="field"><label>Other folders Lumen can use</label><div class="of-list" id="sOtherFolders"></div><button type="button" class="btn soft sm" id="sOtherAdd">${icon('plus')}Add a folder</button><div class="help">Every chat can use these folders besides its project folder, with the chat's access. A chat can add its own from its folder menu. Changes here are saved at once.</div></div>
      ${teamFieldHTML()}
      <div class="field"><label>Notifications</label><button type="button" class="option-card skill-toggle ${s.notifyWhenReady ? 'active' : ''}" id="sNotify"><span class="oc-icon">🔔</span><span class="oc-text"><span class="oc-title">Tell me when a reply is ready</span><span class="oc-desc">Shows a notification on your computer when a reply finishes while Lumen is not the tab in front. It names the chat, never the reply. Your browser asks you to allow it the first time.</span></span><span class="switch"></span></button></div>
      <div class="field"><label>Appearance</label><div class="seg" id="sTheme">${[['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button data-v="${k}" class="${(s.theme || 'system') === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
      ${briefingFieldHTML()}
      <details class="advanced"><summary>${icon('settings')} Advanced</summary>
        <div class="field"><label>Reply details</label><button type="button" class="option-card skill-toggle ${s.showCost ? 'active' : ''}" id="sShowCost"><span class="oc-icon">💲</span><span class="oc-text"><span class="oc-title">Show the cost of each reply</span><span class="oc-desc">When the AI engine reports it. Leave off if you're on a subscription.</span></span><span class="switch"></span></button></div>
        ${backupFieldHTML(icon)}
        <div class="field"><label>Reset built-in content</label><div class="help" style="margin:0 0 8px">Puts the built-in agents, guided tasks and prompts back to how they ship. The ones you created and your chats are kept.</div><button class="btn soft sm" id="sReset">${icon('refresh')}Restore defaults</button></div>
      </details>
      <div class="field"><button type="button" class="link" id="sWelcome">Show the welcome again</button><div class="help">Walk through your name, AI engine and notebook folder once more.</div></div>`,
    leftAction: { label: 'Keyboard shortcuts', icon: 'keyboard', run: () => { openShortcuts(); return false; } },
    actions: [{ label: 'Close' }, { label: 'Save', primary: true, run: async (el) => {
      const briefing = readBriefing(); // first: a half-filled pronunciation row stops the save with a plain message
      await saveSettings({ briefing, foundry: { endpoint: $('#sFoundry', el).value.trim() }, userName: $('#sName', el).value.trim(), providerId: s.providerId, access: s.access, workspace: s.workspace, theme: s.theme, showCost: !!s.showCost, notifyWhenReady: !!s.notifyWhenReady, web: s.web !== false, model: s.providerId !== S.settings.providerId ? 'default' : S.settings.model });
      applyTheme(s.theme); rerenderCurrent(); toast('Settings saved');
    } }],
  });
  const el = m.el;
  const seg = (id, key, after) => $(`#${id}`, el).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; s[key] = b.dataset.v; $$(`#${id} button`, el).forEach((x) => x.classList.toggle('active', x === b)); after?.(); });
  seg('sAccess', 'access'); seg('sTheme', 'theme', () => applyTheme(s.theme));
  $('#sWeb', el).addEventListener('click', (e) => { s.web = s.web === false; e.currentTarget.classList.toggle('active', s.web !== false); });
  $('#sShowCost', el).addEventListener('click', (e) => { s.showCost = !s.showCost; e.currentTarget.classList.toggle('active', s.showCost); });
  // Turning it on asks the browser for permission (only then, never while it is off). If the browser says no, it stays off.
  $('#sNotify', el).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (s.notifyWhenReady) { s.notifyWhenReady = false; btn.classList.remove('active'); return; }
    const ok = await askToNotify();
    s.notifyWhenReady = ok; btn.classList.toggle('active', ok);
    if (!ok) toast(typeof Notification === 'undefined' ? "This browser can't show notifications." : 'Your browser is not allowing notifications from Lumen. Allow them in the browser\'s site settings, then try again.', 'alert');
  });
  $('#sWelcome', el).addEventListener('click', () => { m.close(); openOnboarding({ again: true }); });
  $('#sAdo', el).addEventListener('click', () => { m.close(); openAdoSettings(); });
  $('#sWorkiq', el).addEventListener('click', () => { m.close(); openWorkiqSettings(s.providerId); });
  $('#providerCards', el).addEventListener('click', (e) => { const b = e.target.closest('[data-provider]'); if (!b) return; s.providerId = b.dataset.provider; $('#providerCards', el).innerHTML = providerCards(s.providerId); });
  const onEngines = () => { if (!el.isConnected) { document.removeEventListener('lumen:engines', onEngines); return; } const cards = $('#providerCards', el); if (cards) cards.innerHTML = providerCards(s.providerId); }; // the check ended while Settings was open
  document.addEventListener('lumen:engines', onEngines);
  $('#refreshEngines', el).addEventListener('click', async () => {
    $('#providerCards', el).style.opacity = .5;
    try { const st = await api('/api/status?refresh=1'); S.providers = st.providers; $('#providerCards', el).innerHTML = providerCards(s.providerId); renderUser(); }
    catch (e) { toast(e.message, 'alert'); }
    finally { $('#providerCards', el).style.opacity = 1; }
  });
  const otherFolders = otherFoldersList($('#sOtherFolders', el), null, { addButton: () => $('#sOtherAdd', el) });
  $('#sOtherAdd', el).addEventListener('click', () => otherFolders.add());
  $('#sFolderBtn', el).addEventListener('click', async () => { const p = await pickFolder(s.workspace); if (p) { s.workspace = p; $('#sFolder', el).value = p; } });
  bindBackup(el);
  bindTeamLibrary(el);
  const readBriefing = bindBriefing(el);
  // Restore defaults (intent 81): built-ins go back and deleted ones return; the user's own are kept unless ticked.
  // A backup of what is here is saved first (intent 79); the note after the reload says where.
  $('#sReset', el).addEventListener('click', () => modal({
    title: 'Restore defaults?', sub: 'Built-in agents, guided tasks and prompts go back to how they ship, and built-ins you deleted come back. Your changes to them are lost. Ones you created are kept. Workflows and chats are not affected.',
    body: '<label class="schedule-permission"><input type="checkbox" id="resetRemoveMine"> Also remove the ones I created</label><p class="help" id="resetBackupNote">A backup is saved first. You can bring it back with Restore from a backup.</p>',
    actions: [{ label: 'Cancel' }, { label: 'Restore', danger: true, run: async (dlg) => {
      const r = await api('/api/reset', { method: 'POST', body: { removeMine: $('#resetRemoveMine', dlg).checked } });
      noteAfterReload(`Defaults restored. A backup of what was here is saved as ${r.backup}.`);
      location.reload();
    } }],
  }));
  if (focus === 'engine') setTimeout(() => $('#engineField', el).scrollIntoView({ block: 'center' }), 50);
  if (focus === 'team') setTimeout(() => $('#teamField', el).scrollIntoView({ block: 'center' }), 50);
  if (focus === 'foundry') setTimeout(() => { $('#foundryField', el).scrollIntoView({ block: 'center' }); $('#sFoundry', el).focus(); }, 50);
}

export { openSettings, providerCards };
