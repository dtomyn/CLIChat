// A whole drive or network share is refused as a project folder (a chat's, the default notebook in Settings, a
// schedule's or a workflow run's), the way other folders already refuse one: the AI engine would get the whole drive.
// Chats and Settings saved with one before still load, but no reply runs in a whole drive and nothing new is saved with one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-notebook-drive-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
// The default notebook goes in a home folder made for this test, never the real one.
const home = path.join(temp, 'home');
process.env.USERPROFILE = home; process.env.HOME = home;
delete process.env.OneDriveCommercial; delete process.env.OneDrive;
const DEFAULT_NOTEBOOK = path.join(home, 'Documents', 'Lumen');

const registry = require('../providers');
const originalGet = registry.get;
const runs = [];
registry.get = (id) => id === 'fake' ? {
  id: 'fake', models: [], supportsResume: false, complete: async () => '',
  run: async (opts, emit) => { runs.push(opts); emit({ type: 'text', text: 'Ready' }); },
} : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
const { resolveWorkspace, resolveWorkspaceSync, workspaceProblem } = require('../lib/server/workspace');

const WHOLE_DRIVE = 'Choose a folder, not a whole drive.';
const project = path.join(temp, 'project');
const other = path.join(temp, 'other');
for (const d of [project, other]) fs.mkdirSync(d);
const DRIVE = path.parse(temp).root; // C:\ on Windows, / elsewhere
// The same drive written the other ways Windows accepts: without the separator, and as a long path.
const DRIVES = process.platform === 'win32' ? [DRIVE, DRIVE.slice(0, 2), `\\\\?\\${DRIVE}`] : [DRIVE];

let base;
async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
// A chat turn: the NDJSON events the browser would get.
async function chat(body) {
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const errorOf = (events) => events.find((e) => e.type === 'error')?.message || '';
const newChat = (workspace = project) => store.conversations.create({ assistantId: 'lumen', workspace, access: 'read' });
async function finished(id) {
  for (let i = 0; i < 200; i++) {
    const s = (await request('/api/schedules')).data.find((x) => x.id === id);
    if (s && !s.running && s.lastStatus && s.lastStatus !== 'running') return s;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for the scheduled run');
}

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace: project, providerId: 'fake', access: 'read' });
});
test.beforeEach(() => { runs.length = 0; store.settings.set({ workspace: project }); });
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('workspaceProblem refuses whole drives and shares in every spelling, and missing folders', async () => {
  for (const p of [...DRIVES, 'C:\\', 'C:', 'C:/', '\\\\srv\\share', '\\\\srv\\share\\', '//srv/share', '\\\\?\\UNC\\srv\\share', '\\\\.\\C:\\']) {
    assert.equal(await workspaceProblem(p), WHOLE_DRIVE, p);
  }
  assert.equal(await workspaceProblem(project), '');
  assert.equal(await workspaceProblem(path.join(temp, 'not here')), 'Choose an existing project folder.');
  assert.equal(await workspaceProblem(42), 'Choose an existing project folder.');
});

test('resolveWorkspace never gives a whole drive: it uses the saved notebook, then the default one', async () => {
  for (const p of DRIVES) assert.equal(await resolveWorkspace(p), project, p);
  store.settings.set({ workspace: DRIVE }); // saved before whole drives were refused
  assert.equal(await resolveWorkspace(DRIVE), DEFAULT_NOTEBOOK);
  assert.equal(await resolveWorkspace(), DEFAULT_NOTEBOOK);
  assert.equal(await resolveWorkspace(other), other);
});

test('resolveWorkspaceSync (used where nothing can wait) never gives a whole drive either', () => {
  for (const p of DRIVES) assert.equal(resolveWorkspaceSync(p), project, p);
  store.settings.set({ workspace: DRIVE }); // saved before whole drives were refused
  assert.equal(resolveWorkspaceSync(DRIVE), DEFAULT_NOTEBOOK);
  assert.equal(resolveWorkspaceSync(), DEFAULT_NOTEBOOK);
  assert.equal(resolveWorkspaceSync(other), other);
});

test('a whole share is refused without being looked up on the network', async (t) => {
  // Looking up \\server\share makes Windows connect, and sign in, to that computer: it is refused as written instead.
  const SHARE = '\\\\srv\\share';
  const isShare = (p) => typeof p === 'string' && /^[\\/]{2}srv[\\/]share[\\/]?$/i.test(p);
  const looks = [];
  const { stat } = fs.promises, { statSync } = fs;
  t.mock.method(fs.promises, 'stat', function (p, ...rest) { if (isShare(p)) { looks.push(p); return Promise.reject(new Error('looked up')); } return stat.call(this, p, ...rest); });
  t.mock.method(fs, 'statSync', function (p, ...rest) { if (isShare(p)) { looks.push(p); throw new Error('looked up'); } return statSync.call(this, p, ...rest); });
  assert.equal(await workspaceProblem(SHARE), WHOLE_DRIVE);
  assert.equal(await resolveWorkspace(SHARE), project);
  assert.equal(resolveWorkspaceSync(SHARE), project);
  assert.equal(errorOf(await chat({ message: 'Hello', workspace: SHARE })), WHOLE_DRIVE);
  const c = newChat();
  assert.equal(errorOf(await chat({ conversationId: c.id, message: 'Hello', workspace: SHARE })), WHOLE_DRIVE);
  assert.equal((await request(`/api/conversations/${c.id}`, 'PATCH', { workspace: SHARE })).status, 400);
  assert.deepEqual(looks, []);
  assert.equal(runs.length, 0);
});

test('Settings refuses a whole drive as the default notebook and keeps the one saved', async () => {
  for (const p of DRIVES) {
    const r = await request('/api/settings', 'PUT', { workspace: p });
    assert.equal(r.status, 400, p);
    assert.equal(r.data.error, WHOLE_DRIVE);
  }
  assert.equal(store.settings.get().workspace, project);
  const ok = await request('/api/settings', 'PUT', { workspace: other });
  assert.equal(ok.status, 200);
  assert.equal(store.settings.get().workspace, other);
});

test('a whole drive saved in Settings before still loads, shown as the default notebook, and other settings still save', async () => {
  store.settings.set({ workspace: DRIVE });
  const status = await request('/api/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.settings.workspace, DEFAULT_NOTEBOOK);
  const named = await request('/api/settings', 'PUT', { userName: 'Sam' });
  assert.equal(named.status, 200);
  assert.equal(store.settings.get().userName, 'Sam');
});

test('a chat refuses a whole drive as its project folder and keeps its folder and the engine\'s memory', async () => {
  const c = newChat();
  c.sessions = { fake: 's1' }; store.conversations.save(c);
  for (const p of DRIVES) {
    const r = await request(`/api/conversations/${c.id}`, 'PATCH', { workspace: p });
    assert.equal(r.status, 400, p);
    assert.equal(r.data.error, WHOLE_DRIVE);
  }
  const saved = store.conversations.get(c.id);
  assert.equal(saved.workspace, project);
  assert.deepEqual(saved.sessions, { fake: 's1' });
});

test('a new chat is never started in a whole drive', async () => {
  const before = store.conversations.list().length;
  const events = await chat({ message: 'Hello', workspace: DRIVE });
  assert.equal(errorOf(events), WHOLE_DRIVE);
  assert.equal(store.conversations.list().length, before);
  assert.equal(runs.length, 0);
});

test('a message never moves a chat to a whole drive', async () => {
  const c = newChat();
  const events = await chat({ conversationId: c.id, message: 'Hello', workspace: DRIVE });
  assert.equal(errorOf(events), WHOLE_DRIVE);
  assert.equal(store.conversations.get(c.id).workspace, project);
  assert.equal(runs.length, 0);
});

test('a chat saved with a whole drive before still opens and can be renamed, but no reply or branch runs there until it gets a folder', async () => {
  const c = newChat(DRIVE);
  const opened = await request(`/api/conversations/${c.id}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.data.workspace, DRIVE);
  assert.ok((await request('/api/conversations')).data.some((x) => x.id === c.id));
  assert.equal((await request(`/api/conversations/${c.id}`, 'PATCH', { title: 'Renamed' })).status, 200);

  const events = await chat({ conversationId: c.id, message: 'Hello' });
  assert.match(errorOf(events), /whole drive/);
  assert.match(errorOf(events), /Choose a folder for this chat/);
  assert.equal(runs.length, 0);

  const count = store.conversations.list().length;
  const fork = await request(`/api/conversations/${c.id}/fork`, 'POST', {});
  assert.equal(fork.status, 400);
  assert.match(fork.data.error, /whole drive/);
  assert.equal(store.conversations.list().length, count);

  // The way out: choose a folder for the chat.
  assert.equal((await request(`/api/conversations/${c.id}`, 'PATCH', { workspace: project })).status, 200);
  const after = await chat({ conversationId: c.id, message: 'Hello' });
  assert.equal(errorOf(after), '');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].cwd, project);
});

test('listing exactly a whole drive is refused, and the files drawer never lists one', async () => {
  const strict = await request(`/api/folder/files?workspace=${encodeURIComponent(DRIVE)}&strict=1`);
  assert.equal(strict.status, 400);
  assert.equal(strict.data.error, WHOLE_DRIVE);
  const drawer = await request(`/api/folder/files?workspace=${encodeURIComponent(DRIVE)}`);
  assert.equal(drawer.status, 200);
  assert.equal(drawer.data.workspace, project);
});

test('the folder browser says when the open folder is a whole drive, so the picker can refuse it', async () => {
  const drive = await request(`/api/folder/browse?path=${encodeURIComponent(DRIVE)}`);
  assert.equal(drive.status, 200);
  assert.equal(drive.data.drive, true);
  const folder = await request(`/api/folder/browse?path=${encodeURIComponent(project)}`);
  assert.equal(folder.data.drive, false);
});

test('a schedule refuses a whole drive as its project folder', async () => {
  const recipe = store.recipes.upsert({ name: 'Drive check', assistantId: 'lumen', access: 'read', fields: [], template: 'Check' });
  const r = await request('/api/schedules', 'POST', { recipeId: recipe.id, values: {}, workspace: DRIVE, when: { kind: 'daily', time: '09:00' }, enabled: false });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, WHOLE_DRIVE);
});

test('a schedule saved with a whole drive before fails to run and starts no chat', async () => {
  const recipe = store.recipes.upsert({ name: 'Old drive check', assistantId: 'lumen', access: 'read', fields: [], template: 'Check' });
  const s = store.schedules.upsert({ recipeId: recipe.id, values: {}, workspace: DRIVE, when: { kind: 'daily', time: '09:00' }, allowEdit: false, enabled: false });
  const count = store.conversations.list().length;
  assert.equal((await request(`/api/schedules/${s.id}/run-now`, 'POST')).status, 202);
  const result = await finished(s.id);
  assert.equal(result.lastStatus, 'error');
  assert.match(result.lastError, /whole drive/);
  assert.equal(store.conversations.list().length, count);
  assert.equal(runs.length, 0);
});

test('a workflow run refuses a whole drive as its project folder', async () => {
  const pipeline = store.pipelines.all()[0];
  const r = await request('/api/runs', 'POST', { pipelineId: pipeline.id, name: 'Drive run', workspace: DRIVE, sources: ['notes.md'] });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, WHOLE_DRIVE);
});
