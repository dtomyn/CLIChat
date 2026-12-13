// Other folders a chat can use besides its project folder: the rules for which folders may be added, how a chat's list
// of folders is put together, which files belong to the chat, and saving the lists for a chat and in Settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-extra-folders-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const { chatFolders, cleanFolders, folderFile, folderProblem, isDriveRoot, missingFolders, rootOf, samePath } = require('../lib/server/workspace');

const project = path.join(temp, 'project');
const team = path.join(temp, 'team');
const shared = path.join(temp, 'shared');
const outside = path.join(temp, 'outside');
const missing = path.join(temp, 'unplugged drive');
for (const d of [project, team, shared, outside]) fs.mkdirSync(d);
fs.writeFileSync(path.join(project, 'a.md'), 'a');
fs.writeFileSync(path.join(team, 'budget.md'), 'b');
fs.writeFileSync(path.join(outside, 'secret.md'), 's');

test('isDriveRoot recognises whole drives and shares', () => {
  for (const p of ['C:\\', 'C:', '\\\\srv\\share', '\\\\srv\\share\\']) assert.equal(isDriveRoot(p), true, p);
  assert.equal(isDriveRoot(path.parse(temp).root), true);
  for (const p of ['C:\\Team', '\\\\srv\\share\\Team', temp]) assert.equal(isDriveRoot(p), false, p);
});

test('samePath ignores a trailing separator, and letter case on Windows', () => {
  assert.equal(samePath(team, team + path.sep), true);
  assert.equal(samePath(team, team.toUpperCase()), process.platform === 'win32');
  assert.equal(samePath(team, shared), false);
});

test('cleanFolders keeps one copy of the same folder written differently', { skip: process.platform !== 'win32' && 'letter case matters elsewhere' }, () => {
  const r = cleanFolders([team + path.sep, team.toUpperCase()], { workspace: project });
  assert.equal(r.error, '');
  assert.deepEqual(r.folders, [team]);
});

test('cleanFolders refuses a whole drive, a missing folder and the project folder, with the exact messages', () => {
  assert.equal(cleanFolders([path.parse(temp).root], { workspace: project }).error, 'Choose a folder, not a whole drive.');
  assert.equal(cleanFolders([missing], { workspace: project }).error, "That folder doesn't exist.");
  assert.equal(cleanFolders(['relative\\folder'], { workspace: project }).error, "That folder doesn't exist.");
  assert.equal(cleanFolders([project], { workspace: project }).error, "That's already this chat's project folder.");
  assert.equal(folderProblem(team, project), '');
});

test('cleanFolders keeps a stored folder that can\'t be found, so other changes still save', () => {
  const r = cleanFolders([missing, team], { previous: [missing], workspace: project });
  assert.equal(r.error, '');
  assert.deepEqual(r.folders, [missing, team]);
});

test('cleanFolders drops entries that are not text, as stored lists from older or hand-edited files may hold', () => {
  assert.deepEqual(cleanFolders([42, null, team, { p: team }], { workspace: project, previous: [null] }), { folders: [team], error: '' });
});

test('chatFolders leaves out stored entries that are whole drives, relative paths or not text', () => {
  const conv = { workspace: project, extraFolders: [path.parse(temp).root, 'test', 42, team] };
  assert.deepEqual(chatFolders(conv, { extraFolders: 'C:\\' }), [project, team]);
  assert.deepEqual(chatFolders({ workspace: project, extraFolders: 5 }, { extraFolders: [shared] }), [project, shared]);
});

test('cleanFolders refuses more than 20', () => {
  const many = Array.from({ length: 21 }, (_, i) => { const d = path.join(temp, `many-${i}`); fs.mkdirSync(d, { recursive: true }); return d; });
  assert.equal(cleanFolders(many, { workspace: project }).error, 'Lumen can use at most 20 other folders.');
  assert.equal(cleanFolders(many.slice(0, 20), { workspace: project }).folders.length, 20);
});

test('cleanFolders treats anything but a list as no folders', () => {
  assert.deepEqual(cleanFolders(undefined, { workspace: project }), { folders: [], error: '' });
  assert.deepEqual(cleanFolders('C:\\Team', { workspace: project }), { folders: [], error: '' });
});

test('chatFolders puts the project folder first and skips folders that can\'t be found', () => {
  assert.deepEqual(chatFolders({ workspace: project, extraFolders: [team, missing, shared] }, { extraFolders: [shared, team + path.sep] }), [project, team, shared]);
  assert.deepEqual(chatFolders({ workspace: project }, {}), [project]); // older chats and settings have no list
});

test('folderFile accepts files in any of the chat\'s folders and refuses the rest', () => {
  const folders = [project, team];
  assert.equal(folderFile('a.md', folders), path.join(project, 'a.md'));
  assert.equal(folderFile(path.join(team, 'budget.md'), folders), path.join(team, 'budget.md'));
  assert.equal(folderFile(path.join(outside, 'secret.md'), folders), null);
  assert.equal(folderFile(path.join(team, '..', 'outside', 'secret.md'), folders), null);
  assert.equal(folderFile(path.join(team, 'nothing-here.md'), folders), null);
  assert.equal(folderFile(42, folders), null);
});

test('folderFile refuses a file reached through a link in another folder that leads outside', () => {
  const link = path.join(team, 'out');
  fs.symlinkSync(outside, link, 'junction');
  assert.equal(folderFile(path.join(link, 'secret.md'), [project, team]), null);
});

test('rootOf picks the first folder that holds the file', () => {
  const inner = path.join(project, 'inner');
  fs.mkdirSync(inner, { recursive: true });
  assert.equal(rootOf(path.join(team, 'budget.md'), [project, team]), team);
  assert.equal(rootOf(path.join(inner, 'x.md'), [project, inner]), project);
  assert.equal(rootOf(path.join(outside, 'secret.md'), [project, team]), null);
});

// ---- Saving the lists ----
const server = require('../server');
const store = require('../lib/store');
let base;
async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
// The app's state module (no imports, no page needed), loaded as the browser would.
const loadState = () => import(`data:text/javascript;base64,${Buffer.from(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'state.js'), 'utf8')).toString('base64')}`);
const patchChat = (id, body) => request(`/api/conversations/${id}`, 'PATCH', body);
const newConversation = () => store.conversations.create({ assistantId: 'lumen', workspace: project, access: 'read' });
test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace: project });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('a chat\'s other folders are saved, cleaned and returned', async () => {
  const c = newConversation();
  const r = await patchChat(c.id, { extraFolders: [team, team + path.sep] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.extraFolders, [team]);
  assert.deepEqual(store.conversations.get(c.id).extraFolders, [team]);
});

test('a whole drive is refused with a plain message', async () => {
  const c = newConversation();
  const r = await patchChat(c.id, { extraFolders: [path.parse(temp).root] });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'Choose a folder, not a whole drive.');
  assert.equal(store.conversations.get(c.id).extraFolders, undefined);
});

test('moving a chat\'s project folder to one of its other folders removes it from the list', async () => {
  const c = newConversation();
  await patchChat(c.id, { extraFolders: [team, shared] });
  const r = await patchChat(c.id, { workspace: team });
  assert.equal(r.status, 200);
  assert.equal(r.data.workspace, team);
  assert.deepEqual(r.data.extraFolders, [shared]);
});

test('every-chat folders are saved in Settings', async () => {
  const r = await request('/api/settings', 'PUT', { extraFolders: [shared] });
  assert.equal(r.status, 200);
  const status = await request('/api/status');
  assert.deepEqual(status.data.settings.extraFolders, [shared]);
  const bad = await request('/api/settings', 'PUT', { extraFolders: [missing] });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, "That folder doesn't exist.");
  await request('/api/settings', 'PUT', { extraFolders: [] });
});

test('listing a folder that can\'t be found says so instead of listing another folder', async () => {
  const strict = await request(`/api/folder/files?workspace=${encodeURIComponent(missing)}&strict=1`);
  assert.equal(strict.status, 404);
  assert.equal(strict.data.error, "That folder can't be found.");
  const old = await request(`/api/folder/files?workspace=${encodeURIComponent(missing)}`);
  assert.equal(old.status, 200); // without strict the default notebook is listed, as before
  const ok = await request(`/api/folder/files?workspace=${encodeURIComponent(team)}&strict=1`);
  assert.equal(ok.status, 200);
  assert.ok(ok.data.files.some((f) => f.name === 'budget.md'));
});

test('changing a chat\'s other folders keeps the engine\'s memory of the chat', async () => {
  const c = newConversation();
  c.sessions = { fake: 's1' }; store.conversations.save(c);
  await patchChat(c.id, { extraFolders: [team] });
  assert.deepEqual(store.conversations.get(c.id).sessions, { fake: 's1' });
});

test('checking files covers the chat\'s folders as the server knows them, never a list the request names', async () => {
  const c = newConversation();
  await patchChat(c.id, { extraFolders: [team] });
  const budget = path.join(team, 'budget.md'), secret = path.join(outside, 'secret.md');
  const chat = await request('/api/file-status', 'POST', { conversationId: c.id, paths: ['a.md', budget, secret] });
  assert.deepEqual(chat.data.exists, [true, true, false]);
  assert.equal(typeof chat.data.mtime[1], 'number');
  const named = await request('/api/file-status', 'POST', { workspace: project, folders: [team, outside], paths: [budget, secret] });
  assert.deepEqual(named.data.exists, [false, false]);
  await request('/api/settings', 'PUT', { extraFolders: [team] });
  try {
    const draft = await request('/api/file-status', 'POST', { workspace: project, paths: [budget] }); // Review Focus 3
    assert.deepEqual(draft.data.exists, [true]);
  } finally { await request('/api/settings', 'PUT', { extraFolders: [] }); }
});

test('a branch keeps the chat\'s other folders, so its pins and files in them still work', async () => {
  const c = newConversation();
  await patchChat(c.id, { extraFolders: [team], pinned_files: [path.join(team, 'budget.md')] });
  const r = await request(`/api/conversations/${c.id}/fork`, 'POST', {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.extraFolders, [team]);
  assert.deepEqual(r.data.pinned_files, [path.join(team, 'budget.md')]);
});

test('the app\'s own list of a chat\'s folders tolerates junk in stored lists', async () => {
  const { S, chatFolders: uiFolders } = await loadState();
  S.settings = { workspace: project, extraFolders: 'C:\\Shared' };
  assert.deepEqual(uiFolders({ workspace: project, extraFolders: 5 }), [project]);
  S.settings = { workspace: project, extraFolders: [shared, 7] };
  assert.deepEqual(uiFolders({ workspace: project, extraFolders: [team, null] }), [project, team, shared]);
});

test('Settings refuses the default notebook as an every-chat folder, in its own words', async () => {
  const r = await request('/api/settings', 'PUT', { extraFolders: [project] });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, "That's already your default notebook.");
  assert.equal(cleanFolders([project], { workspace: project }).error, "That's already this chat's project folder.");
});

test('a file card names the folder a file was saved to', async () => {
  const { S, savedTo } = await loadState();
  S.settings = { workspace: project, extraFolders: [shared] };
  const conv = { workspace: project, extraFolders: [team] };
  assert.equal(savedTo(path.join(project, 'a.md'), conv), 'your project folder');
  assert.equal(savedTo(path.join(team, 'budget.md'), conv), 'team');
  assert.equal(savedTo(path.join(shared, 'x.md'), conv), 'shared'); // an every-chat folder (Review Focus 1)
});

test('missingFolders lists the stored other folders that can\'t be found now', () => {
  assert.deepEqual(missingFolders({ workspace: project, extraFolders: [team, missing, 'relative', 42] }, { extraFolders: [missing, shared] }), [missing]);
});

test('a chat is sent with its other folders that can\'t be found now, and never stores that list', async () => {
  const gone = path.join(temp, 'gone soon');
  fs.mkdirSync(gone);
  const c = newConversation();
  const saved = await patchChat(c.id, { extraFolders: [team, gone] });
  assert.deepEqual(saved.data.missingFolders, []);
  fs.rmSync(gone, { recursive: true });
  const r = await request(`/api/conversations/${c.id}`);
  assert.deepEqual(r.data.missingFolders, [gone]);
  assert.equal('missingFolders' in store.conversations.get(c.id), false);
});

test('the folder pill counts only folders that can be found and marks the rest in its tooltip', async () => {
  const { S, pillFolders } = await loadState();
  S.settings = { workspace: project, extraFolders: [] };
  const conv = { workspace: project, extraFolders: [team, missing], missingFolders: [missing] };
  assert.deepEqual(pillFolders(conv), { more: 1, title: [project, team, `${missing} (can't be found)`].join('\n') });
});

test('isDriveRoot also recognises the long-path spelling of a share', () => {
  for (const p of ['\\\\?\\UNC\\srv\\share', '\\\\?\\UNC\\srv\\share\\', '//?/UNC/srv/share', '\\\\?\\C:\\', '\\\\.\\C:\\']) assert.equal(isDriveRoot(p), true, p);
  for (const p of ['\\\\?\\UNC\\srv\\share\\Team', '\\\\?\\C:\\Team']) assert.equal(isDriveRoot(p), false, p);
});
