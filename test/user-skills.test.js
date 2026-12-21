// Add your own skills (plan 32, intent 101), Release 1: grants for every skill (built-in allow-lists unchanged), loading
// user skills from <LUMEN_DATA>/skills/my-*/ (tools checked, files kept inside the folder, origin), the prompt and its
// size budget, read_skill_file and use_skill_template, the write API with its upload checks, and the backup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const JSZip = require('jszip');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-user-skills-'));
const project = path.join(temp, 'project');
fs.mkdirSync(project);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
const store = require('../lib/store');
const skills = require('../lib/skills');
const userSkills = require('../lib/user-skills');
const backup = require('../lib/backup');
const registry = require('../providers');
const SKILLS = path.join(store.DATA, 'skills');
let base;

// A stand-in engine that remembers the system prompt and tools it was given.
let lastRun = null;
registry.providers.skilltest = {
  id: 'skilltest', name: 'Test engine', vendor: 'Lumen tests', description: 'Stand-in engine', models: [], supportsResume: false,
  async detect() { return { available: true, version: 'test' }; },
  async run(opts, emit) { lastRun = opts; emit({ type: 'text', text: 'ok' }); },
  async complete() { return 'Test chat'; },
};

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace: project, providerId: 'skilltest', access: 'edit' });
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });

async function request(p, method = 'GET', body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + p, { method, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.startsWith('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
// A skill folder written straight to disk, as Explorer would.
function makeSkill(id, md, files = {}) {
  const folder = path.join(SKILLS, id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), md);
  for (const [rel, text] of Object.entries(files)) { const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  userSkills.clearCache();
  return folder;
}
const md = (meta, body = 'Do the thing.') => `---\n${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n${body}\n`;
const byId = (id) => skills.all().find((s) => s.id === id);
async function zipOf(entries, opts = {}) {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(entries)) zip.file(name, text, opts[name] || {});
  return zip.generateAsync({ type: 'nodebuffer', ...(Object.keys(opts).length ? { platform: 'UNIX' } : {}) });
}

// ---------- Task 1: grants ----------

// The same summary the fixture was made with, before skills had grants (test/fixtures/builtin-tool-config.json).
function summary(list, access, ctx) {
  const c = skills.toolConfig(list, access, 'C:/ws', ctx);
  return c && [Object.keys(c.servers).join(','), c.allow.map((a) => `${a.server}:${a.tool}`).join(','), c.workiq || ''].join(' ; ');
}
test('every built-in skill gives the same tools at every access level as before grants', () => {
  const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'builtin-tool-config.json'), 'utf8'));
  const ado = { orgUrl: 'https://dev.azure.com/x', project: 'P', enabled: true };
  const ctxs = { plain: {}, ado: { ado }, scheduled: { ado, scheduled: true }, stage: { ado, stageChat: true }, workiq: { workiq: { enabled: true } }, copilotWorkiq: { workiq: { enabled: true }, providerId: 'copilot-cli' } };
  const builtins = skills.builtins();
  assert.ok(builtins.length >= 20);
  for (const s of builtins) {
    assert.ok(Array.isArray(s.grants) && s.grants.length, `${s.id} has grants`);
    for (const access of ['chat', 'read', 'edit']) for (const [k, ctx] of Object.entries(ctxs)) {
      assert.deepEqual(summary([s], access, { ...ctx, dataDir: 'C:/data', conversationId: 'c1' }), expected[`${s.id}|${access}|${k}`], `${s.id} ${access} ${k}`);
    }
  }
  for (const access of ['chat', 'read', 'edit']) assert.deepEqual(summary(builtins, access, { ado, workiq: { enabled: true }, dataDir: 'C:/data' }), expected[`ALL|${access}`], `all ${access}`);
});

// ---------- Task 2: loading ----------

test('no skills folder is fine: only the built-in skills are listed', () => {
  assert.deepEqual(skills.all().filter((s) => s.source === 'user'), []);
  assert.ok(skills.all().every((s) => s.source === 'builtin'));
});

test('a user skill loads from LUMEN_DATA with its tools checked, write tools detected and unknown ones dropped', () => {
  makeSkill('my-status', md({ name: 'excel', title: 'Our status steps', emoji: '📣', description: 'Team status', tools: 'office:read_spreadsheet, create_spreadsheet, lumen:lumen_overview, ado_search_work_items, office:no_such_tool, m365:*, delete_everything, read_skill_file' }, 'Write the status our way.'));
  const s = byId('my-status');
  assert.equal(s.source, 'user');
  assert.equal(s.title, 'Our status steps');
  assert.equal(byId('excel').source, 'builtin', 'the front matter name never shadows a built-in');
  assert.deepEqual(s.tools, ['office:read_spreadsheet', 'office:create_spreadsheet', 'lumen:lumen_overview', 'ado:ado_search_work_items']);
  assert.deepEqual(s.dropped, ['office:no_such_tool', 'm365:*', 'delete_everything']);
  assert.equal(s.grants.find((g) => g.tool === 'create_spreadsheet').write, true);
  assert.equal(s.grants.find((g) => g.tool === 'read_spreadsheet').write, false);
  assert.ok(s.grants.some((g) => g.server === 'lumen' && g.tool === 'read_skill_file' && !g.write), 'read_skill_file is granted by Lumen');
  assert.equal(s.origin, 'written');
  // Read access: read tools only; edit: write tools too; Just chat: Lumen's own tools only.
  const read = skills.toolConfig([s], 'read', project, { dataDir: store.DATA });
  assert.deepEqual(read.allow.map((a) => `${a.server}:${a.tool}`).sort(), ['lumen:lumen_overview', 'lumen:read_skill_file', 'office:read_spreadsheet']);
  const edit = skills.toolConfig([s], 'edit', project, { dataDir: store.DATA });
  assert.ok(edit.allow.some((a) => a.tool === 'create_spreadsheet'));
  assert.equal(edit.servers.office.env.OFFICE_MCP_SKILLS, SKILLS);
  assert.ok(!JSON.parse(edit.servers.office.env.OFFICE_MCP_FOLDERS).includes(SKILLS), 'the skills folder is never one of the office tools\' folders');
  const chat = skills.toolConfig([s], 'chat', project, { dataDir: store.DATA });
  assert.deepEqual(Object.keys(chat.servers), ['lumen']);
  assert.deepEqual(chat.allow.map((a) => a.tool).sort(), ['lumen_overview', 'read_skill_file']);
  // Azure DevOps tools only once it is connected.
  assert.ok(!edit.allow.some((a) => a.server === 'ado'));
  assert.ok(skills.toolConfig([s], 'edit', project, { dataDir: store.DATA, ado: { orgUrl: 'https://x', project: 'P' } }).allow.some((a) => a.server === 'ado'));
});

test('proposal tools a user skill asks for are still left out of scheduled runs and stage chats', () => {
  makeSkill('my-proposals', md({ title: 'Proposals', tools: 'ado:ado_propose_comment, lumen:lumen_propose_run, office:propose_section_update' }));
  const s = byId('my-proposals');
  const ado = { orgUrl: 'https://x', project: 'P' };
  const tools = (ctx) => (skills.toolConfig([s], 'edit', project, { dataDir: store.DATA, ado, ...ctx })?.allow || []).map((a) => a.tool);
  assert.ok(tools({}).includes('ado_propose_comment') && tools({}).includes('lumen_propose_run'));
  assert.deepEqual(tools({ scheduled: true }).filter((t) => /propose/.test(t)), []);
  assert.ok(!tools({ stageChat: true }).includes('lumen_propose_run'));
});

test('file types switch a user skill on only once confirmed', () => {
  makeSkill('my-sheets', md({ title: 'Sheets', extensions: '.xlsx', tools: 'read_spreadsheet' }));
  makeSkill('my-sheets-on', md({ title: 'Sheets on', extensions: 'xlsx, .csv', autoExtensions: 'confirmed', tools: 'read_spreadsheet' }));
  const ids = skills.resolve([], [path.join(project, 'a.xlsx')]).map((s) => s.id);
  assert.ok(ids.includes('my-sheets-on'));
  assert.ok(!ids.includes('my-sheets'));
  assert.deepEqual(byId('my-sheets').fileTypes, ['.xlsx']);
  assert.deepEqual(byId('my-sheets-on').extensions, ['.xlsx', '.csv']);
});

test('only my-… folders with a SKILL.md load; files are listed by kind; links and dot files are left out', () => {
  makeSkill('excel', md({ title: 'Shadow' }));
  makeSkill('My-Caps', md({ title: 'Caps' }));
  fs.mkdirSync(path.join(SKILLS, 'my-empty'), { recursive: true });
  const outside = path.join(temp, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  const folder = makeSkill('my-files', md({ title: 'Files' }), { 'references/check.md': '# Check', 'templates/Report.docx': 'x', 'scripts/tidy.ps1': 'Write-Host hi', 'notes.txt': 'n', '.hidden': 'h' });
  fs.symlinkSync(outside, path.join(folder, 'references', 'linked'), 'junction');
  userSkills.clearCache();
  const ids = skills.all().filter((s) => s.source === 'user').map((s) => s.id);
  assert.ok(!ids.includes('excel') && !ids.includes('My-Caps') && !ids.includes('my-empty'));
  const s = byId('my-files');
  assert.deepEqual(s.references.map((r) => r.rel), ['notes.txt', 'references/check.md']);
  assert.deepEqual(s.templates, ['templates/Report.docx']);
  assert.deepEqual(s.scripts, ['scripts/tidy.ps1']);
  assert.deepEqual(s.refused, ['references/linked']);
  assert.ok(s.grants.some((g) => g.server === 'office' && g.tool === 'use_skill_template' && g.write), 'a skill with templates can copy them in edit chats');
  // A skill folder that is itself a junction is never read.
  fs.symlinkSync(folder, path.join(SKILLS, 'my-junction'), 'junction');
  userSkills.clearCache();
  assert.equal(byId('my-junction'), undefined);
  fs.rmSync(path.join(SKILLS, 'my-junction'), { recursive: false, force: true });
  fs.rmSync(path.join(SKILLS, 'excel'), { recursive: true, force: true });
  fs.rmSync(path.join(SKILLS, 'My-Caps'), { recursive: true, force: true });
});

test('an edit made on disk shows up (the cache follows SKILL.md)', () => {
  const folder = makeSkill('my-edit', md({ title: 'Before' }));
  assert.equal(byId('my-edit').title, 'Before');
  fs.writeFileSync(path.join(folder, 'SKILL.md'), md({ title: 'After, longer' }));
  assert.equal(byId('my-edit').title, 'After, longer');
});

// ---------- Task 4: prompt, budget, reading, templates ----------

test('the prompt labels where a user skill came from and lists its files by name, never by path', () => {
  const p = skills.promptFor([byId('my-files'), byId('excel')], 'edit');
  assert.match(p, /## Skill: Files\n\n\(Skill written by the person using this computer\.\)/);
  assert.match(p, /open one with read_skill_file, skill "my-files"/);
  assert.match(p, /Templates: templates\/Report\.docx/);
  assert.match(p, /Programs: scripts\/tidy\.ps1\. To run one, ask with run_skill_script \(skill "my-files"\)/);
  assert.match(p, /If you don't have run_skill_script in this chat, don't try to run it another way/);
  assert.ok(!p.includes(SKILLS), 'no path into the data folder');
  fs.writeFileSync(path.join(SKILLS, 'my-files', '.origin.json'), JSON.stringify({ origin: 'uploaded', at: 1 }));
  userSkills.clearCache();
  assert.match(skills.promptFor([byId('my-files')], 'edit'), /\(Skill uploaded from a file\.\)/);
});

test('the size budget counts only user skills and names the largest first', () => {
  const big = { source: 'user', title: 'Big', bytes: 70 * 1024 }, mid = { source: 'user', title: 'Mid', bytes: 40 * 1024 }, builtin = { source: 'builtin', title: 'B', bytes: 500 * 1024 };
  assert.equal(skills.budgetProblem([big, builtin]), null);
  const msg = skills.budgetProblem([mid, big, builtin]);
  assert.match(msg, /^This chat's skills are too long together \(110 KB of 100 KB\)\. Turn off one of: Big \(70 KB\), Mid \(40 KB\)\.$/);
});

test('a chat whose skills are over the budget doesn\'t start, and says which to turn off', async () => {
  makeSkill('my-huge-a', md({ title: 'Huge A' }, 'a'.repeat(60 * 1024)));
  makeSkill('my-huge-b', md({ title: 'Huge B' }, 'b'.repeat(50 * 1024)));
  store.assistants.upsert({ id: 'budget-agent', name: 'Budget', skills: ['my-huge-a', 'my-huge-b'] });
  lastRun = null;
  const r = await request('/api/chat', 'POST', { assistantId: 'budget-agent', message: 'Hello', workspace: project });
  const events = r.data.toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(events.at(-1).type, 'error');
  assert.match(events.at(-1).message, /Turn off one of: Huge A \(60 KB\), Huge B \(50 KB\)\./);
  assert.equal(lastRun, null, 'the engine was never started');
});

test('a switched-on skill reaches the engine: its text in the prompt and its tools in the list', async () => {
  makeSkill('my-steps', md({ title: 'Our steps', tools: 'read_document' }, 'Always cite the RAID ID.'));
  store.assistants.upsert({ id: 'steps-agent', name: 'Steps', skills: ['my-steps'] });
  const r = await request('/api/chat', 'POST', { assistantId: 'steps-agent', message: 'Hello', workspace: project, access: 'read' });
  assert.equal(r.status, 200);
  assert.match(lastRun.systemPrompt, /## Skill: Our steps\n\n\(Skill written by the person using this computer\.\)\n\nAlways cite the RAID ID\./);
  assert.ok(lastRun.tools.allow.some((a) => a.server === 'lumen' && a.tool === 'read_skill_file'));
  assert.ok(lastRun.tools.allow.some((a) => a.server === 'office' && a.tool === 'read_document'));
});

test('read_skill_file reads a skill\'s files and nothing outside them', async () => {
  const lumen = require('../tools/lumen-mcp');
  const tool = lumen.TOOLS.find((t) => t.name === 'read_skill_file');
  assert.ok(tool, 'the lumen server has read_skill_file');
  const text = await userSkills.readSkillFile({ skill: 'my-files', file: 'references/check.md' });
  assert.match(text, /^Skill file: my-files\/references\/check\.md/);
  assert.match(text, /# Check/);
  for (const [skill, file] of [['my-files', '../my-status/SKILL.md'], ['my-files', 'references/linked/secret.txt'], ['my-files', '.origin.json'], ['excel', 'SKILL.md'], ['my-files', 'C:/Windows/win.ini'], ['my-nope', 'SKILL.md'], ['my-files', 'references\\..\\..\\my-status\\SKILL.md']]) {
    await assert.rejects(userSkills.readSkillFile({ skill, file }), (e) => e.friendly === true, `${skill} ${file}`);
  }
  // Long files come in pages.
  makeSkill('my-long', md({ title: 'Long' }), { 'references/long.txt': 'x'.repeat(70000) });
  const first = await userSkills.readSkillFile({ skill: 'my-long', file: 'references/long.txt' });
  assert.match(first, /Call again with startAt: 60000\./);
});

test('use_skill_template copies a template into the project folder as a new file, edit access only', async () => {
  const execFile = require('node:util').promisify(require('node:child_process').execFile);
  const script = `
    const office = require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'office-mcp.js'))});
    const tool = office.TOOLS.find((t) => t.name === 'use_skill_template');
    Promise.resolve().then(() => tool.run({ skill: 'my-files', template: 'templates/Report.docx' })).then((r) => process.stdout.write(JSON.stringify(r)), (e) => process.stdout.write(JSON.stringify({ error: e.message })));`;
  // Run in a child process (the office server reads its folders when it loads), without holding up this test's server.
  const run = async (readonly) => JSON.parse((await execFile(process.execPath, ['-e', script], { env: { ...process.env, OFFICE_MCP_ROOT: project, OFFICE_MCP_FOLDERS: '[]', OFFICE_MCP_READONLY: readonly ? '1' : '0', OFFICE_MCP_SKILLS: SKILLS } })).stdout);
  assert.match((await run(true)).error, /Editing files is turned off/);
  const first = await run(false);
  assert.equal(first.saved, 'Report.docx');
  assert.equal(fs.readFileSync(path.join(project, 'Report.docx'), 'utf8'), 'x');
  assert.equal((await run(false)).saved, 'Report (2).docx', 'never replaces a file');
  assert.equal(fs.readFileSync(path.join(SKILLS, 'my-files', 'templates', 'Report.docx'), 'utf8'), 'x', 'the skill\'s template is unchanged');
});

// ---------- Task 3: write API and upload ----------

test('network hosts (Release 3): kept in SKILL.md through the editor, names only, wildcards dropped', async () => {
  const made = await request('/api/skills', 'POST', { title: 'Rates lookup', body: 'B.', network: 'api.example.com, *.evil.com, https://rates.example.org/v1' });
  assert.deepEqual(made.data.network, ['api.example.com', 'rates.example.org']);
  assert.match(fs.readFileSync(path.join(SKILLS, made.data.id, 'SKILL.md'), 'utf8'), /^network: api\.example\.com, rates\.example\.org$/m);
  const upd = await request(`/api/skills/${made.data.id}`, 'PUT', { title: 'Rates lookup', body: 'B.', network: [] });
  assert.deepEqual(upd.data.network, []);
  assert.ok(!/network:/.test(fs.readFileSync(path.join(SKILLS, made.data.id, 'SKILL.md'), 'utf8')));
  const many = await request(`/api/skills/${made.data.id}`, 'PUT', { title: 'Rates lookup', body: 'B.', network: Array.from({ length: 11 }, (_, i) => `h${i}.example.com`).join(', ') });
  assert.equal(many.data.network.length, 10, 'at most ten sites; the eleventh is dropped');
  makeSkill('my-hand-net', md({ title: 'Hand', network: 'a.example.com, bad host' }));
  const hand = (await request('/api/skills')).data.find((x) => x.id === 'my-hand-net');
  assert.deepEqual(hand.network, ['a.example.com']);
  assert.deepEqual(hand.networkDropped, ['bad host']);
  await request(`/api/skills/${made.data.id}`, 'DELETE');
});

test('create, update and delete through the API; built-in ids are refused', async () => {
  const made = await request('/api/skills', 'POST', { title: 'Estimation checklist', emoji: '🧮', description: 'How we estimate', body: 'Use t-shirt sizes.', tools: ['office:read_spreadsheet', 'office:nope'], extensions: ['.xlsx'], autoExtensions: true });
  assert.equal(made.status, 200);
  assert.equal(made.data.id, 'my-estimation-checklist');
  assert.equal(made.data.source, 'user');
  assert.equal(made.data.origin, 'written');
  assert.deepEqual(made.data.tools, ['office:read_spreadsheet']);
  assert.equal(made.data.autoExtensions, true);
  assert.equal(made.data.body, 'Use t-shirt sizes.');
  assert.equal((await request('/api/skills', 'POST', { title: 'Estimation checklist' })).data.id, 'my-estimation-checklist-2');
  const list = (await request('/api/skills')).data;
  assert.ok(list.find((s) => s.id === 'excel').source === 'builtin' && !('body' in list.find((s) => s.id === 'excel')));
  assert.ok(list.every((s) => !(s.references || []).some((r) => 'file' in r)), 'no file paths reach the page');
  const upd = await request('/api/skills/my-estimation-checklist', 'PUT', { title: 'Estimation', body: 'Use points.', tools: [] });
  assert.equal(upd.data.title, 'Estimation');
  assert.equal(upd.data.autoExtensions, false);
  assert.equal((await request('/api/skills/excel', 'PUT', { title: 'Mine now' })).status, 403);
  assert.equal((await request('/api/skills/excel', 'DELETE')).status, 403);
  assert.equal((await request('/api/skills', 'POST', { title: '' })).status, 400);
  assert.equal((await request('/api/skills', 'POST', { title: 'Too long', body: 'x'.repeat(70 * 1024) })).status, 413);
  const del = await request('/api/skills/my-estimation-checklist-2', 'DELETE');
  assert.equal(del.status, 200);
  assert.ok(!fs.existsSync(path.join(SKILLS, 'my-estimation-checklist-2')));
  assert.ok(fs.readdirSync(path.join(store.DATA, 'trash', 'skills')).some((n) => n.startsWith('my-estimation-checklist-2-')));
  assert.equal((await request('/api/skills/my-estimation-checklist-2', 'DELETE')).status, 404);
});

test('start from a built-in skill: a draft of its fields, and saving it copies its reference files', async () => {
  const list = (await request('/api/skills')).data;
  // Lumen's guide and the Microsoft 365 skill (tools a skill of yours can't use) aren't offered; the rest are.
  assert.equal(list.find((s) => s.id === 'dev-pack').copyable, true);
  assert.equal(list.find((s) => s.id === 'azure-devops').copyable, true);
  assert.equal(list.find((s) => s.id === skills.GUIDE).copyable, false);
  assert.equal(list.find((s) => s.id === 'microsoft-365').copyable, false);

  const builtin = skills.builtins().find((s) => s.id === 'dev-pack');
  const draft = await request('/api/skills/dev-pack/draft');
  assert.equal(draft.status, 200);
  assert.equal(draft.data.from, 'dev-pack');
  assert.equal(draft.data.title, `${builtin.title} (my copy)`);
  assert.equal(draft.data.body, builtin.body);
  assert.equal(draft.data.emoji, builtin.emoji);
  assert.deepEqual(draft.data.tools, builtin.grants.map((g) => `${g.server}:${g.tool}`));
  assert.deepEqual(draft.data.fileTypes, builtin.extensions);
  assert.equal(draft.data.autoExtensions, false, 'file types wait for confirming, as for an upload');
  assert.deepEqual(draft.data.references, builtin.references.map((r) => r.rel));
  assert.ok(!JSON.stringify(draft.data).includes(path.sep === '\\' ? 'skills\\\\dev-pack' : 'skills/dev-pack'), 'no file paths reach the page');
  assert.ok(!fs.existsSync(path.join(SKILLS, 'my-dev-pack-my-copy')), 'a draft writes nothing');
  assert.equal((await request('/api/skills/microsoft-365/draft')).status, 400);
  assert.equal((await request('/api/skills/nope/draft')).status, 404);

  const made = await request('/api/skills', 'POST', { ...draft.data, title: 'Our dev pack', body: `${builtin.body}\n\nAlso: squash merges.` });
  assert.equal(made.status, 200);
  assert.equal(made.data.id, 'my-our-dev-pack');
  assert.equal(made.data.origin, 'copied');
  assert.deepEqual(made.data.references.map((r) => r.rel), builtin.references.map((r) => r.rel));
  for (const r of builtin.references) {
    assert.equal(fs.readFileSync(path.join(SKILLS, 'my-our-dev-pack', ...r.rel.split('/')), 'utf8'), fs.readFileSync(r.file, 'utf8'));
  }
  assert.match(userSkills.promptPart(skills.all().find((s) => s.id === 'my-our-dev-pack')), /^\(Skill started from one of Lumen's built-in skills/);
  // `from` must name a built-in skill that can be copied; anything else is refused and nothing is written.
  for (const from of ['microsoft-365', 'my-our-dev-pack', '../dev-pack', 'nope']) {
    assert.equal((await request('/api/skills', 'POST', { title: `Bad ${from}`, from })).status, 400, from);
  }
  assert.ok(!fs.readdirSync(SKILLS).some((n) => n.startsWith('my-bad')));
  await request('/api/skills/my-our-dev-pack', 'DELETE');
});

test('files can be added to and removed from a skill', async () => {
  const add = await request('/api/skills/my-estimation-checklist/files?kind=templates&name=Plan.xlsx', 'POST', Buffer.from('xlsx'), { 'Content-Type': 'application/octet-stream' });
  assert.equal(add.status, 200);
  assert.equal(add.data.rel, 'templates/Plan.xlsx');
  assert.deepEqual(add.data.skill.templates, ['templates/Plan.xlsx']);
  const again = await request('/api/skills/my-estimation-checklist/files?kind=templates&name=Plan.xlsx', 'POST', Buffer.from('2'), { 'Content-Type': 'application/octet-stream' });
  assert.equal(again.data.rel, 'templates/Plan (2).xlsx');
  // Programs (Release 2): .ps1, .js and .py only.
  assert.equal((await request('/api/skills/my-estimation-checklist/files?kind=scripts&name=a.cmd', 'POST', Buffer.from('x'), { 'Content-Type': 'application/octet-stream' })).status, 400);
  assert.equal((await request('/api/skills/my-estimation-checklist/files?kind=other&name=a.md', 'POST', Buffer.from('x'), { 'Content-Type': 'application/octet-stream' })).status, 400);
  const prog = await request('/api/skills/my-estimation-checklist/files?kind=scripts&name=a.ps1', 'POST', Buffer.from('x'), { 'Content-Type': 'application/octet-stream' });
  assert.equal(prog.data.rel, 'scripts/a.ps1');
  await request('/api/skills/my-estimation-checklist/files?path=scripts/a.ps1', 'DELETE');
  assert.equal((await request('/api/skills/my-estimation-checklist/files?kind=references&name=CON.txt', 'POST', Buffer.from('x'), { 'Content-Type': 'application/octet-stream' })).status, 400);
  assert.equal((await request('/api/skills/my-estimation-checklist/files?kind=references&name=a.txt', 'POST', Buffer.from('x'), { 'Content-Type': 'text/plain' })).status, 415);
  const rm = await request(`/api/skills/my-estimation-checklist/files?path=${encodeURIComponent('templates/Plan (2).xlsx')}`, 'DELETE');
  assert.equal(rm.status, 200);
  assert.deepEqual(rm.data.skill.templates, ['templates/Plan.xlsx']);
});

const upload = (name, buffer) => request(`/api/skills/upload?name=${encodeURIComponent(name)}`, 'POST', buffer, { 'Content-Type': 'application/zip' });

test('a zip upload with one top folder becomes a skill; tools it can\'t have are dropped; file types wait for confirming', async () => {
  const before = fs.readdirSync(SKILLS).length;
  const buffer = await zipOf({
    'status-pack/SKILL.md': md({ title: 'Status pack', tools: 'read_spreadsheet, run_anything', extensions: '.xlsx', autoExtensions: 'confirmed' }, 'Follow our status steps.'),
    'status-pack/templates/Status.docx': 'docx', 'status-pack/references/style.md': '# Style', 'status-pack/scripts/tidy.ps1': 'x',
    'status-pack/.origin.json': JSON.stringify({ origin: 'written' }), '__MACOSX/status-pack/._SKILL.md': 'junk',
  });
  const r = await upload('status-pack.zip', buffer);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.id, 'my-status-pack');
  assert.equal(r.data.origin, 'uploaded', 'the zip\'s own origin file is ignored');
  assert.deepEqual(r.data.dropped, ['run_anything']);
  assert.deepEqual(r.data.scripts, ['scripts/tidy.ps1']);
  assert.deepEqual(r.data.templates, ['templates/Status.docx']);
  assert.equal(r.data.autoExtensions, false);
  assert.deepEqual(r.data.extensions, []);
  assert.ok(!/autoExtensions/.test(fs.readFileSync(path.join(SKILLS, 'my-status-pack', 'SKILL.md'), 'utf8')));
  assert.equal(fs.readdirSync(SKILLS).length, before + 1);
  // A plain SKILL.md.
  const plain = await request('/api/skills/upload?name=SKILL.md', 'POST', Buffer.from(md({ title: 'From a file' })), { 'Content-Type': 'text/markdown' });
  assert.equal(plain.data.id, 'my-from-a-file');
  assert.equal(plain.data.origin, 'uploaded');
});

test('uploads are refused for every unsafe or oversized zip, and nothing is written', async () => {
  const before = fs.readdirSync(SKILLS).sort();
  const skillMd = md({ title: 'Bad' });
  const cases = [
    ['no SKILL.md', { 'readme.md': 'x' }, /no SKILL\.md/],
    ['..', { 'SKILL.md': skillMd, '../evil.txt': 'x' }, /outside the skill/],
    ['absolute', { 'SKILL.md': skillMd, 'C:/evil.txt': 'x' }, /outside the skill/],
    ['device', { 'SKILL.md': skillMd, 'references/NUL.txt': 'x' }, /isn't allowed/],
    ['colon', { 'SKILL.md': skillMd, 'references/a:b.txt': 'x' }, /isn't allowed|outside/],
    ['trailing dot', { 'SKILL.md': skillMd, 'references/a.': 'x' }, /isn't allowed/],
    ['trailing space', { 'SKILL.md': skillMd, 'references/a ': 'x' }, /isn't allowed/],
    ['capitals', { 'SKILL.md': skillMd, 'references/A.md': 'x', 'references/a.md': 'y' }, /differ only in capital letters/],
    ['too many', Object.fromEntries([['SKILL.md', skillMd], ...Array.from({ length: 201 }, (_, i) => [`references/r${i}.md`, 'x'])]), /up to 200 files/],
    ['big SKILL.md', { 'SKILL.md': skillMd + 'x'.repeat(65 * 1024) }, /too long/],
  ];
  for (const [label, entries, re] of cases) {
    const r = await upload(`${label}.zip`, await zipOf(entries));
    assert.ok(r.status === 400 || r.status === 413, `${label}: ${r.status}`);
    assert.match(r.data.error, re, label);
  }
  // A link inside the zip.
  const link = await upload('link.zip', await zipOf({ 'SKILL.md': skillMd, 'references/l': 'C:/Windows' }, { 'references/l': { unixPermissions: 0o120777 } }));
  assert.match(link.data.error, /holds a link/);
  // More than 20 MB unpacked (a small zip of a large file).
  const saved = userSkills.LIMITS.unpacked;
  userSkills.LIMITS.unpacked = 1024;
  try { assert.match((await upload('big.zip', await zipOf({ 'SKILL.md': skillMd, 'references/big.txt': 'x'.repeat(5000) }))).data.error, /unpacks to more than/); } finally { userSkills.LIMITS.unpacked = saved; }
  assert.match((await upload('x.exe', Buffer.from('MZ'))).data.error, /SKILL\.md file or a \.zip/);
  assert.match((await upload('damaged.zip', Buffer.from('not a zip'))).data.error, /isn't a zip/);
  assert.equal((await request('/api/skills/upload?name=a.zip', 'POST', await zipOf({ 'SKILL.md': skillMd }), { 'Content-Type': 'text/plain' })).status, 415);
  assert.deepEqual(fs.readdirSync(SKILLS).sort(), before, 'nothing was written');
});

test('export is a zip of the folder without Lumen\'s origin file', async () => {
  const r = await request('/api/skills/my-status-pack/export');
  assert.equal(r.status, 200);
  const zip = await JSZip.loadAsync(r.data);
  const names = Object.values(zip.files).filter((e) => !e.dir).map((e) => e.name).sort();
  assert.deepEqual(names, ['my-status-pack/SKILL.md', 'my-status-pack/references/style.md', 'my-status-pack/scripts/tidy.ps1', 'my-status-pack/templates/Status.docx']);
  assert.equal((await request('/api/skills/excel/export')).status, 403);
});

test('the tool checklist lists only tools built-in skills use, with plain names', async () => {
  const r = await request('/api/skills/tools');
  const read = r.data.find((t) => t.id === 'office:read_spreadsheet');
  assert.deepEqual([read.title, read.write], ['Read Excel workbooks', false]);
  assert.equal(r.data.find((t) => t.id === 'office:create_spreadsheet').write, true);
  assert.ok(!r.data.some((t) => t.server === 'm365'));
  assert.ok(!r.data.some((t) => /MCP|CLI/.test(t.title)));
});

// ---------- Task 6: backup ----------

test('a backup holds the person\'s skills with their origin, restores them, and never holds the trust file', async () => {
  fs.writeFileSync(path.join(store.DATA, 'skill-trust.json'), JSON.stringify([{ skillId: 'my-status-pack', folderHash: 'x', mac: 'y' }]));
  // Release 2: the key that signs trust, the program log and requests waiting for a decision are never backed up either.
  fs.mkdirSync(path.join(store.DATA, 'secrets'), { recursive: true });
  fs.writeFileSync(path.join(store.DATA, 'secrets', 'skill-trust-key.dpapi'), 'ab');
  fs.writeFileSync(path.join(store.DATA, 'skill-script-audit.jsonl'), '{}\n');
  fs.mkdirSync(path.join(store.DATA, 'script-pending', 'c1'), { recursive: true });
  fs.writeFileSync(path.join(store.DATA, 'script-pending', 'c1', 'ls-x.json'), '{}');
  const zip = await JSZip.loadAsync(await backup.build());
  const names = Object.keys(zip.files);
  assert.ok(names.includes('skills/my-status-pack/SKILL.md'));
  assert.ok(names.includes('skills/my-status-pack/.origin.json'));
  assert.ok(names.includes('skills/my-status-pack/templates/Status.docx'));
  assert.ok(!names.some((n) => /skill-trust/.test(n)), 'trust is never backed up');
  assert.ok(!names.some((n) => /^secrets\/|skill-script-audit|script-pending/.test(n)));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const info = await backup.inspect(buffer);
  assert.ok(info.items.skills.total >= 3);
  // Replace after the skill is gone: it comes back, uploaded origin kept.
  userSkills.remove('my-status-pack');
  await backup.apply(buffer, 'replace');
  const s = byId('my-status-pack');
  assert.equal(s.origin, 'uploaded');
  assert.deepEqual(s.templates, ['templates/Status.docx']);
  // A backup that carries a trust file is refused as a whole.
  zip.file('skill-trust.json', '[]');
  await assert.rejects(backup.parse(await zip.generateAsync({ type: 'nodebuffer' })), /doesn't expect/);
  // Unsafe names inside skills/ are refused.
  const bad = new JSZip();
  bad.file('lumen-backup.json', JSON.stringify({ format: 1 }));
  bad.file('skills/my-x/references/CON.md', 'x');
  bad.file('skills/my-x/SKILL.md', 'x');
  await assert.rejects(backup.parse(await bad.generateAsync({ type: 'nodebuffer' })), /Windows can't use/);
});

test('Add keeps a skill that is already here and adds the others', async () => {
  const zip = new JSZip();
  zip.file('lumen-backup.json', JSON.stringify({ format: 1 }));
  zip.file('skills/my-status-pack/SKILL.md', md({ title: 'From the backup' }));
  zip.file('skills/my-brand-new/SKILL.md', md({ title: 'Brand new' }));
  const r = await backup.apply(await zip.generateAsync({ type: 'nodebuffer' }), 'add');
  assert.equal(r.added.skills, 1);
  assert.equal(r.kept.skills, 1);
  assert.equal(byId('my-status-pack').title, 'Status pack');
  assert.equal(byId('my-brand-new').title, 'Brand new');
});
