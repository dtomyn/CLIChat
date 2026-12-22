// Lumen server: Agents (assistants), guided tasks (recipes) and quick prompts (prompts).
const store = require('../../store');
const skills = require('../../skills');
const copilotExport = require('../../copilot-export');
const { json, send } = require('../http-util');
const { draftAssistant, exportAssistant, exportEngineeringPacks } = require('../exports');
const { resolveWorkspace } = require('../workspace');
const builtinUpdates = require('../../builtin-updates');
const teamLibrary = require('../../team-library');
const { cleanItem } = require('../../clean-item');

const SHARED_READ_ONLY = "Shared items can't be changed here. Make your own copy first.";

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  // The team library (intent 80): what Settings shows, Refresh, and Share with my team.
  if (resource === 'team-library') {
    if (m === 'GET' && !rid) return send(res, 200, teamLibrary.status());
    if (m === 'POST' && rid === 'refresh') return send(res, 200, await teamLibrary.refresh());
    if (m === 'POST' && rid === 'share') {
      const { kind, id, replace, skills: chosen } = await json(req);
      if (kind === 'skills') { // a skill of yours: its whole folder (lib/team-skills.js)
        const r = await require('../../team-skills').shareSkill(id, { replace: replace === true });
        return r.ok ? send(res, 200, r) : send(res, r.status, r.exists ? { exists: r.exists } : { error: r.error });
      }
      const col = ['assistants', 'recipes', 'prompts'].includes(kind) ? store[kind] : null;
      if (!col) return send(res, 400, { error: 'Choose an agent, guided task, prompt or skill to share.' });
      const item = typeof id === 'string' && !teamLibrary.isShared(id) ? col.get(id) : null;
      if (!item) return send(res, teamLibrary.isShared(id) ? 400 : 404, { error: teamLibrary.isShared(id) ? 'That item is already in the team library.' : 'Not found' });
      const r = await teamLibrary.share(kind, item, { replace: replace === true, skills: Array.isArray(chosen) ? chosen : [] });
      return r.ok ? send(res, 200, r) : send(res, r.status, r.exists ? { exists: r.exists } : { error: r.error });
    }
  }
  if (resource === 'assistants' || resource === 'recipes' || resource === 'prompts') {
    const col = store[resource];
    if (m === 'GET' && !rid) {
      const list = builtinUpdates.annotate(store, resource, col.all()); // customized / updateAvailable, from the saved items
      // Then the team library's, from its last good read (marked shared, ids starting "team-"; never waits for the folder).
      return send(res, 200, [...(resource === 'assistants' ? require('../../builtin-agents').withCategory(list) : list), ...teamLibrary.items(resource)]);
    }
    // Shared items are read-only here: they can be used, pinned and copied, not changed or deleted.
    if (teamLibrary.isShared(rid) && (m === 'PUT' || m === 'DELETE')) return send(res, 400, { error: SHARED_READ_ONLY });
    // A changed built-in (intent 81): GET compares the user's copy with the shipped one; POST { action: 'take' | 'keep' |
    // 'restore' } uses the new version (keeping theirs as "<name> (my version)"), keeps theirs, or restores the original.
    if (action === 'builtin' && rid) {
      if (m === 'GET') {
        const titles = new Map(skills.all().map((s) => [s.id, s.title]));
        const r = builtinUpdates.compare(store, resource, rid, (id) => titles.get(id) || id);
        return r ? send(res, 200, r) : send(res, 404, { error: 'Not found' });
      }
      if (m === 'POST') {
        const r = builtinUpdates.decide(store, resource, rid, (await json(req)).action);
        return r.ok ? send(res, 200, r) : send(res, r.status, { error: r.error });
      }
    }
    if (resource === 'assistants' && rid === 'draft' && m === 'POST') {
      const { description } = await json(req); // outside the try: a bad request is answered as such (server.js), not as 500
      try { return send(res, 200, await draftAssistant(description || '')); } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (resource === 'assistants' && action === 'export' && m === 'POST') {
      const a = col.get(rid); if (!a) return send(res, 404, { error: 'Not found' });
      return send(res, 200, await exportAssistant(a, (await json(req)).workspace));
    }
    // Engineering skill packs: the developer, test automation and pipeline agents with their skills, into a repo folder.
    if (resource === 'assistants' && rid === 'export-engineering' && m === 'POST') {
      const { folder } = await json(req);
      try { return send(res, 200, exportEngineeringPacks(folder)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // Export to Microsoft 365 Copilot: one agent (/assistants/:id/export-copilot), all agents (/assistants/export-copilot)
    // or every prompt (/recipes/export-copilot). Files land in "<project folder>/Microsoft 365 Copilot".
    if (m === 'POST' && (rid === 'export-copilot' || action === 'export-copilot')) {
      const body = await json(req);
      const ws = await resolveWorkspace(body.workspace);
      try {
        if (resource === 'recipes' || resource === 'prompts') return send(res, 200, copilotExport.exportPrompts(store.recipes.all(), store.assistants.all(), ws, store.prompts.all()));
        const list = rid === 'export-copilot' ? col.all().filter((a) => a.id !== 'lumen') : [col.get(rid)].filter(Boolean);
        if (!list.length) return send(res, 404, { error: 'Not found' });
        return send(res, 200, await copilotExport.exportAgents(list, ws, skills.builtins())); // the person's own skills aren't exported yet (plan 32, Later)
      } catch (e) { return send(res, 500, { error: `Couldn't export: ${e.message}` }); }
    }
    // Who shared an item and when are written only into the team library (Share with my team), never saved here.
    if (m === 'POST' && !rid) {
      const item = cleanItem(await json(req)); if (!item) return send(res, 400, { error: 'Invalid item.' });
      if (teamLibrary.isShared(item.id)) return send(res, 400, { error: SHARED_READ_ONLY });
      delete item.builtin; delete item.sharedBy; delete item.sharedAt; return send(res, 200, col.upsert(item));
    }
    if (m === 'PUT' && rid) { const item = cleanItem({ ...(await json(req)), id: rid }); if (!item) return send(res, 400, { error: 'Invalid item.' }); delete item.sharedBy; delete item.sharedAt; return send(res, 200, col.upsert(item)); }
    if (m === 'DELETE' && rid) { col.remove(rid); return send(res, 200, { ok: true }); }
  }
};
