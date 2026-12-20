// Possibly out of date (plan 29, task 4): what changed, what refers to it, the map_stale tool, the map routes that list
// and check links, the message "Draft an update" sends (public/js/stale-prompt.js) and the "What's out of date?" prompt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-stale-alerts-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
process.env.LUMEN_NO_MAP_WATCH = '1';
process.env.OFFICE_MCP_ROOT = workspace;
delete process.env.OFFICE_MCP_READONLY;
delete process.env.OFFICE_MCP_FOLDERS;

const server = require('../server');
const store = require('../lib/store');
const { refresh } = require('../tools/program-map/build');
const changes = require('../tools/program-map/changes');
const { TOOLS } = require('../tools/office-mcp');
const { officeLabel } = require('../lib/tool-labels');

const ROOT = path.join(__dirname, '..');
const loadPrompt = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(ROOT, 'public/js/stale-prompt.js'), 'utf8'))}`);

const REQS = '## BR-1 Fees\nFee is $10.\n\n## BR-2 Refunds\nNo refunds.\n';
const DESIGN = '## FD-1 Pay\nImplements BR-1 and BR-2.\n';
const STORIES = '## US-1 Pay online\nAs an applicant I pay the fee from BR-1.\n';
let base;

const write = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text);
/** A notebook folder in the workspace, mapped once (the baseline), then BR-1 edited and mapped again. */
async function changedFolder(name) {
  const dir = path.join(temp, name); // beside the workspace, so map_stale's map of the workspace never sees it
  fs.mkdirSync(dir, { recursive: true });
  write(dir, 'Reqs.md', REQS); write(dir, 'Design.md', DESIGN); write(dir, 'Stories.md', STORIES);
  await refresh(dir);
  write(dir, 'Reqs.md', REQS.replace('$10', '$12'));
  return { dir, r: await refresh(dir) };
}
const req = async (url, method = 'GET', body) => {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: JSON.parse(await res.text()) };
};

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Dana Lee' });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('staleGroups: one group per changed item, with what refers to it', async () => {
  const { r } = await changedFolder('groups');
  const groups = changes.staleGroups(r.index, changes.staleLinks(r.index, changes.loadChecks(r.index.root)));
  assert.equal(groups.length, 1);
  const [g] = groups;
  assert.equal(g.source.id, 'BR-1');
  assert.equal(g.source.file, 'Reqs.md');
  assert.equal(g.source.site.heading, 'BR-1 Fees');
  assert.equal(g.source.oldBody, 'Fee is $10.');
  assert.equal(g.source.newBody, 'Fee is $12.');
  assert.ok(g.source.detectedAt);
  assert.deepEqual(g.citing.map((c) => c.id).sort(), ['FD-1', 'US-1']);
  const fd = g.citing.find((c) => c.id === 'FD-1');
  assert.deepEqual({ key: fd.key, family: fd.family, kind: fd.kind, file: fd.file, editedSince: fd.editedSince }, { key: 'FD-1→BR-1', family: 'FD', kind: 'Functional design', file: 'Design.md', editedSince: false });
  assert.equal(fd.site.heading, 'FD-1 Pay');
});

test('staleGroups: newest change first', () => {
  const index = { nodes: { A: { id: 'A', defs: [] }, B: { id: 'B', defs: [] }, X: { id: 'X', family: 'FD', kind: 'Functional design', defs: [] } } };
  const link = (to, at) => ({ from: 'X', to, site: { file: 'x.md' }, change: { id: to, file: 'r.md', site: { file: 'r.md' }, oldBody: 'a', newBody: 'b', detectedAt: at }, editedSince: false });
  const groups = changes.staleGroups(index, [link('A', '2026-01-01T00:00:00Z'), link('B', '2026-02-01T00:00:00Z')]);
  assert.deepEqual(groups.map((g) => g.source.id), ['B', 'A']);
});

test('map_stale refreshes the map and groups what may be out of date', async () => {
  const dir = workspace;
  write(dir, 'Reqs.md', REQS); write(dir, 'Design.md', DESIGN);
  const tool = TOOLS.find((t) => t.name === 'map_stale');
  assert.ok(tool, 'map_stale is registered');
  const first = await tool.run({});
  assert.equal(first.count, 0, 'the first build raises nothing');
  write(dir, 'Reqs.md', REQS.replace('No refunds.', 'Refunds within 30 days.'));
  const out = await tool.run({});
  assert.equal(out.count, 1);
  assert.equal(out.groups[0].source.id, 'BR-2');
  assert.equal(out.groups[0].source.newBody, 'Refunds within 30 days.');
  assert.equal(out.groups[0].citing[0].id, 'FD-1');
  assert.equal(officeLabel('map_stale', {}).label, 'Checking what may be out of date');
});

test('the map routes list what may be out of date, count it, and record a person\'s check', async () => {
  const { dir } = await changedFolder('routes');
  const ws = encodeURIComponent(dir);
  const list = await req(`/api/map/stale?workspace=${ws}`);
  assert.equal(list.status, 200);
  assert.equal(list.data.groups.length, 1);
  const g = list.data.groups[0];
  assert.equal(g.source.id, 'BR-1');
  assert.ok(g.source.diff.some((d) => d.change === 'changed' && d.before === 'Fee is $10.' && d.after === 'Fee is $12.'), 'the diff the See changes table shows');
  assert.deepEqual((await req(`/api/map/stale/count?workspace=${ws}`)).data, { count: 2 });

  assert.equal((await req('/api/map/checked', 'POST', { workspace: dir, keys: ['FD-1→BR-1'], how: 'applied' })).status, 400, 'only "reviewed" from a click');
  assert.equal((await req('/api/map/checked', 'POST', { workspace: dir, keys: 'FD-1→BR-1', how: 'reviewed' })).status, 400);
  const done = await req('/api/map/checked', 'POST', { workspace: dir, keys: ['FD-1→BR-1'], how: 'reviewed' });
  assert.equal(done.status, 200);
  assert.deepEqual(done.data, { ok: true, count: 1 });
  const check = changes.loadChecks(dir)['FD-1→BR-1'];
  assert.deepEqual({ how: check.how, by: check.by }, { how: 'reviewed', by: 'Dana Lee' });
  assert.deepEqual((await req(`/api/map/stale/count?workspace=${ws}`)).data, { count: 1 });

  const history = await req(`/api/map/changes?workspace=${ws}&id=BR-1`);
  assert.equal(history.data.changes.length, 1);
  assert.equal(history.data.changes[0].newBody, 'Fee is $12.');
});

test('the count is 0 for a folder with no map yet, and is never built by asking', async () => {
  const dir = path.join(temp, 'unmapped');
  fs.mkdirSync(dir);
  write(dir, 'Reqs.md', REQS);
  assert.deepEqual((await req(`/api/map/stale/count?workspace=${encodeURIComponent(dir)}`)).data, { count: 0 });
  assert.ok(!fs.existsSync(path.join(dir, '.lumen')));
});

test('staleUpdatePrompt: built in code from the old and new text', async () => {
  const { staleUpdatePrompt, draftAgent } = await loadPrompt();
  const group = { source: { id: 'BR-4', file: 'Docs/BRD.md', site: { file: 'Docs/BRD.md', heading: '3.2 Fees' }, oldBody: 'Fee is $10.\nPaid online.', newBody: 'Fee is $12.\nPaid online.' } };
  const item = { id: 'FD-12', key: 'FD-12→BR-4', family: 'FD', file: 'Design.md', site: { file: 'Design.md', heading: 'FD-12 Pay' } };
  assert.equal(staleUpdatePrompt(group, item), [
    'BR-4 changed in Docs/BRD.md › 3.2 Fees.',
    'Before:',
    '> Fee is $10.',
    '> Paid online.',
    'Now:',
    '> Fee is $12.',
    '> Paid online.',
    'FD-12 in Design.md › FD-12 Pay refers to it. Check whether it still holds.',
    'If it needs changing and is a Markdown section, call propose_section_update with the whole new section.',
    'If it is a workbook row, use the matching propose tool. If it is Word, give the new text to paste.',
    'If it still holds, say so in one sentence and why.',
    'If you call propose_section_update, pass links: ["FD-12→BR-4"].',
  ].join('\n'));
  // A workbook cell, a definition that was removed, and a document that refers to it.
  const removed = { source: { id: 'BR-5', file: 'Reqs.xlsx', site: { file: 'Reqs.xlsx', at: 'Reqs!A5' }, oldBody: 'Old', newBody: null } };
  const text = staleUpdatePrompt(removed, { id: 'DOC:Plans/START.md', key: 'DOC:Plans/START.md→BR-5', family: 'DOC', file: 'Plans/START.md', site: { file: 'Plans/START.md', heading: 'Scope' } });
  assert.match(text, /^BR-5 changed in Reqs\.xlsx › Reqs!A5\.\n/);
  assert.match(text, /\nNow:\n> \(It is no longer in the file\.\)\n/);
  assert.match(text, /\nSTART\.md in Plans\/START\.md › Scope refers to it\./);
  assert.match(text, /\nIf you call propose_section_update, pass links: \["DOC:Plans\/START\.md→BR-5"\]\.$/, 'the exact key, not one built from the file name');
  assert.match(staleUpdatePrompt({ source: { id: 'BR-6', file: 'R.md', site: null, oldBody: null, newBody: 'New' } }, item), /\nBefore:\n> \(Lumen has no record of the earlier text\.\)\n/);

  const agents = { FD: 'functional-designer', TD: 'technical-designer', US: 'story-writer', TC: 'test-designer', CTRL: 'security-control-mapper', CIA: 'change-impact-analyst', REQ: 'lumen', DOC: 'lumen', RAID: 'lumen' };
  for (const [family, agent] of Object.entries(agents)) assert.equal(draftAgent({ family }), agent, family);
  assert.equal(draftAgent({}), 'lumen');
});

test('the program-map skill lists map_stale and propose_section_update', () => {
  const skill = require('../lib/skills').all().find((s) => s.id === 'program-map');
  assert.ok(skill.readTools.includes('map_stale'));
  assert.ok(skill.writeTools.includes('propose_section_update'));
  assert.match(skill.body, /map_stale/);
  assert.match(skill.body, /propose_section_update/);
});

test('the "What\'s out of date?" prompt asks for map_stale', () => {
  const recipes = require('../defaults/recipes.json');
  const r = recipes.find((x) => x.id === 'stale-docs');
  assert.ok(r);
  assert.deepEqual({ name: r.name, emoji: r.emoji, assistantId: r.assistantId, access: r.access, fields: r.fields, builtin: r.builtin }, { name: "What's out of date?", emoji: '🧭', assistantId: 'traceability-analyst', access: 'read', fields: [], builtin: true });
  // Prompts carry no skills of their own, so the prompt goes to an agent that has the program map tools.
  assert.ok(require('../lib/builtin-agents').all().find((a) => a.id === r.assistantId).skills.includes('program-map'));
  assert.match(r.template, /map_stale/);
  const keys = Object.keys(recipes.find((x) => x.id === 'ado-my-work')).sort();
  assert.deepEqual(Object.keys(r).sort(), keys, 'the same shape as the other prompts');
});

test('a new chat can start with extra skills (Draft an update turns on the program map tools)', async () => {
  let tools = null;
  require('../providers').providers.fake = { id: 'fake', name: 'Test engine', models: [], detect: async () => ({ available: true }), complete: async () => 'Test chat',
    async run(opts, emit) { tools = opts.tools; emit({ type: 'text', text: 'hi' }); } };
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Say "hi"', assistantId: 'story-writer', access: 'edit', workspace, skills: ['program-map', 'no-such-skill', 42] }) });
  const text = await res.text();
  const id = JSON.parse(text.split('\n').find((l) => l.includes('"conversation"'))).conversation.id;
  const conv = store.conversations.get(id);
  assert.deepEqual(conv.skills, ['program-map']);
  assert.equal(conv.assistantId, 'story-writer');
  assert.ok(tools.allow.some((a) => a.tool === 'propose_section_update'), 'the drafting tool is on');
  assert.ok(tools.allow.some((a) => a.tool === 'map_stale'));
});

test('"Ask about this" on the Program map turns on the program map tools, as Draft an update does', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/map.js'), 'utf8');
  const ask = src.slice(src.indexOf('function ask()'), src.indexOf('function bind()'));
  assert.match(ask, /sendMessage\(\{.*skills: \['program-map'\]/);
  assert.match(src, /const fullPath = \(file\) => [^\n]*folderOf\(\)/, 'files are attached from the folder the server chose when Settings has none');
});

test('the map routes: a ripple depth of 0 is one step, and a changed saved map is read again', async () => {
  const dir = path.join(temp, 'routes-depth');
  fs.mkdirSync(dir);
  write(dir, 'Reqs.md', REQS); write(dir, 'Design.md', DESIGN); write(dir, 'Stories.md', '## US-1 Pay online\nBuilt from FD-1.\n');
  await refresh(dir);
  const ws = encodeURIComponent(dir);
  assert.equal((await req(`/api/map/ripple?workspace=${ws}&id=BR-1&depth=0`)).data.layers.length, 1);
  assert.equal((await req(`/api/map/ripple?workspace=${ws}&id=BR-1`)).data.layers.length, 2);
  const before = (await req(`/api/map?workspace=${ws}`)).data.nodes;
  assert.equal((await req(`/api/map?workspace=${ws}`)).data.nodes, before);
  write(dir, 'Tests.md', '## TC-1 Pay\nChecks US-1.\n');
  await refresh(dir); // saved outside the routes, as the tools and the timer do
  assert.equal((await req(`/api/map?workspace=${ws}`)).data.nodes, before + 2, 'TC-1 and its document');
});

test('the map routes map the folder asked for, and refuse one that cannot be used instead of mapping another', async () => {
  const dir = path.join(temp, 'chosen');
  fs.mkdirSync(dir);
  write(dir, 'Reqs.md', REQS);
  const built = await req(`/api/map/build?workspace=${encodeURIComponent(dir)}`, 'POST');
  assert.equal(built.status, 200);
  assert.equal(built.data.workspace, dir);
  assert.equal((await req('/api/map')).data.workspace, store.settings.get().workspace || workspace, 'no folder named: the default notebook');

  const gone = path.join(temp, 'no-such-folder');
  for (const url of ['/api/map', '/api/map/columns', '/api/map/node?id=BR-1&', '/api/map/stale', '/api/map/findings']) {
    const sep = url.includes('?') ? '' : '?';
    const r = await req(`${url}${sep}workspace=${encodeURIComponent(gone)}`);
    assert.equal(r.status, 400, url);
    assert.equal(r.data.folderProblem, true);
    assert.match(r.data.error, /can't find the folder/);
  }
  const build = await req(`/api/map/build?workspace=${encodeURIComponent(gone)}`, 'POST');
  assert.equal(build.status, 400);
  assert.ok(!fs.existsSync(gone), 'nothing is created');
  const drive = await req(`/api/map/build?workspace=${encodeURIComponent(path.parse(dir).root)}`, 'POST');
  assert.equal(drive.status, 400);
  assert.match(drive.data.error, /whole drive/);
  assert.equal((await req(`/api/map?workspace=${encodeURIComponent('relative/folder')}`)).status, 400);
  assert.equal((await req('/api/map/checked', 'POST', { workspace: gone, keys: ['FD-1→BR-1'], how: 'reviewed' })).status, 400);
  // The rail badge never shows an error: a folder that can't be used counts the default notebook.
  const count = await req(`/api/map/stale/count?workspace=${encodeURIComponent(gone)}`);
  assert.equal(count.status, 200);
  assert.equal(typeof count.data.count, 'number');
  // A relative path is refused there as on the other routes: it counts the default notebook, not a folder beside the server.
  const relative = await req(`/api/map/stale/count?workspace=${encodeURIComponent('relative/folder')}`);
  assert.deepEqual(relative.data, (await req('/api/map/stale/count')).data);
});

test('the folders the map page offers: recent chats and other folders, once each, without the notebook or missing ones', async () => {
  const chatDir = path.join(temp, 'offered-chat'), otherDir = path.join(temp, 'offered-other');
  fs.mkdirSync(chatDir); fs.mkdirSync(otherDir);
  const notebook = (await req('/api/map/folders')).data.notebook;
  store.conversations.create({ title: 'Offline work', assistantId: 'lumen', workspace: chatDir, messages: [] });
  store.conversations.create({ title: 'Same folder again', assistantId: 'lumen', workspace: chatDir, messages: [] });
  store.conversations.create({ title: 'In the notebook', assistantId: 'lumen', workspace: notebook, messages: [] });
  store.conversations.create({ title: 'Gone', assistantId: 'lumen', workspace: path.join(temp, 'offered-gone'), messages: [] });
  const before = store.settings.get().extraFolders;
  store.settings.set({ extraFolders: [otherDir, chatDir] });
  try {
    const r = await req('/api/map/folders');
    assert.equal(r.status, 200);
    assert.equal(r.data.notebook, notebook);
    const mine = r.data.folders.filter((f) => f.path.startsWith(temp) && f.path.includes('offered'));
    assert.deepEqual(mine.map((f) => [path.basename(f.path), f.from]), [['offered-chat', 'chat'], ['offered-other', 'other']]);
    assert.ok(!r.data.folders.some((f) => f.path === notebook), 'the notebook is offered as itself, not again');
  } finally { store.settings.set({ extraFolders: before }); }
});
