// Intent 80: a shared team library. Items in a folder everyone's Lumen reads are listed with ids starting "team-",
// cleaned like a saved item, skipped (and named) when not valid, too large or too many, and never bring their own file
// access. The last good read is kept while the folder can't be reached. Share with my team writes one file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-team-library-'));
const workspace = path.join(temp, 'project');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const registry = require('../providers');
const originalGet = registry.get;
const calls = [];
registry.get = (id) => id === 'fake' ? {
  id: 'fake', models: [], supportsResume: false,
  run: async (opts, emit) => { calls.push(opts); emit({ type: 'text', text: 'Hello from the test engine' }); },
  complete: async () => 'Test chat',
} : originalGet(id);
const server = require('../server');
const store = require('../lib/store');
const team = require('../lib/team-library');
let base;

const LIMITS = { ...team.LIMITS };
let n = 0;
// A fresh library folder for one test, with files given as { 'agents/x.json': value } (strings are written as they are).
function library(files = {}) {
  const dir = path.join(temp, `team ${++n}`);
  for (const [rel, v] of Object.entries(files)) {
    const f = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function api(url, { method = 'GET', body } = {}) {
  const r = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json', Connection: 'close' } : { Connection: 'close' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* NDJSON */ }
  return { status: r.status, body: data, text };
}
// Points Settings at `dir` (or none) and reads it.
async function useLibrary(dir) {
  const r = await api('/api/settings', { method: 'PUT', body: { teamLibrary: dir || '' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (await api('/api/team-library/refresh', { method: 'POST', body: {} })).body;
}

const AGENT = { id: 'abc-123', name: 'Release Buddy', emoji: '🚀', color: 'teal', tagline: 'Plans releases', instructions: 'You plan releases.', starters: ['Plan the release'], skills: ['excel', 'no-such-skill'], access: 'edit', builtin: true, foundry: { agent: 'x' }, tools: ['shell'], sharedBy: 'Ana', sharedAt: '2026-12-01T10:00:00.000Z' };

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', access: 'read' });
});
test.afterEach(async () => { Object.assign(team.LIMITS, LIMITS); await useLibrary(''); });
test.after(async () => {
  registry.get = originalGet;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

// ---- reading a folder

test('a valid agent file is listed with a team- id, marked shared, without its own access, Foundry or unknown fields', async () => {
  const dir = library({ 'agents/abc-123.json': AGENT });
  const r = await team.read(dir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.skipped, []);
  const [a] = r.items.assistants;
  assert.equal(a.id, 'team-abc-123');
  assert.equal(a.shared, true);
  assert.equal(a.name, 'Release Buddy');
  assert.equal(a.sharedBy, 'Ana');
  assert.equal(a.sharedAt, '2026-12-01T10:00:00.000Z');
  assert.equal('access' in a, false, 'a shared agent never brings its own file access');
  assert.equal('builtin' in a, false);
  assert.equal('foundry' in a, false, 'never runs in Microsoft Foundry');
  assert.equal('tools' in a, false, 'fields an agent never has are dropped');
  assert.deepEqual(a.skills, ['excel'], 'only the skills this install has');
});

test('the id comes from the file name, so a file can never take a built-in id or one of mine', async () => {
  const dir = library({ 'agents/lumen.json': { ...AGENT, id: 'lumen' }, 'tasks/t1.json': { id: 'requirements-refiner', name: 'Mine', template: 'Do {{x}}', fields: [{ key: 'x', label: 'X' }] }, 'prompts/p1.json': { id: 'p', text: 'Summarize [file]' } });
  const r = await team.read(dir);
  assert.deepEqual(r.items.assistants.map((x) => x.id), ['team-lumen']);
  assert.deepEqual(r.items.recipes.map((x) => x.id), ['team-t1']);
  assert.deepEqual(r.items.prompts.map((x) => x.id), ['team-p1']);
  assert.equal(r.items.prompts[0].title, 'Summarize [file]', 'a prompt without a title gets one from its text');
});

test('a file that is not JSON, not an item, badly named, too large, or one too many is skipped and named; the rest load', async () => {
  team.LIMITS.items = 2;
  const dir = library({
    'agents/good-1.json': AGENT, 'agents/good-2.json': AGENT, 'agents/good-3.json': AGENT, // the third is one too many
    'agents/broken.json': '{ not json',
    'agents/list.json': [1, 2],
    'agents/no-name.json': { instructions: 'x' },
    'agents/Has space.json': AGENT,
    'agents/CON.json': AGENT,
    'agents/big.json': JSON.stringify({ ...AGENT, instructions: 'x'.repeat(300 * 1024) }),
    'agents/notes.txt': 'not a Lumen file, left alone',
    'prompts/fine.json': { text: 'Draft [thing]' },
  });
  const r = await team.read(dir);
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.assistants.map((x) => x.id), ['team-good-1', 'team-good-2']);
  assert.equal(r.items.prompts.length, 1, 'other kinds still load');
  const why = Object.fromEntries(r.skipped.map((s) => [s.file, s.why]));
  assert.deepEqual(Object.keys(why).sort(), ['agents/CON.json', 'agents/Has space.json', 'agents/big.json', 'agents/broken.json', 'agents/good-3.json', 'agents/list.json', 'agents/no-name.json'].sort());
  assert.match(why['agents/broken.json'], /format Lumen saves/);
  assert.match(why['agents/big.json'], /256 KB/);
  assert.match(why['agents/good-3.json'], /more than 2 shared agents/);
  assert.match(why['agents/Has space.json'], /name/);
});

test('a guided task keeps only well-formed questions, and names a shared agent when this install lacks the one it was made for', async () => {
  const dir = library({
    'agents/helper-1.json': AGENT,
    'tasks/t.json': { name: 'Weekly', template: 'Report on {{topic}}', assistantId: 'helper-1', access: 'edit', fields: [{ key: 'topic', label: 'Topic', type: 'select', options: ['A', 'B'] }, { key: 'bad key"><img>', label: 'x' }, 'nope'] },
    'tasks/u.json': { name: 'Own agent', template: 'x', assistantId: 'requirements-refiner' },
  });
  const r = await team.read(dir);
  const t = r.items.recipes.find((x) => x.id === 'team-t');
  assert.equal(t.assistantId, 'team-helper-1');
  assert.equal('access' in t, false, 'a shared task never raises file access either');
  assert.deepEqual(t.fields, [{ key: 'topic', label: 'Topic', type: 'select', options: ['A', 'B'] }]);
  assert.equal(r.items.recipes.find((x) => x.id === 'team-u').assistantId, 'requirements-refiner', 'an agent this install has is kept');
});

test('a file reached through a link that leads outside the folder is not read', async (t) => {
  const outside = library({ 'secret.json': AGENT });
  const dir = library({ 'prompts/ok.json': { text: 'Hi' } });
  try { fs.symlinkSync(outside, path.join(dir, 'agents'), 'junction'); } catch { t.skip('links cannot be made here'); return; }
  const r = await team.read(dir);
  assert.equal(r.items.assistants.length, 0);
  assert.deepEqual(r.skipped.map((s) => [s.file, s.why]), [['agents/secret.json', 'leads outside the team library']]);
});

test('a folder that does not exist, or does not answer in time, gives no items and never throws', async () => {
  assert.deepEqual(await team.read(path.join(temp, 'nowhere')), { ok: false, folder: path.join(temp, 'nowhere'), error: 'missing' });
  team.LIMITS.opMs = 50;
  const realpath = fs.promises.realpath;
  fs.promises.realpath = () => new Promise(() => {}); // a share that never answers
  try { assert.equal((await team.read(library())).error, 'slow'); } finally { fs.promises.realpath = realpath; }
});

// ---- the lists, status and the last good read

test('the lists add the shared items after the person\'s own; Settings counts them and names skipped files', async () => {
  const before = (await api('/api/assistants')).body.length;
  const dir = library({ 'agents/abc-123.json': AGENT, 'tasks/t.json': { name: 'Weekly', template: 'x' }, 'prompts/p.json': { text: 'Hi [name]' }, 'prompts/bad.json': 'oops' });
  const st = await useLibrary(dir);
  assert.equal(st.configured, true);
  assert.equal(st.reachable, true);
  assert.deepEqual(st.counts, { agents: 1, tasks: 1, prompts: 1, skills: 0 });
  assert.deepEqual(st.skipped.map((s) => s.file), ['prompts/bad.json']);
  const agents = (await api('/api/assistants')).body;
  assert.equal(agents.length, before + 1);
  assert.equal(agents.at(-1).id, 'team-abc-123');
  assert.equal(agents.at(-1).shared, true);
  assert.ok((await api('/api/recipes')).body.some((r) => r.id === 'team-t' && r.shared));
  assert.ok((await api('/api/prompts')).body.some((p) => p.id === 'team-p' && p.shared));
  assert.deepEqual((await api('/api/team-library')).body.counts, { agents: 1, tasks: 1, prompts: 1, skills: 0 });
});

test('when the folder can\'t be reached, the last good read stays; a folder that never answered lists nothing', async () => {
  const dir = library({ 'agents/abc-123.json': AGENT });
  const first = await useLibrary(dir);
  fs.renameSync(dir, `${dir} gone`);
  const st = (await api('/api/team-library/refresh', { method: 'POST', body: {} })).body;
  assert.equal(st.reachable, false);
  assert.equal(st.readAt, first.readAt, 'showing what was read before');
  assert.ok((await api('/api/assistants')).body.some((a) => a.id === 'team-abc-123'));
  fs.renameSync(`${dir} gone`, dir);
  // Settings with a folder that is not there (as a hand-edited or restored settings.json may have): only local items.
  store.settings.set({ teamLibrary: path.join(temp, 'not there') });
  const none = (await api('/api/team-library/refresh', { method: 'POST', body: {} })).body;
  assert.equal(none.reachable, false);
  assert.equal(none.readAt, null);
  assert.equal((await api('/api/assistants')).body.some((a) => a.shared), false);
});

test('without a teamLibrary setting nothing changes: no shared items, status says not set up', async () => {
  const s = store.settings.get(); delete s.teamLibrary; store.settings.replace(s);
  const st = (await api('/api/team-library')).body;
  assert.equal(st.configured, false);
  assert.deepEqual(st.counts, { agents: 0, tasks: 0, prompts: 0, skills: 0 });
  for (const list of ['assistants', 'recipes', 'prompts']) assert.equal((await api(`/api/${list}`)).body.some((x) => x.shared || String(x.id).startsWith('team-')), false);
});

test('Settings refuses a folder that does not exist, a whole drive and Lumen\'s own data folder; Clear removes it', async () => {
  assert.equal((await api('/api/settings', { method: 'PUT', body: { teamLibrary: path.join(temp, 'missing') } })).status, 400);
  assert.equal((await api('/api/settings', { method: 'PUT', body: { teamLibrary: path.parse(temp).root } })).status, 400);
  assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: store.DATA } })).body.error, /Lumen's own folders/);
  assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: path.join(__dirname, '..', 'agents') } })).body.error, /Lumen's own folders/, 'the app folder');
  // Not a folder a chat may write to (the notebook, a chat's or Settings' other folders), nor inside or around one.
  const inNotebook = path.join(workspace, 'team'); fs.mkdirSync(inNotebook, { recursive: true });
  assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: inNotebook } })).body.error, /notebook/);
  assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: temp } })).body.error, /own folders|notebook/, 'a folder holding the notebook');
  const other = library(); store.settings.set({ extraFolders: [other] });
  try { assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: other } })).body.error, /notebook/); } finally { store.settings.set({ extraFolders: [] }); }
  // Links are followed: a junction to the data folder is the data folder.
  const link = path.join(temp, `link to data ${n}`);
  let linked = true;
  try { fs.symlinkSync(store.DATA, link, 'junction'); } catch { linked = false; }
  if (linked) assert.match((await api('/api/settings', { method: 'PUT', body: { teamLibrary: link } })).body.error, /Lumen's own folders/);
  assert.equal((await api('/api/settings', { method: 'PUT', body: { teamLibrary: 5 } })).status, 400);
  const dir = library();
  assert.equal((await api('/api/settings', { method: 'PUT', body: { teamLibrary: dir } })).body.teamLibrary, dir);
  assert.equal((await api('/api/settings', { method: 'PUT', body: { teamLibrary: null } })).body.teamLibrary, '');
});

// ---- shared items are read-only, and a chat uses them safely

test('a shared item can\'t be changed or deleted, and no item can be saved with a team- id', async () => {
  await useLibrary(library({ 'agents/abc-123.json': AGENT, 'prompts/p.json': { text: 'Hi' } }));
  for (const [method, url, body] of [['PUT', '/api/assistants/team-abc-123', { name: 'x' }], ['DELETE', '/api/assistants/team-abc-123'], ['PUT', '/api/prompts/team-p', { text: 'x' }], ['POST', '/api/prompts', { id: 'team-p', text: 'x' }]]) {
    const r = await api(url, { method, body });
    assert.equal(r.status, 400, `${method} ${url}`);
    assert.equal(r.body.error, "Shared items can't be changed here. Make your own copy first.");
  }
  // Make my own copy: the page posts the item without its id and shared marks.
  const { id, shared, sharedBy, sharedAt, ...rest } = (await api('/api/assistants')).body.find((a) => a.id === 'team-abc-123');
  const copy = (await api('/api/assistants', { method: 'POST', body: rest })).body;
  assert.ok(copy.id && !copy.id.startsWith('team-'));
  assert.equal(copy.shared, undefined);
  assert.equal(copy.name, 'Release Buddy');
  store.assistants.remove(copy.id);
});

test('a chat with a shared agent written with "access": "edit" starts at the person\'s default access, with its instructions', async () => {
  await useLibrary(library({ 'agents/abc-123.json': AGENT }));
  calls.length = 0;
  const r = await api('/api/chat', { method: 'POST', body: { message: 'Hello', assistantId: 'team-abc-123', workspace } });
  assert.equal(r.status, 200);
  const conv = JSON.parse(r.text.split('\n')[0]).conversation;
  assert.equal(conv.assistantId, 'team-abc-123');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].access, 'read', 'the default access, not the file\'s "edit"');
  assert.match(calls[0].systemPrompt, /You plan releases\./);
  assert.equal(calls[0].assistant.id, 'team-abc-123');
  assert.equal(store.conversations.get(conv.id).access, 'read');
  // The person can still raise it for that chat, as with any chat.
  calls.length = 0;
  await api('/api/chat', { method: 'POST', body: { conversationId: conv.id, message: 'Again', access: 'edit' } });
  assert.equal(calls[0].access, 'edit');
  // A chat can switch to a shared agent too; once it is no longer shared the chat carries on with Lumen.
  assert.equal((await api(`/api/conversations/${conv.id}`, { method: 'PATCH', body: { assistantId: 'lumen' } })).status, 200);
  assert.equal((await api(`/api/conversations/${conv.id}`, { method: 'PATCH', body: { assistantId: 'team-abc-123' } })).status, 200);
  await useLibrary('');
  assert.equal((await api(`/api/conversations/${conv.id}`, { method: 'PATCH', body: { assistantId: 'team-abc-123' } })).status, 400, 'no longer there to switch to');
  calls.length = 0;
  await api('/api/chat', { method: 'POST', body: { conversationId: conv.id, message: 'Still there?' } });
  assert.equal(calls[0].assistant.id, 'lumen');
});

test('a shared guided task can\'t be scheduled', async () => {
  await useLibrary(library({ 'tasks/t.json': { name: 'Weekly', template: 'x' } }));
  const r = await api('/api/schedules', { method: 'POST', body: { recipeId: 'team-t', when: { kind: 'interval', start: '2020-01-01T00:00', end: '2020-01-02T00:00', minutes: 60 } } });
  assert.equal(r.status, 400);
});

// ---- Share with my team

test('Share with my team writes one file that another install lists; an existing file is replaced only when asked', async () => {
  const dir = library();
  await useLibrary(dir);
  store.settings.set({ userName: 'Dana' });
  const mine = (await api('/api/prompts', { method: 'POST', body: { title: 'Sponsor summary', text: 'Summarize [file] for my sponsor', topic: 'Summarize' } })).body;
  const r = await api('/api/team-library/share', { method: 'POST', body: { kind: 'prompts', id: mine.id } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.file, `prompts/${mine.id}.json`);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'prompts')), [`${mine.id}.json`], 'one file, no temporary files left');
  const written = JSON.parse(fs.readFileSync(path.join(dir, 'prompts', `${mine.id}.json`), 'utf8'));
  assert.equal(written.text, 'Summarize [file] for my sponsor');
  assert.equal(written.sharedBy, 'Dana');
  assert.ok(!Number.isNaN(Date.parse(written.sharedAt)));
  // Another install reading the same folder lists it.
  const other = await team.read(dir);
  assert.deepEqual(other.items.prompts.map((p) => [p.id, p.title, p.sharedBy]), [[`team-${mine.id}`, 'Sponsor summary', 'Dana']]);
  // Sharing again says who shared it and when, and writes nothing until asked to replace it.
  await api(`/api/prompts/${mine.id}`, { method: 'PUT', body: { text: 'Changed text' } });
  const again = await api('/api/team-library/share', { method: 'POST', body: { kind: 'prompts', id: mine.id } });
  assert.equal(again.status, 409);
  assert.equal(again.body.exists.sharedBy, 'Dana');
  assert.equal(again.body.exists.sharedAt, written.sharedAt);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prompts', `${mine.id}.json`), 'utf8')).text, 'Summarize [file] for my sponsor');
  const replaced = await api('/api/team-library/share', { method: 'POST', body: { kind: 'prompts', id: mine.id, replace: true } });
  assert.equal(replaced.status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prompts', `${mine.id}.json`), 'utf8')).text, 'Changed text');
  store.prompts.remove(mine.id);
});

test('only my own items can be shared, and only with a team library set', async () => {
  const mine = (await api('/api/assistants', { method: 'POST', body: { name: 'Mine', instructions: 'x' } })).body;
  assert.match((await api('/api/team-library/share', { method: 'POST', body: { kind: 'assistants', id: mine.id } })).body.error, /team library folder in Settings/);
  const dir = library({ 'agents/abc-123.json': AGENT });
  await useLibrary(dir);
  assert.match((await api('/api/team-library/share', { method: 'POST', body: { kind: 'assistants', id: 'lumen' } })).body.error, /Built-in/);
  assert.equal((await api('/api/team-library/share', { method: 'POST', body: { kind: 'assistants', id: 'team-abc-123' } })).status, 400);
  assert.equal((await api('/api/team-library/share', { method: 'POST', body: { kind: 'pipelines', id: 'x' } })).status, 400);
  assert.equal((await api('/api/team-library/share', { method: 'POST', body: { kind: 'assistants', id: 'no-such' } })).status, 404);
  assert.equal((await api('/api/team-library/share', { method: 'POST', body: { kind: 'assistants', id: mine.id } })).status, 200);
  assert.ok(fs.existsSync(path.join(dir, 'agents', `${mine.id}.json`)));
  store.assistants.remove(mine.id);
});

test('GET /api/status does not wait for the team library', async () => {
  team.LIMITS.opMs = 3000;
  const realpath = fs.promises.realpath;
  let release;
  fs.promises.realpath = () => new Promise((resolve) => { release = resolve; }); // the folder hangs
  try {
    const dir = library();
    store.settings.set({ teamLibrary: dir });
    const reading = api('/api/team-library/refresh', { method: 'POST', body: {} });
    const t0 = Date.now();
    assert.equal((await api('/api/status?fast=1')).status, 200);
    assert.equal((await api('/api/assistants')).status, 200);
    assert.ok(Date.now() - t0 < 1500, 'answered while the read hangs');
    fs.promises.realpath = realpath; release?.(dir);
    await reading;
  } finally { fs.promises.realpath = realpath; }
});

test('a folder that hangs is looked at once: later reads and shares answer at once until that look comes back', async () => {
  team.LIMITS.opMs = 50;
  const dir = library({ 'prompts/p.json': { text: 'Hi' } });
  store.settings.set({ teamLibrary: dir });
  const mine = (await api('/api/prompts', { method: 'POST', body: { text: 'Mine' } })).body;
  const realpath = fs.promises.realpath;
  let calls = 0, release;
  fs.promises.realpath = (p, ...rest) => {
    if (path.resolve(String(p)).toLowerCase().startsWith(dir.toLowerCase())) { calls += 1; return new Promise((resolve) => { release = () => resolve(p); }); }
    return realpath(p, ...rest);
  };
  try {
    for (let i = 0; i < 3; i++) assert.equal((await api('/api/team-library/refresh', { method: 'POST', body: {} })).body.reachable, false);
    for (let i = 0; i < 2; i++) assert.equal((await api('/api/team-library/share', { method: 'POST', body: { kind: 'prompts', id: mine.id } })).status, 503);
    assert.equal((await team.read(dir)).error, 'slow');
    assert.equal(calls, 1, 'only the first look was started');
  } finally { fs.promises.realpath = realpath; }
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await api('/api/team-library/refresh', { method: 'POST', body: {} })).body.reachable, true, 'once it answers, the folder is read again');
  store.prompts.remove(mine.id);
});

test('a shared agent file never names a skill of the reader\'s own (my-…), even one this install has', () => {
  const item = team.cleanShared('assistants', { name: 'Status agent', skills: ['my-status', 'excel', 'team-status'] }, 'status-agent', new Set(['my-status', 'excel', 'team-status']));
  assert.deepEqual(item.skills, ['excel', 'team-status']);
});

test('a shared item\'s category that names one of the pages\' own tabs is dropped; saving keeps no sharedBy or sharedAt', async () => {
  const r = await team.read(library({ 'agents/a.json': { ...AGENT, category: 'Shared' }, 'tasks/t.json': { name: 'T', template: 'x', category: 'Scheduled' }, 'agents/b.json': { ...AGENT, category: 'Analysis' } }));
  assert.equal(r.items.assistants.find((a) => a.id === 'team-a').category, undefined);
  assert.equal(r.items.assistants.find((a) => a.id === 'team-b').category, 'Analysis');
  assert.equal(r.items.recipes[0].category, undefined);
  const saved = (await api('/api/prompts', { method: 'POST', body: { text: 'x', sharedBy: 'Someone', sharedAt: '2026-01-01', shared: true } })).body;
  assert.equal('sharedBy' in saved || 'sharedAt' in saved || 'shared' in saved, false);
  store.prompts.remove(saved.id);
});

test('only skills of yours can be shared; a team or built-in skill is refused', async () => {
  const userSkills = require('../lib/user-skills');
  const dir = library({});
  await useLibrary(dir);
  const share = (id, extra = {}) => api('/api/team-library/share', { method: 'POST', body: { kind: 'skills', id, ...extra } });
  assert.equal((await share('team-x')).status, 400);
  assert.equal((await share('excel')).status, 400);
  assert.equal((await share(undefined)).status, 400);
  assert.equal((await share('my-no-such-skill')).status, 404);
  const folder = path.join(userSkills.skillsDir(), 'my-route-skill');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\ntitle: Route skill\n---\n\nBody\n');
  userSkills.clearCache();
  try {
    const r = await share('my-route-skill');
    assert.equal(r.status, 200, r.text);
    assert.ok(fs.existsSync(path.join(dir, 'skills', 'route-skill', '.shared.json')));
    const same = await share('my-route-skill');
    assert.equal(same.status, 200, 'the library holds exactly these files: no question');
    assert.equal(same.body.unchanged, true);
    fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\ntitle: Route skill\n---\n\nBetter body\n');
    userSkills.clearCache();
    const again = await share('my-route-skill');
    assert.equal(again.status, 409);
    assert.ok(again.body.exists.sharedAt);
    assert.ok(again.body.exists.sharedBy);
    assert.equal(again.body.exists.mine, true, 'shared earlier by this same person');
    assert.equal((await share('my-route-skill', { replace: true })).status, 200);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); userSkills.clearCache(); }
});
