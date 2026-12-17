// Deleting a chat moves it to Deleted chats (intent 78): the routes, and that search and the chat list no longer see it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-chat-trash-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const originalGet = registry.get;
let script = async () => {};
registry.get = (id) => id === 'fake' ? { id: 'fake', models: [], supportsResume: true, complete: async () => '', run: async (opts, emit) => script(opts, emit) } : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
let base;

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
const make = (title, content) => store.conversations.create({ title, assistantId: 'lumen', messages: [{ id: `m-${title}`, role: 'user', content }] });

test.before(async () => { if (!server.listening) await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });

test('delete moves the chat to the trash, out of the list and out of search; restore finds it again', async () => {
  const c = make('Budget talk', 'quarterly zebrafish forecast');
  assert.equal((await request('/api/conversations/search?q=zebrafish')).data.results.length, 1);
  assert.equal((await request(`/api/conversations/${c.id}`, 'DELETE')).status, 200);
  assert.equal(fs.existsSync(path.join(store.DATA, 'conversations', `${c.id}.json`)), false);
  assert.equal(fs.existsSync(path.join(store.DATA, 'trash', 'conversations', `${c.id}.json`)), true);
  assert.ok(!(await request('/api/conversations')).data.some((x) => x.id === c.id));
  assert.equal((await request('/api/conversations/search?q=zebrafish')).data.results.length, 0);
  const trash = (await request('/api/conversations/trash')).data;
  assert.equal(trash.length, 1);
  assert.equal(trash[0].id, c.id); assert.equal(trash[0].title, 'Budget talk');
  assert.equal(trash[0].removesAt - trash[0].deletedAt, 30 * 86400000);
  assert.equal((await request(`/api/conversations/${c.id}/restore`, 'POST')).status, 200);
  assert.equal((await request(`/api/conversations/${c.id}`)).data.messages.length, 1);
  assert.equal((await request('/api/conversations/search?q=zebrafish')).data.results.length, 1);
  assert.equal((await request('/api/conversations/trash')).data.length, 0);
  assert.equal((await request(`/api/conversations/${c.id}/restore`, 'POST')).status, 404);
});

test('delete forever and empty remove the files for good', async () => {
  const a = make('A', 'one'), b = make('B', 'two'), d = make('D', 'three');
  for (const c of [a, b, d]) await request(`/api/conversations/${c.id}`, 'DELETE');
  assert.equal((await request(`/api/conversations/trash/${a.id}`, 'DELETE')).status, 200);
  assert.equal(fs.existsSync(path.join(store.DATA, 'trash', 'conversations', `${a.id}.json`)), false);
  assert.equal((await request(`/api/conversations/trash/${a.id}`, 'DELETE')).status, 404);
  assert.equal((await request('/api/conversations/trash')).data.length, 2);
  assert.equal((await request('/api/conversations/trash', 'DELETE')).status, 200);
  assert.equal((await request('/api/conversations/trash')).data.length, 0);
});

test('a reply running when the chat is deleted stops and does not bring the chat back', async () => {
  store.settings.set({ workspace: temp, providerId: 'fake', access: 'chat' });
  let started; const running = new Promise((r) => { started = r; });
  script = async (opts, emit) => { started(); await new Promise((r) => opts.signal.addEventListener('abort', r, { once: true })); emit({ type: 'text', text: 'Too late' }); };
  const res = fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify({ message: 'Long one', assistantId: 'lumen', workspace: temp }) });
  await running;
  const [live] = store.conversations.list();
  assert.equal((await request(`/api/conversations/${live.id}`, 'DELETE')).status, 200);
  await (await res).text();
  assert.equal(store.conversations.exists(live.id), false);
  assert.equal((await request('/api/conversations')).data.some((x) => x.id === live.id), false);
  assert.equal(fs.existsSync(path.join(store.DATA, 'trash', 'conversations', `${live.id}.json`)), true);
});

test('a new chat deleted while its first turn is still starting does not come back', async () => {
  const changes = require('../lib/server/changes');
  const { runTurn, running } = require('../lib/server/chat');
  const realStart = changes.startTurn;
  changes.startTurn = async (a) => { const t = await realStart(a); await new Promise((r) => setTimeout(r, 200)); return t; };
  script = async (opts, emit) => { emit({ type: 'text', text: 'hi' }); };
  try {
    let id;
    await runTurn({ message: 'Hello there', workspace: temp, access: 'edit' }, (ev) => {
      if (ev.type === 'conversation') {
        id = ev.conversation.id;
        setImmediate(() => { running.get(id)?.abort(); store.conversations.trash(id); });
      }
    });
    assert.equal(store.conversations.exists(id), false);
    assert.ok(store.conversations.trashedIds().includes(id));
    assert.ok(!store.conversations.list().some((c) => c.id === id));
  } finally { changes.startTurn = realStart; }
});

test('delete forever also removes an older copy of that chat kept aside', () => {
  const dir = path.join(store.DATA, 'trash', 'conversations');
  const c = make('Twice', 'x');
  store.conversations.trash(c.id);
  fs.writeFileSync(path.join(dir, `${c.id}.json.123.old`), '{}');
  assert.equal(store.conversations.purge(c.id), 1);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith(c.id)), []);
});
