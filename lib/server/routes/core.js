// Lumen server: Status, skills, sample install, reset, settings and insights.
const fs = require('fs');
const path = require('path');
const os = require('os');
const store = require('../../store');
const registry = require('../../../providers');
const skills = require('../../skills');
const { UPLOAD_LIMIT, json, send } = require('../http-util');
const { cleanAccess, cleanFolders, resolveWorkspace, workspaceProblem } = require('../workspace');
const { installDemo } = require('../exports');
const { insights } = require('../insights');
const state = require('../state');
const builtinUpdates = require('../../builtin-updates');
const retiredAgents = require('../../retired-agents');
const backup = require('../../backup');
const teamLibrary = require('../../team-library');

// Settings > Video briefings: { voice, say } as tools/briefing/deck.js reads it. voice null is "Automatic"; say is the
// person's pronunciation list, { written: spoken }, added to the built-in one (tools/briefing/say.js).
const MAX_SAY = 200;
const oneLine = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
function cleanBriefing(b) {
  if (b == null) return { briefing: { voice: null, say: {} } };
  if (typeof b !== 'object' || Array.isArray(b)) return { error: 'The video briefing settings must be an object.' };
  if (b.voice != null && typeof b.voice !== 'string') return { error: 'Choose a voice for video briefings.' };
  if (b.say != null && (typeof b.say !== 'object' || Array.isArray(b.say))) return { error: 'The pronunciation list must be pairs of written and spoken words.' };
  const say = {};
  for (const [k, v] of Object.entries(b.say || {})) {
    const written = oneLine(k, 60);
    if (!written || written === '__proto__') continue;
    const spoken = typeof v === 'string' ? oneLine(v, 120) : '';
    if (!spoken) return { error: `Say how “${written}” should be spoken, or remove that row.` };
    say[written] = spoken;
  }
  if (Object.keys(say).length > MAX_SAY) return { error: `The pronunciation list can have up to ${MAX_SAY} words.` };
  return { briefing: { voice: oneLine(b.voice, 200) || null, say } };
}

// Every retired id the store no longer has, with the old name and the agent it resolves to now.
const retiredMap = () => Object.fromEntries(Object.keys(retiredAgents.RETIRED).map((id) => [id, retiredAgents.retiredInfo(id, store)]).filter(([, v]) => v));

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  if (resource === 'status' && m === 'GET') {
    const s = store.settings.get();
    // ?fast=1 answers at once with whatever engine list is known (null if none yet); the page then asks for the full check.
    const providers = url.searchParams.has('fast') ? registry.cached() : await registry.status(url.searchParams.has('refresh'));
    if (url.searchParams.has('fast')) registry.status().catch(() => {}); // starts a check behind if none is running or the list is old
    return send(res, 200, { providers, settings: { ...s, workspace: await resolveWorkspace(s.workspace) }, platform: process.platform, user: os.userInfo().username, limits: { uploadBytes: UPLOAD_LIMIT }, ...(state.builtinsUpdated ? { builtinsUpdated: state.builtinsUpdated } : {}),
      // Retired built-in agents (intent 101): the old id -> { name, to } for chats, workflows and prompts that still name
      // one, and the changed copies kept as the person's own that the Agents page hasn't said so about yet.
      retiredAgents: retiredMap(), retiredNotice: retiredAgents.notice(store) });
  }
  if (resource === 'retired-notice' && m === 'DELETE') { retiredAgents.clearNotice(store); return send(res, 200, { ok: true }); }
  if (resource === 'skills' && m === 'GET') return send(res, 200, skills.all().map(({ body, raw, file, ...rest }) => rest));

  if (resource === 'demo' && rid === 'install' && m === 'POST') {
    const pack = (await json(req)).pack || 'crm';
    let target;
    try { target = await installDemo(pack); } catch (e) { return send(res, 400, { error: e.message }); }
    const cur = store.settings.get();
    // Remember where the user was so "Leave sample" can take them back (switching between samples keeps the original).
    const prev = cur.workspace === cur.demoInstalled ? cur.demoPrevWorkspace || '' : cur.workspace || '';
    store.settings.set({ workspace: target, demoInstalled: target, demoPack: pack, demoPrevWorkspace: prev });
    return send(res, 200, { path: target, pack, files: fs.readdirSync(target).filter((f) => !f.startsWith('.')) });
  }
  // Restore defaults: built-ins back to how they ship (deleted ones return); the user's own items are kept unless
  // removeMine is true. Workflows are not touched. The fingerprints of the restored built-ins are then recorded.
  // A backup of what is here is saved first (data/backups/before-reset-<time>.zip, intent 79); without it nothing changes.
  if (resource === 'reset' && m === 'POST') {
    const removeMine = (await json(req)).removeMine === true;
    let saved;
    try { saved = await backup.autoBackup('before-reset'); } catch (e) { console.error(e); return send(res, 500, { error: `Lumen couldn't save a backup first, so nothing was changed. (${e.message})` }); }
    for (const col of [store.assistants, store.recipes, store.prompts]) col.reset({ removeMine });
    builtinUpdates.sync(store);
    return send(res, 200, { ok: true, backup: saved });
  }
  if (resource === 'settings' && m === 'PUT') {
    const patch = await json(req);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return send(res, 400, { error: 'Settings must be an object.' });
    delete patch.ado; delete patch.workiq; delete patch.demoInstalled; // connections are validated by /api/connections/*
    if ('access' in patch) patch.access = cleanAccess(patch.access);
    if ('web' in patch && typeof patch.web !== 'boolean') return send(res, 400, { error: 'Choose whether Lumen may use the web.' });
    if ('notifyWhenReady' in patch && typeof patch.notifyWhenReady !== 'boolean') return send(res, 400, { error: 'Choose whether Lumen tells you when a reply is ready.' });
    if ('providerId' in patch && !registry.get(patch.providerId)) return send(res, 400, { error: `Unknown provider ${patch.providerId}` });
    if ('model' in patch && typeof patch.model !== 'string') return send(res, 400, { error: 'Choose a response mode.' });
    if ('userName' in patch) patch.userName = String(patch.userName || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
    if ('workspace' in patch && patch.workspace) { const problem = await workspaceProblem(patch.workspace); if (problem) return send(res, 400, { error: problem }); }
    if ('extraFolders' in patch) { // other folders every chat can use
      const cur = store.settings.get();
      const r = await cleanFolders(patch.extraFolders, { previous: cur.extraFolders || [], workspace: patch.workspace || cur.workspace, forSettings: true });
      if (r.error) return send(res, 400, { error: r.error });
      patch.extraFolders = r.folders;
    }
    if ('foundry' in patch) { // Microsoft Foundry project address for the Contoso agents
      const endpoint = String(patch.foundry?.endpoint || '').trim();
      if (endpoint && !require('../../foundry/client').validEndpoint(endpoint)) return send(res, 400, { error: 'Enter the Microsoft Foundry project address, like https://<name>.services.ai.azure.com/api/projects/<project>.' });
      patch.foundry = { endpoint };
    }
    if ('teamLibrary' in patch) { // the shared team library folder (intent 80); '' (or null) means none
      if (patch.teamLibrary != null && typeof patch.teamLibrary !== 'string') return send(res, 400, { error: 'Choose a folder for the team library.' });
      const folder = String(patch.teamLibrary || '').trim();
      const unchanged = folder && folder === String(store.settings.get().teamLibrary || ''); // saved before: kept even while it can't be reached
      if (folder && !unchanged) { const problem = await teamLibrary.folderProblem(folder); if (problem) return send(res, 400, { error: problem }); }
      patch.teamLibrary = folder ? path.resolve(folder) : '';
    }
    if ('briefing' in patch) { const r = cleanBriefing(patch.briefing); if (r.error) return send(res, 400, { error: r.error }); patch.briefing = r.briefing; }
    if ('providerId' in patch && registry.get(patch.providerId)?.agentOnly) return send(res, 400, { error: 'Microsoft Foundry runs only the Contoso agents; choose another engine for everyday chats.' });
    const before = store.settings.get().teamLibrary || '';
    const saved = store.settings.set(patch);
    if ((saved.teamLibrary || '') !== before) teamLibrary.refresh().catch(() => {}); // read the new folder in the background
    return send(res, 200, saved);
  }

  if (resource === 'insights' && m === 'GET') return send(res, 200, insights());
};
