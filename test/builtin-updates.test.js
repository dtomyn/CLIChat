// Intent 81: improved built-in agents, guided tasks and prompts arrive by themselves, without losing the user's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-builtin-updates-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const { fingerprint, plan, sync } = require('../lib/builtin-updates');
const server = require('../server');
const store = require('../lib/store');
let base;

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

const api = async (url, { method = 'GET', body } = {}) => {
  const r = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};

// ---- the pure parts

test('a fingerprint leaves out createdAt and updatedAt and does not depend on key order', () => {
  const a = { id: 'x', name: 'A', skills: ['excel', 'word'], nested: { b: 1, a: 2 } };
  assert.equal(fingerprint(a), fingerprint({ nested: { a: 2, b: 1 }, skills: ['excel', 'word'], name: 'A', id: 'x', createdAt: 1, updatedAt: 2 }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, name: 'B' }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, skills: ['word', 'excel'] }), 'order inside a list is content');
  assert.match(fingerprint(a), /^[0-9a-f]{16}$/);
});

test('plan follows the table: same, unchanged, changed by the user, changed on both sides', () => {
  const v1 = { id: 'a', name: 'Agent', instructions: 'Version 1' };
  const v2 = { ...v1, instructions: 'Version 2' };
  const mine = { ...v1, instructions: 'My text', updatedAt: 5 };
  const step = (saved, shipped, recorded) => plan([saved], [shipped], recorded)[0];
  // Same as shipped, either way: record the fingerprint, nothing else.
  assert.deepEqual(step(v2, v2, {}), { id: 'a', action: 'record', hash: fingerprint(v2), customized: false });
  assert.equal(step({ ...v2, updatedAt: 9 }, v2, { a: fingerprint(v1) }).action, 'record', 'edited back to the shipped text counts as the same');
  assert.equal(step(v2, v2, { a: fingerprint(v2) }).action, 'none', 'already recorded');
  // Unchanged by the user (matches the recorded fingerprint), shipped has changed: replace and record the new one.
  const replace = step(v1, v2, { a: fingerprint(v1) });
  assert.equal(replace.action, 'replace'); assert.equal(replace.item, v2); assert.equal(replace.hash, fingerprint(v2));
  assert.equal(step({ ...v1, updatedAt: 7 }, v2, { a: fingerprint(v1) }).action, 'replace', 'a save that changed nothing is not a change');
  // Changed by the user, shipped has not changed since it was recorded: nothing (but it is theirs).
  assert.deepEqual(step(mine, v1, { a: fingerprint(v1) }), { id: 'a', action: 'none', hash: fingerprint(v1), customized: true });
  // Changed by the user, shipped has changed: keep theirs, mark Update available.
  assert.deepEqual(step(mine, v2, { a: fingerprint(v1) }), { id: 'a', action: 'mark', hash: fingerprint(v2), customized: true });
});

test('plan without recorded fingerprints: no updatedAt means never changed, updatedAt means changed', () => {
  const shipped = { id: 'a', name: 'Agent', instructions: 'New' };
  assert.equal(plan([{ id: 'a', name: 'Agent', instructions: 'Old' }], [shipped], {})[0].action, 'replace');
  assert.equal(plan([{ id: 'a', name: 'Agent', instructions: 'Mine', updatedAt: 3 }], [shipped], undefined)[0].action, 'mark');
});

test('plan leaves out deleted built-ins and the user\'s own items, and fills an agent\'s missing category from the shipped one', () => {
  const shipped = [{ id: 'a', name: 'A', category: 'Writing' }, { id: 'gone', name: 'Deleted' }];
  const saved = [{ id: 'a', name: 'A' }, { id: 'mine', name: 'My own' }];
  // Before categories existed the saved copy has none; the Agents list shows the shipped one, so it is not a change.
  assert.deepEqual(plan(saved, shipped, { a: fingerprint(shipped[0]) }, { fillCategory: true }).map((s) => [s.id, s.action, s.customized]), [['a', 'none', false]]);
  assert.deepEqual(plan([{ id: 'a', name: 'A', updatedAt: 4 }], shipped, {}, { fillCategory: true }).map((s) => s.action), ['record']);
  // Without the fill (guided tasks, prompts) a missing field is a difference.
  assert.deepEqual(plan(saved, shipped, { a: fingerprint(shipped[0]) }).map((s) => [s.action, s.customized]), [['none', true]]);
});

// ---- start-up, on a data folder of its own (a fresh process is a restart)

const run = (data, code) => {
  const r = spawnSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env: { ...process.env, LUMEN_DATA: data }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const restart = (data) => JSON.parse(run(data, "const s=require('./lib/store');console.log(JSON.stringify(require('./lib/builtin-updates').sync(s)))"));
const shippedAgent = require('../lib/builtin-agents').all().find((a) => a.id === 'gate-pack-assembler');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
// Pretends the install was seeded from an older version A whose gate-pack-assembler said "Version A instructions".
function seedVersionA(data, { edited = false } = {}) {
  assert.deepEqual(restart(data), { updated: 0 }, 'a fresh install updates nothing');
  const file = path.join(data, 'agents', 'gate-pack-assembler.json');
  const versionA = { ...shippedAgent, instructions: 'Version A instructions' };
  fs.writeFileSync(file, JSON.stringify(edited ? { ...versionA, instructions: 'My own instructions', updatedAt: 123 } : versionA));
  const rec = readJson(path.join(data, 'builtins.json'));
  rec.agents['gate-pack-assembler'] = fingerprint(versionA);
  fs.writeFileSync(path.join(data, 'builtins.json'), JSON.stringify(rec));
  return file;
}

test('a fresh install records a fingerprint for every built-in and updates nothing', () => {
  const data = path.join(temp, 'fresh');
  assert.deepEqual(restart(data), { updated: 0 });
  const rec = readJson(path.join(data, 'builtins.json'));
  assert.equal(Object.keys(rec.agents).length, require('../lib/builtin-agents').all().length);
  assert.equal(Object.keys(rec.recipes).length, require('../defaults/recipes.json').length);
  assert.equal(Object.keys(rec.prompts).length, require('../defaults/prompts.json').length);
  assert.equal(rec.pipelines, undefined, 'workflows are not part of this');
});

test('a changed shipped agent replaces a copy the user never changed', () => {
  const data = path.join(temp, 'unchanged');
  const file = seedVersionA(data);
  assert.deepEqual(restart(data), { updated: 1 });
  assert.equal(readJson(file).instructions, shippedAgent.instructions);
  assert.equal(readJson(file).updatedAt, undefined, 'not stamped, so it still counts as never changed');
  assert.equal(readJson(path.join(data, 'builtins.json')).agents['gate-pack-assembler'], fingerprint(shippedAgent));
  assert.deepEqual(restart(data), { updated: 0 });
});

test('a changed shipped agent leaves the user\'s edited copy alone', () => {
  const data = path.join(temp, 'edited');
  const file = seedVersionA(data, { edited: true });
  const pipelinesBefore = fs.readFileSync(path.join(data, 'pipelines.json'), 'utf8');
  assert.deepEqual(restart(data), { updated: 0 });
  assert.equal(readJson(file).instructions, 'My own instructions');
  assert.equal(fs.readFileSync(path.join(data, 'pipelines.json'), 'utf8'), pipelinesBefore, 'workflows are not touched');
});

test('a built-in the user deleted does not come back after an update', () => {
  const data = path.join(temp, 'deleted');
  seedVersionA(data);
  run(data, "require('./lib/store').assistants.remove('gate-pack-assembler')");
  assert.deepEqual(restart(data), { updated: 0 });
  assert.ok(!fs.existsSync(path.join(data, 'agents', 'gate-pack-assembler.json')));
});

test('an install without builtins.json updates the built-ins with no updatedAt and leaves the rest', () => {
  const data = path.join(temp, 'old-install');
  restart(data);
  fs.rmSync(path.join(data, 'builtins.json'));
  const old = path.join(data, 'agents', 'gate-pack-assembler.json'), edited = path.join(data, 'agents', 'test-designer.json');
  fs.writeFileSync(old, JSON.stringify({ ...shippedAgent, instructions: 'Old shipped text' }));
  fs.writeFileSync(edited, JSON.stringify({ ...readJson(edited), instructions: 'Edited by me', updatedAt: 99 }));
  // An agent copied in before categories existed, never changed: not an update, only its fingerprint is recorded.
  const lumen = path.join(data, 'agents', 'lumen.json'); const { category, ...noCategory } = readJson(lumen);
  fs.writeFileSync(lumen, JSON.stringify(noCategory));
  const recipes = readJson(path.join(data, 'recipes.json'));
  recipes[0] = { ...recipes[0], template: 'An old template' };
  fs.writeFileSync(path.join(data, 'recipes.json'), JSON.stringify(recipes));
  assert.deepEqual(restart(data), { updated: 2 });
  assert.equal(readJson(old).instructions, shippedAgent.instructions);
  assert.equal(readJson(edited).instructions, 'Edited by me');
  assert.equal(readJson(path.join(data, 'recipes.json'))[0].template, require('../defaults/recipes.json')[0].template);
  const rec = readJson(path.join(data, 'builtins.json'));
  assert.equal(rec.agents['test-designer'], undefined, 'the edited one has no recorded base yet');
  assert.ok(rec.agents.lumen);
});

// ---- the API

const agentFile = (id) => path.join(process.env.LUMEN_DATA, 'agents', `${id}.json`);
const builtinsFile = path.join(process.env.LUMEN_DATA, 'builtins.json');
// The user edits `id`, and the version they started from differs from the one Lumen ships now.
function editedWithUpdate(id, instructions) {
  const shipped = store.assistants.shipped().find((a) => a.id === id);
  store.assistants.upsert({ id, instructions });
  const rec = store.builtins.get();
  rec.agents[id] = fingerprint({ ...shipped, instructions: 'The version it came from' });
  store.builtins.set(rec);
  return shipped;
}

test('the list marks a changed built-in with an update; the dialog data names what differs', async () => {
  const shipped = editedWithUpdate('budget-controller', 'My budget rules');
  store.prompts.upsert({ id: 'qp-key-points', text: 'My key points' }); // changed, but the shipped one has not changed since
  const agents = (await api('/api/assistants')).body;
  const a = agents.find((x) => x.id === 'budget-controller');
  assert.equal(a.updateAvailable, true); assert.equal(a.customized, true);
  assert.equal(agents.find((x) => x.id === 'gate-pack-assembler').updateAvailable, undefined);
  const p = (await api('/api/prompts')).body.find((x) => x.id === 'qp-key-points');
  assert.equal(p.customized, true); assert.equal(p.updateAvailable, undefined);
  const r = await api('/api/assistants/budget-controller/builtin');
  assert.equal(r.status, 200);
  assert.equal(r.body.updateAvailable, true);
  assert.deepEqual(r.body.changes, [{ field: 'Instructions', mine: 'My budget rules', shipped: shipped.instructions }]);
  assert.equal((await api('/api/assistants/not-a-builtin/builtin')).status, 404);
});

test('Use the new version keeps theirs as "(my version)" and puts the new one in', async () => {
  const shipped = editedWithUpdate('change-impact-analyst', 'My impact rules');
  const r = await api('/api/assistants/change-impact-analyst/builtin', { method: 'POST', body: { action: 'take' } });
  assert.equal(r.status, 200);
  assert.equal(readJson(agentFile('change-impact-analyst')).instructions, shipped.instructions);
  const copy = store.assistants.get(r.body.copy.id);
  assert.equal(copy.name, `${shipped.name} (my version)`);
  assert.equal(copy.instructions, 'My impact rules');
  assert.equal(copy.builtin, undefined);
  const listed = (await api('/api/assistants')).body;
  assert.equal(listed.find((x) => x.id === 'change-impact-analyst').updateAvailable, undefined);
  assert.equal(listed.find((x) => x.id === copy.id).category, shipped.category, 'the copy keeps the category it had');
});

test('Keep mine hides the mark until the shipped version changes again', async () => {
  editedWithUpdate('backlog-helper', 'My backlog rules');
  assert.equal((await api('/api/assistants/backlog-helper/builtin', { method: 'POST', body: { action: 'keep' } })).status, 200);
  const flag = async () => (await api('/api/assistants')).body.find((x) => x.id === 'backlog-helper');
  assert.equal((await flag()).updateAvailable, undefined);
  assert.equal((await flag()).customized, true);
  assert.equal(readJson(agentFile('backlog-helper')).instructions, 'My backlog rules');
  assert.deepEqual(sync(store), { updated: 0 }, 'a restart keeps it away');
  assert.equal((await flag()).updateAvailable, undefined);
  // A later version changes the shipped agent again: what was recorded no longer matches it.
  const rec = store.builtins.get(); rec.agents['backlog-helper'] = fingerprint({ note: 'older' }); store.builtins.set(rec);
  assert.equal((await flag()).updateAvailable, true);
});

test('Restore original puts one built-in back; a bad choice or an unknown item is refused', async () => {
  store.recipes.upsert({ id: 'plan-health-check', name: 'My health check' });
  assert.equal((await api('/api/recipes')).body.find((x) => x.id === 'plan-health-check').customized, true);
  assert.equal((await api('/api/recipes/plan-health-check/builtin', { method: 'POST', body: { action: 'restore' } })).status, 200);
  const shipped = store.recipes.shipped().find((x) => x.id === 'plan-health-check');
  assert.deepEqual(store.recipes.get('plan-health-check'), shipped);
  assert.equal((await api('/api/recipes/plan-health-check/builtin', { method: 'POST', body: { action: 'delete' } })).status, 400);
  assert.equal((await api('/api/recipes/nope/builtin', { method: 'POST', body: { action: 'restore' } })).status, 404);
});

test('Restore defaults keeps what the user created, unless asked to remove it; workflows are untouched', async () => {
  const mine = store.assistants.upsert({ name: 'Mine to keep', instructions: 'x' });
  const myRecipe = store.recipes.upsert({ name: 'My task', template: 'Do it' });
  const myPrompt = store.prompts.upsert({ title: 'Mine', text: 'Say [thing]' });
  store.assistants.upsert({ id: 'lumen', instructions: 'Changed' });
  store.assistants.remove('gate-pack-assembler');
  const pipelines = fs.readFileSync(path.join(process.env.LUMEN_DATA, 'pipelines.json'), 'utf8');
  assert.equal((await api('/api/reset', { method: 'POST', body: {} })).status, 200);
  assert.ok(store.assistants.get(mine.id) && store.recipes.get(myRecipe.id) && store.prompts.get(myPrompt.id));
  assert.equal(store.assistants.get('lumen').instructions, store.assistants.shipped().find((a) => a.id === 'lumen').instructions);
  assert.ok(store.assistants.get('gate-pack-assembler'), 'a deleted built-in comes back');
  assert.ok(!(await api('/api/assistants')).body.some((a) => a.customized || a.updateAvailable), 'nothing is marked after a restore');
  assert.ok(Object.values(store.builtins.get().agents).length >= store.assistants.shipped().length);
  assert.equal((await api('/api/reset', { method: 'POST', body: { removeMine: true } })).status, 200);
  assert.ok(!store.assistants.get(mine.id) && !store.recipes.get(myRecipe.id) && !store.prompts.get(myPrompt.id));
  assert.equal(store.assistants.all().length, store.assistants.shipped().length);
  assert.equal(fs.readFileSync(path.join(process.env.LUMEN_DATA, 'pipelines.json'), 'utf8'), pipelines);
  assert.ok(fs.existsSync(builtinsFile));
});

test('the start-up note is passed to the page with the status', async () => {
  const state = require('../lib/server/state');
  assert.equal((await api('/api/status?fast=1')).body.builtinsUpdated, undefined, 'a fresh start updated nothing');
  state.builtinsUpdated = { count: 12, at: 1 };
  try { assert.deepEqual((await api('/api/status?fast=1')).body.builtinsUpdated, { count: 12, at: 1 }); } finally { state.builtinsUpdated = null; }
});
