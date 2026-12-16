const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-schedules-api-'));
const workspace = path.join(temp, 'project');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const originalGet = registry.get;
const calls = [];
registry.get = (id) => id === 'fake' ? {
  id: 'fake', models: [], supportsResume: false,
  run: async (opts, emit) => { calls.push(opts); emit({ type: 'text', text: 'Ready' }); },
} : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
let base;
async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
async function finished(id) {
  for (let i = 0; i < 200; i++) {
    const s = (await request('/api/schedules')).data.find((x) => x.id === id);
    if (s && !s.running && s.lastStatus && s.lastStatus !== 'running') return s;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for scheduled run');
}
test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', access: 'edit' });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('schedule API enforces permissions and runs paused checks without elevating access', async () => {
  const file = path.join(workspace, 'plan.xml'); fs.writeFileSync(file, 'plan');
  const recipe = store.recipes.upsert({ name: 'Test check', assistantId: 'lumen', access: 'read', fields: [{ key: 'plan', label: 'Plan', type: 'file' }], template: 'Check {{plan}}' });
  const body = { recipeId: recipe.id, values: { plan: file }, workspace, when: { kind: 'daily', time: '09:00' }, allowEdit: false, enabled: false };
  assert.equal((await request('/api/schedules', 'POST', { ...body, when: { kind: 'weekly', time: '99:00', days: [] } })).status, 400);
  const created = await request('/api/schedules', 'POST', body);
  assert.equal(created.status, 200);
  const id = created.data.id;
  assert.equal((await request(`/api/schedules/${id}/run-now`, 'POST')).status, 202);
  let result = await finished(id);
  assert.equal(result.lastStatus, 'ok'); assert.equal(calls[0].access, 'read');
  assert.equal((await request('/api/conversations')).data.find((c) => c.id === result.lastConversationId).unread, true);
  await request(`/api/conversations/${result.lastConversationId}`, 'PATCH', { unread: false });
  assert.equal((await request('/api/conversations')).data.find((c) => c.id === result.lastConversationId).unread, false);
  fs.unlinkSync(file);
  await request(`/api/schedules/${id}/run-now`, 'POST');
  result = await finished(id);
  assert.equal(result.lastStatus, 'error'); assert.match(result.lastError, /missing/); assert.equal(calls.length, 1);
  store.recipes.upsert({ id: recipe.id, access: 'edit' });
  assert.equal((await request('/api/schedules', 'POST', body)).status, 400);
  const permitted = await request('/api/schedules', 'POST', { ...body, allowEdit: true });
  assert.equal(permitted.status, 200);
  fs.writeFileSync(file, 'plan');
  await request(`/api/schedules/${permitted.data.id}/run-now`, 'POST');
  assert.equal((await finished(permitted.data.id)).lastStatus, 'ok');
  assert.equal(calls.at(-1).access, 'edit');
  assert.equal((await request(`/api/schedules/${id}`, 'PUT', { enabled: true })).status, 200);
  assert.equal((await request(`/api/schedules/${id}`, 'DELETE')).status, 200);
});

test('changing a schedule keeps its id and history, keeps it paused, and takes new answers', async () => {
  const recipe = store.recipes.upsert({ name: 'Weekly note', assistantId: 'lumen', access: 'chat', fields: [{ key: 'topic', label: 'Topic', type: 'text' }], template: 'Write about {{topic}}' });
  const created = (await request('/api/schedules', 'POST', { recipeId: recipe.id, values: { topic: 'risks' }, workspace, when: { kind: 'daily', time: '09:00' }, enabled: false })).data;
  store.schedules.upsert({ id: created.id, lastRunAt: 12345, lastStatus: 'ok', lastConversationId: 'c-old' });
  const changed = await request(`/api/schedules/${created.id}`, 'PUT', { when: { kind: 'weekly', time: '14:30', days: [1, 4] }, values: { topic: 'budget' }, workspace });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.id, created.id);
  assert.equal(changed.data.enabled, false, 'paused stays paused');
  assert.equal(changed.data.lastRunAt, 12345); assert.equal(changed.data.lastConversationId, 'c-old');
  assert.deepEqual(changed.data.when, { kind: 'weekly', time: '14:30', days: [1, 4] });
  assert.ok(changed.data.resumedAt, 'timing restarts from the change');
  const bad = await request(`/api/schedules/${created.id}`, 'PUT', { when: { kind: 'weekly', time: '14:30', days: [] } });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /day/i);
  assert.deepEqual(store.schedules.get(created.id).when, { kind: 'weekly', time: '14:30', days: [1, 4] });
  for (const minutes of [5, 240]) {
    const r = await request(`/api/schedules/${created.id}`, 'PUT', { when: { kind: 'interval', minutes, start: '2030-01-01T08:00', end: '2030-01-01T20:00' } });
    assert.equal(r.status, 200, `every ${minutes} minutes`);
  }
  await request(`/api/schedules/${created.id}`, 'PUT', { enabled: true });
  await request(`/api/schedules/${created.id}`, 'PUT', { when: { kind: 'daily', time: '10:00' }, values: { topic: 'budget' } });
  await request(`/api/schedules/${created.id}/run-now`, 'POST'); await finished(created.id);
  assert.match(calls.at(-1).prompt, /Write about budget/);
});

test('timing restarts only when When actually changes', async () => {
  const recipe = store.recipes.upsert({ name: 'Restart note', assistantId: 'lumen', access: 'chat', fields: [{ key: 'topic', label: 'Topic', type: 'text' }], template: 'About {{topic}}' });
  const when = { kind: 'weekly', time: '09:00', days: [1] };
  const made = (await request('/api/schedules', 'POST', { recipeId: recipe.id, values: { topic: 'a' }, workspace, when })).data;
  store.schedules.upsert({ id: made.id, resumedAt: 111 });
  await request(`/api/schedules/${made.id}`, 'PUT', { values: { topic: 'b' }, workspace });
  assert.equal(store.schedules.get(made.id).resumedAt, 111);
  await request(`/api/schedules/${made.id}`, 'PUT', { when: { days: [1], time: '09:00', kind: 'weekly' }, values: { topic: 'c' } });
  assert.equal(store.schedules.get(made.id).resumedAt, 111);
  await request(`/api/schedules/${made.id}`, 'PUT', { when: { ...when, time: '10:00' } });
  assert.notEqual(store.schedules.get(made.id).resumedAt, 111);
});
