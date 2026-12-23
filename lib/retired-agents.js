// Retired built-in agents (plan 32, intent 102). When Lumen stops shipping an agent because another one now does its
// work (kind "merged") or its starters became prompts (kind "prompt"), defaults/retired-agents.json maps the old id to
// the agent that takes over: { "<old id>": { to, since, kind, name, category } }, `name` being the old agent's name for
// notices and `category` the one it shipped with.
//
//   resolveAgentId(id, store)  the agent a stored id means now: the id itself while the store has it (a copy the user
//                              kept, D3), else the alias followed at most 3 steps, else 'lumen'. Stored chats, workflows,
//                              schedules and prompts are never rewritten; every lookup goes through this.
//   retire(store)              once at start-up, after builtin-updates.sync: a saved copy of a retired built-in the user
//                              never changed is removed (and remembered as removed); a changed one becomes the user's own
//                              agent (builtin: false, under My agents) and is listed for a one-time notice.
//   notice(store) / clearNotice(store)   the copies kept, for that notice, and dismissing it.
const fs = require('fs');
const path = require('path');
const { fingerprint } = require('./builtin-updates');
const { MINE } = require('./builtin-agents');

const FILE = path.join(__dirname, '..', 'defaults', 'retired-agents.json');
const RETIRED = (() => { try { const v = JSON.parse(fs.readFileSync(FILE, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } })();
const MAX_STEPS = 3;

// `where` is the store, or a function telling whether an agent id exists (the chat lookup includes the team library's).
const existsIn = (where) => (typeof where === 'function' ? (id) => !!where(id) : (id) => !!where?.assistants?.get(id));

function resolveAgentId(id, where, map = RETIRED) {
  const has = existsIn(where);
  if (typeof id !== 'string' || !id) return 'lumen';
  if (has(id)) return id;
  let at = id;
  for (let step = 0; step < MAX_STEPS; step++) {
    const next = Object.hasOwn(map, at) ? map[at]?.to : null;
    if (typeof next !== 'string' || !next) return 'lumen';
    if (has(next)) return next;
    at = next;
  }
  return 'lumen';
}

/**
 * The agent a stored id means now, or undefined for an id that is neither an agent here nor a retired one (for checks
 * that need an agent, such as workflow stages: a deleted or mistyped agent must not quietly become Lumen).
 */
const agentFor = (id, store) => (typeof id !== 'string' || !id ? undefined
  : store.assistants.get(id) || (Object.hasOwn(RETIRED, id) ? store.assistants.get(resolveAgentId(id, store)) : undefined));

/** { name, to } for a retired id (to = the agent it resolves to now), else null. */
function retiredInfo(id, store, map = RETIRED) {
  if (!Object.hasOwn(map, id) || store.assistants.get(id)) return null;
  return { name: map[id].name || id, to: resolveAgentId(id, store, map) };
}

function retire(store, map = RETIRED) {
  const recorded = store.builtins.get();
  const agents = recorded.agents && typeof recorded.agents === 'object' ? recorded.agents : {};
  const shipped = new Set(store.assistants.shipped().map((a) => a.id));
  const removed = [], kept = [];
  for (const id of Object.keys(map)) {
    if (shipped.has(id)) continue; // still shipped: nothing to retire yet
    const mine = store.assistants.get(id);
    if (!mine || !mine.builtin) continue; // gone already, or already the user's own (a copy kept at an earlier start)
    // Unchanged by the user, by the same test as builtin-updates.plan: the same as the shipped version they had (a copy
    // from before categories counts as having the shipped one), so an edit made outside Lumen counts as a change. Only
    // when no version was recorded does a copy never saved in Lumen (no `updatedAt`) count as unchanged.
    const own = fingerprint(mine.category == null && map[id].category ? { ...mine, category: map[id].category } : mine);
    const unchanged = Object.hasOwn(agents, id) ? own === agents[id] : !mine.updatedAt;
    if (unchanged) { store.assistants.forget(id); removed.push(id); }
    else { store.assistants.put([{ ...mine, builtin: false, category: MINE }]); kept.push(id); }
    delete agents[id];
  }
  if (removed.length || kept.length) {
    const notice = Array.isArray(recorded.retiredNotice) ? recorded.retiredNotice : [];
    store.builtins.set({ ...recorded, agents, ...(kept.length ? { retiredNotice: [...new Set([...notice, ...kept])] } : {}) });
  }
  return { removed, kept };
}

/** The copies kept at start-up that the person hasn't dismissed yet: [{ id, name, to, toName }]. */
function notice(store, map = RETIRED) {
  const ids = store.builtins.get().retiredNotice;
  return (Array.isArray(ids) ? ids : []).filter((id) => Object.hasOwn(map, id)).map((id) => {
    const to = resolveAgentId(map[id].to, store, map);
    return { id, name: map[id].name || id, to, toName: store.assistants.get(to)?.name || to };
  });
}
function clearNotice(store) {
  const recorded = store.builtins.get();
  if (!('retiredNotice' in recorded)) return;
  delete recorded.retiredNotice;
  store.builtins.set(recorded);
}

module.exports = { RETIRED, resolveAgentId, agentFor, retiredInfo, retire, notice, clearNotice };
