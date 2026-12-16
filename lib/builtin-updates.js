// Updates to built-in agents, guided tasks and prompts (intent 81). Built-ins are copied into the data folder; when a
// newer Lumen ships a changed one, the saved copy is replaced if the user never changed it, and marked "Update
// available" if they did. data/builtins.json (store.builtins) records, per item, the fingerprint of the shipped version
// the saved copy came from; the items themselves gain no field. Workflows have their own upgrade (pipeline-migrate.js).
const crypto = require('crypto');

// Key in data/builtins.json -> the store collection (and API resource) it describes.
const KINDS = { agents: 'assistants', recipes: 'recipes', prompts: 'prompts' };
const kindOf = (resource) => Object.keys(KINDS).find((k) => KINDS[k] === resource);
const nameKey = (kind) => (kind === 'prompts' ? 'title' : 'name');

// Same content, same JSON whatever the key order. createdAt and updatedAt are not content.
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = canonical(v[k]); return o; }
  return v;
}
/** A short hash of an item's content, leaving out createdAt and updatedAt. */
function fingerprint(item) {
  const { createdAt, updatedAt, ...rest } = item || {};
  return crypto.createHash('sha256').update(JSON.stringify(canonical(rest))).digest('hex').slice(0, 16);
}

const withShippedCategory = (mine, shipped) => (mine.category == null && shipped.category ? { ...mine, category: shipped.category } : mine);
const comparable = (kind, mine, shipped) => (kind === 'agents' ? withShippedCategory(mine, shipped) : mine);

/**
 * What to do with each built-in the install has, as plain data (pure: nothing is read or written).
 * saved: the saved items; shipped: the built-ins as they ship; recorded: { <id>: <hash> } for this kind.
 * fillCategory (agents): a saved copy without a category counts as having the shipped one, the way the Agents list
 * shows it (lib/builtin-agents.js withCategory), so a copy from before categories is not taken for a user's change.
 * Returns one step per shipped item that is saved: { id, action, hash, item?, customized }, where action is
 *   'record'  same as shipped, fingerprint not yet recorded: record it;
 *   'replace' unchanged by the user but the shipped one has changed: put `item` (the shipped one) in, record `hash`;
 *   'mark'    changed by the user and the shipped one has changed too: keep theirs, show Update available;
 *   'none'    nothing to do (same and recorded, or changed by the user while the shipped one has not changed).
 * Without a recorded fingerprint (installs from before this), a copy with no updatedAt counts as never changed (only
 * ever copied in) and one with updatedAt as changed; whether the shipped one changed since is then unknown, so a
 * changed copy that differs from the shipped one is marked, and Keep mine records the shipped fingerprint.
 */
function plan(saved, shipped, recorded = {}, { fillCategory = false } = {}) {
  const byId = new Map((saved || []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const steps = [];
  for (const s of shipped || []) {
    const mine = byId.get(s.id);
    if (!mine) continue; // not added yet, or deleted by the user (the store remembers those): left alone
    const hash = fingerprint(s), own = fingerprint(fillCategory ? withShippedCategory(mine, s) : mine);
    const rec = Object.hasOwn(recorded || {}, s.id) ? recorded[s.id] : null;
    if (own === hash) { steps.push({ id: s.id, action: rec === hash ? 'none' : 'record', hash, customized: false }); continue; }
    const userChanged = rec ? own !== rec : !!mine.updatedAt;
    if (!userChanged) { steps.push({ id: s.id, action: 'replace', hash, item: s, customized: false }); continue; }
    steps.push({ id: s.id, action: rec && rec === hash ? 'none' : 'mark', hash, customized: true });
  }
  return steps;
}

/** Carries out `steps` on a store collection (put without a stamp) and records fingerprints in `record` (changed in place). */
function apply(steps, col, record) {
  const replace = steps.filter((s) => s.action === 'replace');
  if (replace.length) col.put(replace.map((s) => s.item));
  let recorded = 0;
  for (const s of steps) if ((s.action === 'record' || s.action === 'replace') && record[s.id] !== s.hash) { record[s.id] = s.hash; recorded++; }
  return { replaced: replace.length, recorded };
}

const planFor = (store, kind, recorded) => {
  const col = store[KINDS[kind]];
  return plan(col.all(), col.shipped(), recorded[kind] || {}, { fillCategory: kind === 'agents' });
};

/** At start-up (after the store has seeded new built-ins), and after Restore defaults. Returns { updated: <count> }. */
function sync(store) {
  const recorded = store.builtins.get();
  let updated = 0, changed = false;
  for (const kind of Object.keys(KINDS)) {
    const steps = planFor(store, kind, recorded);
    const record = recorded[kind] && typeof recorded[kind] === 'object' ? recorded[kind] : (recorded[kind] = {});
    const r = apply(steps, store[KINDS[kind]], record);
    updated += r.replaced; if (r.recorded) changed = true;
  }
  if (changed) store.builtins.set(recorded);
  return { updated };
}

/** Adds updateAvailable / customized (only where true) to a listed collection, for the cards. */
function annotate(store, resource, items) {
  const kind = kindOf(resource);
  if (!kind) return items;
  const steps = new Map(plan(items, store[KINDS[kind]].shipped(), store.builtins.get()[kind] || {}, { fillCategory: kind === 'agents' }).map((s) => [s.id, s]));
  return items.map((x) => {
    const s = steps.get(x.id);
    if (!s || !s.customized) return x;
    return { ...x, customized: true, ...(s.action === 'mark' ? { updateAvailable: true } : {}) };
  });
}

// The fields the "Update available" dialog compares, per kind: [key, label, as text].
const lines = (v) => (Array.isArray(v) ? v.map((x) => String(x ?? '')).join('\n') : String(v ?? ''));
const FIELDS = {
  agents: [['name', 'Name'], ['tagline', 'Description'], ['instructions', 'Instructions'], ['skills', 'Capabilities', 'skills'], ['starters', 'Starter prompts']],
  recipes: [['name', 'Name'], ['description', 'Description'], ['fields', 'Questions', 'questions'], ['template', 'Prompt text']],
  prompts: [['title', 'Title'], ['text', 'Prompt']],
};

/**
 * The user's copy against the shipped one, for the fields people see: { name, kind, updateAvailable, changes: [{ field,
 * mine, shipped }] }. skillTitle maps a skill id to its title. null when `id` is not a built-in the install has.
 */
function compare(store, resource, id, skillTitle = (x) => x) {
  const kind = kindOf(resource);
  const col = kind && store[KINDS[kind]];
  const shipped = col && col.shipped().find((d) => d.id === id);
  const mine = col && col.get(id);
  if (!shipped || !mine) return null;
  const text = (item, [key, , how]) => {
    const v = item[key];
    if (how === 'skills') return lines((v || []).map(skillTitle));
    if (how === 'questions') return lines((v || []).map((f) => (f && typeof f === 'object' ? f.label || f.key : f)));
    return lines(v);
  };
  const changes = FIELDS[kind].map((f) => ({ field: f[1], mine: text(mine, f), shipped: text(shipped, f) })).filter((c) => c.mine !== c.shipped);
  const step = planFor(store, kind, store.builtins.get()).find((s) => s.id === id);
  return { name: mine[nameKey(kind)] || shipped[nameKey(kind)], kind, updateAvailable: step?.action === 'mark', changes };
}

/**
 * The user's choice for one built-in: 'take' (keep theirs as "<name> (my version)", then use the shipped one), 'keep'
 * (leave theirs and hide the mark until the shipped one changes again) or 'restore' (back to how it ships).
 * Returns { ok, copy? } or { status, error }.
 */
function decide(store, resource, id, action) {
  const kind = kindOf(resource);
  if (!kind) return { status: 404, error: 'Not found' };
  if (!['take', 'keep', 'restore'].includes(action)) return { status: 400, error: 'Choose take, keep or restore.' };
  const col = store[KINDS[kind]];
  const shipped = col.shipped().find((d) => d.id === id);
  if (!shipped) return { status: 404, error: 'That is not one of the built-ins.' };
  const mine = col.get(id);
  if (!mine && action !== 'restore') return { status: 404, error: 'Not found' };
  const hash = fingerprint(shipped);
  let copy = null;
  if (action === 'take' && fingerprint(comparable(kind, mine, shipped)) !== hash) {
    const { id: _id, builtin, order, createdAt, updatedAt, customized, updateAvailable, ...rest } = mine;
    const key = nameKey(kind);
    copy = col.upsert({ ...rest, [key]: `${mine[key] || shipped[key] || 'Untitled'} (my version)` }); // theirs is saved before it is replaced
  }
  if (action !== 'keep') col.put([shipped]);
  const recorded = store.builtins.get();
  if (!recorded[kind] || typeof recorded[kind] !== 'object') recorded[kind] = {};
  recorded[kind][id] = hash;
  store.builtins.set(recorded);
  return { ok: true, ...(copy ? { copy } : {}) };
}

module.exports = { KINDS, kindOf, fingerprint, plan, apply, sync, annotate, compare, decide };
