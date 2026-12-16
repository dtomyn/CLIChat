// Intent 87: the web switch is stored, validated, and reaches the engine on every kind of turn.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-no-web-'));
const workspace = path.join(temp, 'project');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const originalGet = registry.get;
const calls = [];
registry.get = (id) => id === 'fake' ? {
  id: 'fake', models: [], supportsResume: false,
  run: async (opts, emit) => { calls.push(opts); emit({ type: 'text', text: 'ok' }); },
} : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
const { webOn } = require('../lib/server/chat');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  const events = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return { status: res.status, data, events };
}
const convIdOf = (r) => r.events.find((e) => e.type === 'conversation').conversation.id;
const turn = (body) => request('/api/chat', 'POST', { message: 'Hi', assistantId: 'lumen', workspace, ...body });

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', access: 'read' });
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });

test('webOn: the chat wins, then Settings, and a missing value means on', () => {
  assert.equal(webOn({}, {}), true);
  assert.equal(webOn(null, undefined), true);
  assert.equal(webOn({}, { web: false }), false);
  assert.equal(webOn({ web: true }, { web: false }), true);
  assert.equal(webOn({ web: false }, { web: true }), false);
  assert.equal(webOn({ web: 'no' }, { web: false }), false, 'a stored string is ignored');
});

test('a settings file with no web field starts chats with the web on', async () => {
  const r = await turn({});
  assert.equal(r.status, 200);
  assert.equal(calls.at(-1).web, true);
});

test('PUT /api/settings keeps web as true or false and refuses anything else', async () => {
  for (const bad of ['yes', 'false', 0, 1, null, {}, []]) {
    const r = await request('/api/settings', 'PUT', { web: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal(store.settings.get().web, undefined, 'nothing was stored');
  const ok = await request('/api/settings', 'PUT', { web: false });
  assert.equal(ok.status, 200);
  assert.strictEqual(store.settings.get().web, false);
});

test('with the setting off, every access level gets web:false; a chat that turns it on gets the web', async () => {
  await request('/api/settings', 'PUT', { web: false });
  for (const access of ['chat', 'read', 'edit']) {
    await turn({ access });
    assert.strictEqual(calls.at(-1).web, false, access);
  }
  await turn({ web: true });
  assert.strictEqual(calls.at(-1).web, true, 'a new chat that starts with the web on');
});

test('a chat set to off under a setting that is on does not get the web', async () => {
  await request('/api/settings', 'PUT', { web: true });
  const id = convIdOf(await turn({ web: false }));
  assert.strictEqual(calls.at(-1).web, false);
  await turn({ conversationId: id });
  assert.strictEqual(calls.at(-1).web, false, 'the next message in the same chat');
  await turn({ conversationId: id, web: true }); // the browser cannot widen an existing chat from a message
  assert.strictEqual(calls.at(-1).web, false);
});

test('PATCH /api/conversations/:id accepts a boolean web and refuses anything else', async () => {
  const id = convIdOf(await turn({}));
  for (const bad of ['no', 'false', 0, null, {}]) assert.equal((await request(`/api/conversations/${id}`, 'PATCH', { web: bad })).status, 400, JSON.stringify(bad));
  assert.equal(store.conversations.get(id).web, undefined);
  const r = await request(`/api/conversations/${id}`, 'PATCH', { web: false });
  assert.equal(r.status, 200);
  assert.strictEqual(store.conversations.get(id).web, false);
  await turn({ conversationId: id });
  assert.strictEqual(calls.at(-1).web, false);
  await request(`/api/conversations/${id}`, 'PATCH', { web: true });
  await request('/api/settings', 'PUT', { web: false });
  await turn({ conversationId: id });
  assert.strictEqual(calls.at(-1).web, true, 'this chat turned it on under a setting that is off');
});

test('chats that follow the setting (scheduled runs and workflow stages create them without a web value) follow it', async () => {
  await request('/api/settings', 'PUT', { web: false });
  const conv = store.conversations.create({ assistantId: 'lumen', workspace, access: 'chat', scheduled: { scheduleId: 'x' } });
  assert.equal('web' in conv, false);
  await turn({ conversationId: conv.id });
  assert.strictEqual(calls.at(-1).web, false);
});
