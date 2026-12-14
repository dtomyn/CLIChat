// Checking whether a chat's folders exist never holds up the rest of Lumen. On Windows a folder on a network share that
// can't be reached (the VPN is off) takes about 20 seconds to fail, and a synchronous look holds up the whole server for
// that long. A check that doesn't answer in time counts as "can't be found", and the server keeps answering meanwhile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-folder-checks-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
// Where Lumen makes its default notebook when the one in Settings can't be found: kept in this test's folder.
process.env.OneDriveCommercial = path.join(temp, 'OneDrive');
fs.mkdirSync(process.env.OneDriveCommercial);
const { chatFolders, folderExists, missingFolders } = require('../lib/server/workspace');

const project = path.join(temp, 'project');
const team = path.join(temp, 'team');
const missing = path.join(temp, 'unplugged drive');
for (const d of [project, team]) fs.mkdirSync(d);
fs.writeFileSync(path.join(project, 'a.md'), 'a');

// ---- A share that doesn't answer ----
// Each stands for \\server\share\folder with the VPN off. They are local paths that don't exist, so nothing here ever
// reaches the network: slowShares makes every look at them take SLOW_MS, as Windows does. The synchronous calls hold up
// the whole process for that long; the asynchronous one keeps a background thread busy, then fails.
const SLOW_MS = 6000;
const share = (name) => path.join(temp, `share behind VPN ${name}`);
const unreachable = (p) => Object.assign(new Error(`UNKNOWN: unknown error, stat '${p}'`), { code: 'UNKNOWN' });
function slowShares(t) {
  const isShare = (p) => typeof p === 'string' && path.resolve(p).toLowerCase().startsWith(path.join(temp, 'share behind VPN').toLowerCase());
  const block = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SLOW_MS);
  const { statSync, existsSync } = fs, { stat } = fs.promises;
  t.mock.method(fs, 'statSync', function (p, ...rest) { if (isShare(p)) { block(); throw unreachable(p); } return statSync.call(this, p, ...rest); });
  t.mock.method(fs, 'existsSync', function (p) { if (isShare(p)) { block(); return false; } return existsSync.call(this, p); });
  const looks = t.mock.method(fs.promises, 'stat', function (p, ...rest) {
    if (!isShare(p)) return stat.call(this, p, ...rest);
    return new Promise((resolve, reject) => setTimeout(() => reject(unreachable(p)), SLOW_MS).unref());
  });
  return { looks: () => looks.mock.calls.filter((c) => isShare(c.arguments[0])).length };
}
// Runs `work` and reports the longest the event loop went without running a 20 ms timer meanwhile.
async function longestStall(work) {
  let last = Date.now(), longest = 0;
  const tick = setInterval(() => { const now = Date.now(); longest = Math.max(longest, now - last); last = now; }, 20);
  try {
    const result = await work();
    return { result, longest: Math.max(longest, Date.now() - last) };
  } finally { clearInterval(tick); }
}
// How long Lumen may take to give up on a folder (the check's own limit is 2 seconds; the rest is room for a busy test
// machine).
const IN_TIME = 4000;

test('folderExists says whether a folder is there', async () => {
  assert.equal(await folderExists(project), true);
  assert.equal(await folderExists(path.join(project, 'a.md')), false); // a file is not a folder
  assert.equal(await folderExists(missing), false);
  for (const p of ['', undefined, 42]) assert.equal(await folderExists(p), false);
});

test('a folder that doesn\'t answer in time counts as can\'t be found, without holding up Lumen', async (t) => {
  slowShares(t);
  const started = Date.now();
  const { result, longest } = await longestStall(() => folderExists(share('A')));
  assert.equal(result, false);
  assert.ok(Date.now() - started < IN_TIME, `took ${Date.now() - started} ms`);
  assert.ok(longest < 500, `Lumen was held up for ${longest} ms`);
});

test('asking again while the first look is still out answers at once and doesn\'t look again', async (t) => {
  const shares = slowShares(t);
  assert.equal(await folderExists(share('B')), false);
  const again = Date.now();
  assert.equal(await folderExists(share('B')), false);
  assert.ok(Date.now() - again < 200, `took ${Date.now() - again} ms`);
  assert.equal(shares.looks(), 1); // one background look per folder, however often it is asked about
});

test('a chat\'s folders leave out one that doesn\'t answer and list it as can\'t be found, own folders first', async (t) => {
  slowShares(t);
  const conv = { workspace: project, extraFolders: [share('C'), team] }, settings = { extraFolders: [missing, team] };
  const started = Date.now();
  const { result: [folders, gone], longest } = await longestStall(() => Promise.all([chatFolders(conv, settings), missingFolders(conv, settings)]));
  assert.deepEqual(folders, [project, team]);
  assert.deepEqual(gone, [share('C'), missing]);
  assert.ok(Date.now() - started < IN_TIME, `took ${Date.now() - started} ms`);
  assert.ok(longest < 500, `Lumen was held up for ${longest} ms`);
});

// ---- Through the server ----
const server = require('../server');
const store = require('../lib/store');
const registry = require('../providers');
// A stand-in engine that answers every message with "ok".
registry.providers.echo = {
  id: 'echo', name: 'Test engine', vendor: 'Lumen tests', description: 'Stand-in engine', models: [], supportsResume: false,
  async detect() { return { available: true, version: 'test' }; },
  async run(opts, emit) { emit({ type: 'text', text: 'ok' }); },
  async complete() { return 'Test chat'; },
};
let base;
async function request(url, method = 'GET', body) {
  const started = Date.now();
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const data = text.trim().startsWith('{"type"') ? text.trim().split('\n').map((l) => JSON.parse(l)) : (() => { try { return JSON.parse(text); } catch { return null; } })();
  return { status: res.status, data, ms: Date.now() - started };
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Starts the slow requests, then checks that a quick one is answered while they wait.
async function whileWaiting(slow) {
  const pending = slow();
  await delay(200);
  const quick = await request('/api/skills');
  assert.equal(quick.status, 200);
  assert.ok(quick.ms < 1000, `the server was held up for ${quick.ms} ms`);
  return pending;
}
test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace: project, providerId: 'echo', extraFolders: [] });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('the server keeps answering while a chat\'s folder check hangs', async (t) => {
  slowShares(t);
  const gone = share('D');
  const c = store.conversations.create({ assistantId: 'lumen', workspace: project, access: 'read', extraFolders: [gone, team] });
  const [open, read, files, list, browse, check, mkdir, addToChat, addToAll, moveChat, moveNotebook] = await whileWaiting(() => Promise.all([
    request(`/api/conversations/${c.id}`), // opening the chat, and the poll while a reply runs
    request(`/api/conversations/${c.id}`, 'PATCH', { unread: false }), // marking it as read
    request('/api/file-status', 'POST', { conversationId: c.id, paths: ['a.md'] }),
    request(`/api/folder/files?workspace=${encodeURIComponent(gone)}&strict=1`),
    request(`/api/folder/browse?path=${encodeURIComponent(gone)}`),
    request('/api/folder/check', 'POST', { path: gone }),
    request('/api/folder/mkdir', 'POST', { parent: gone, name: 'Notes' }),
    request(`/api/conversations/${c.id}`, 'PATCH', { extraFolders: [team, share('E')] }),
    request('/api/settings', 'PUT', { extraFolders: [share('F')] }),
    request(`/api/conversations/${c.id}`, 'PATCH', { workspace: share('G') }),
    request('/api/settings', 'PUT', { workspace: share('H') }),
  ]));
  for (const r of [open, read, files, list, browse, check, mkdir, addToChat, addToAll, moveChat, moveNotebook]) assert.ok(r.ms < IN_TIME, `took ${r.ms} ms`);
  assert.deepEqual(open.data.missingFolders, [gone]);
  assert.deepEqual(read.data.missingFolders, [gone]);
  assert.deepEqual(files.data.exists, [true]);
  assert.deepEqual([list.status, list.data.error], [404, "That folder can't be found."]);
  assert.deepEqual([browse.status, browse.data.error], [400, "That folder doesn't exist."]);
  assert.deepEqual(check.data, { ok: false });
  assert.equal(mkdir.status, 400);
  assert.deepEqual([addToChat.status, addToChat.data.error], [400, "That folder doesn't exist."]);
  assert.deepEqual([addToAll.status, addToAll.data.error], [400, "That folder doesn't exist."]);
  assert.deepEqual([moveChat.status, moveChat.data.error], [400, 'Choose an existing project folder.']);
  assert.deepEqual([moveNotebook.status, moveNotebook.data.error], [400, 'Choose an existing project folder.']);
  assert.deepEqual(store.conversations.get(c.id).extraFolders, [gone, team]); // nothing changed
});

test('a reply goes ahead without a folder that doesn\'t answer', async (t) => {
  slowShares(t);
  const c = store.conversations.create({ assistantId: 'lumen', workspace: project, access: 'read', extraFolders: [share('I'), team] });
  const turn = await whileWaiting(() => request('/api/chat', 'POST', { conversationId: c.id, providerId: 'echo', message: 'Hello' }));
  assert.ok(turn.ms < IN_TIME, `took ${turn.ms} ms`);
  assert.ok(turn.data.some((e) => e.type === 'text' && e.text === 'ok'), JSON.stringify(turn.data));
});

test('a chat whose project folder doesn\'t answer is told so, without holding up Lumen', async (t) => {
  slowShares(t);
  const c = store.conversations.create({ assistantId: 'lumen', workspace: share('J'), access: 'read' });
  const turn = await whileWaiting(() => request('/api/chat', 'POST', { conversationId: c.id, providerId: 'echo', message: 'Hello' }));
  assert.ok(turn.ms < IN_TIME, `took ${turn.ms} ms`);
  assert.ok(turn.data.some((e) => e.type === 'error' && /can't be found/.test(e.message)), JSON.stringify(turn.data));
});

test('the server keeps answering while a chat\'s project folder doesn\'t answer', async (t) => {
  slowShares(t);
  const gone = share('K');
  const c = store.conversations.create({ assistantId: 'lumen', workspace: gone, access: 'read' });
  const [list, files, pair, started] = await whileWaiting(() => Promise.all([
    request(`/api/folder/files?workspace=${encodeURIComponent(gone)}`), // the Files panel lists the default notebook instead, as before
    request('/api/file-status', 'POST', { conversationId: c.id, paths: ['a.md'] }),
    request(`/api/file-pair?workspace=${encodeURIComponent(gone)}&file=a.md`),
    request('/api/chat', 'POST', { workspace: share('L'), providerId: 'echo', message: 'Hello' }), // a new chat starts in the default notebook
  ]));
  for (const r of [list, files, pair, started]) assert.ok(r.ms < IN_TIME, `took ${r.ms} ms`);
  assert.equal(list.data.workspace, project);
  assert.deepEqual(files.data.exists, [true]);
  assert.equal(pair.status, 200);
  assert.ok(started.data.some((e) => e.type === 'text' && e.text === 'ok'), JSON.stringify(started.data));
  const made = started.data.find((e) => e.type === 'conversation');
  assert.equal(store.conversations.get(made.conversation.id).workspace, project);
});

test('Lumen opens while the default notebook doesn\'t answer, in a notebook it can find', async (t) => {
  await request('/api/status'); // finds the AI engines first (kept for a minute), so only the folder is timed
  slowShares(t);
  store.settings.set({ workspace: share('M') });
  try {
    const status = await whileWaiting(() => request('/api/status'));
    assert.ok(status.ms < IN_TIME, `took ${status.ms} ms`);
    assert.equal(status.data.settings.workspace, path.join(process.env.OneDriveCommercial, 'Lumen'));
  } finally { store.settings.set({ workspace: project }); }
});

test('a chat counts as running from the moment its reply is asked for, while its folders are looked at', async (t) => {
  // A workflow stage whose chat isn't running counts as interrupted (reconcileRun), so runs rely on this.
  const { runTurn, running } = require('../lib/server/chat');
  slowShares(t);
  const c = store.conversations.create({ assistantId: 'lumen', workspace: project, access: 'read', extraFolders: [share('N')] });
  const turn = runTurn({ conversationId: c.id, providerId: 'echo', message: 'Hello' });
  assert.equal(running.has(c.id), true);
  await assert.rejects(runTurn({ conversationId: c.id, providerId: 'echo', message: 'Again' }), /Wait for the current reply/);
  await turn;
  assert.equal(running.has(c.id), false);
});

test('a reply that can\'t start doesn\'t leave its chat looking busy', async (t) => {
  const { runTurn, running } = require('../lib/server/chat');
  slowShares(t);
  const c = store.conversations.create({ assistantId: 'lumen', workspace: share('O'), access: 'read' });
  await assert.rejects(runTurn({ conversationId: c.id, providerId: 'echo', message: 'Hello' }), /can't be found/);
  assert.equal(running.has(c.id), false);
});
