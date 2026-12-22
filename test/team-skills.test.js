// Team skills (plan 32, design 32-team-skills): the checked local copies in <LUMEN_DATA>/team-skills/team-*/ load
// after the built-in skills and the person's own, marked team, with who shared them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-team-skills-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const store = require('../lib/store');
const skills = require('../lib/skills');
const userSkills = require('../lib/user-skills');
const ex = require('../lib/copilot-export');

test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

function put(folder, rel, data) { const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); }
function makeTeamCopy(name, md, files = {}, origin = { origin: 'team', sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z' }) {
  const folder = path.join(userSkills.teamDir(), `team-${name}`);
  put(folder, 'SKILL.md', md);
  for (const [rel, text] of Object.entries(files)) put(folder, rel, text);
  if (origin) put(folder, '.origin.json', JSON.stringify(origin));
  userSkills.clearCache();
  return folder;
}

test('team copies load after yours, marked team, with who shared them', () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\ntools: office:read_spreadsheet, office:nope\nextensions: .xlsx\nautoExtensions: confirmed\n---\n\nEnd with PINEAPPLE.\n', { 'references/r.md': 'R' });
  const s = skills.all().find((x) => x.id === 'team-status-steps');
  assert.equal(s.source, 'team'); assert.equal(s.origin, 'team'); assert.equal(s.sharedBy, 'Priya');
  assert.deepEqual(s.tools, ['office:read_spreadsheet']); assert.deepEqual(s.dropped, ['office:nope']);
  assert.deepEqual(s.extensions, [], 'file types wait for this person to confirm, whatever SKILL.md says');
  assert.deepEqual(s.fileTypes, ['.xlsx']);
  fs.writeFileSync(path.join(userSkills.teamDir(), '.file-types.json'), JSON.stringify({ 'team-status-steps': ['.xlsx'] }));
  userSkills.clearCache();
  assert.deepEqual(skills.all().find((x) => x.id === 'team-status-steps').extensions, ['.xlsx']);
  const ids = skills.all().map((x) => x.id);
  assert.ok(ids.indexOf('team-status-steps') > ids.indexOf('excel'), 'after the built-in skills and yours');
  assert.match(userSkills.promptPart(s), /^\(Skill from the team library\.\)/);
});

test('only team-… folders with a SKILL.md load from the team copies; a my- folder there is ignored', () => {
  makeTeamCopy('ok-one', '---\ntitle: Ok\n---\n\nBody\n');
  const dir = userSkills.teamDir();
  put(path.join(dir, 'my-x'), 'SKILL.md', '---\ntitle: X\n---\n\nBody\n');
  put(path.join(dir, 'Team_X'), 'SKILL.md', '---\ntitle: X\n---\n\nBody\n');
  fs.mkdirSync(path.join(dir, 'team-empty'), { recursive: true });
  userSkills.clearCache();
  const ids = skills.all().filter((x) => x.source === 'team').map((x) => x.id);
  assert.ok(ids.includes('team-ok-one'));
  assert.ok(!ids.some((i) => i === 'my-x' || i === 'Team_X' || i === 'team-empty'));
  assert.ok(!skills.all().some((x) => x.id === 'my-x'));
});

test('skillFilePath reads team files and refuses paths outside them', () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\n---\n\nBody\n', { 'references/r.md': 'R' });
  makeTeamCopy('other', '---\ntitle: Other\n---\n\nBody\n');
  assert.equal(userSkills.skillFilePath('team-status-steps', 'references/r.md').rel, 'references/r.md');
  assert.throws(() => userSkills.skillFilePath('team-status-steps', '../team-other/SKILL.md'));
  assert.throws(() => userSkills.skillFilePath('other-x', 'SKILL.md'));
  assert.equal(userSkills.folderFor('team-a'), path.join(userSkills.teamDir(), 'team-a'));
  assert.equal(userSkills.folderFor('my-a'), path.join(userSkills.skillsDir(), 'my-a'));
  assert.equal(userSkills.folderFor('excel'), null);
});

test('a copy started from the team library says so in the prompt', () => {
  const line = '(Skill started from the team library and changed by the person using this computer.)';
  const mine = (id, origin) => {
    const folder = path.join(userSkills.skillsDir(), id);
    put(folder, 'SKILL.md', '---\ntitle: Mine\n---\n\nBody\n');
    put(folder, '.origin.json', JSON.stringify(origin));
    userSkills.clearCache();
    return skills.all().find((x) => x.id === id);
  };
  assert.ok(userSkills.promptPart(mine('my-from-team', { origin: 'copied', from: 'team', at: 1 })).startsWith(line));
  assert.ok(userSkills.promptPart(mine('my-from-builtin', { origin: 'copied', from: 'builtin', at: 1 })).startsWith('(Skill started from one of Lumen'));
  assert.ok(userSkills.promptPart(mine('my-from-none', { origin: 'copied', at: 1 })).startsWith('(Skill started from one of Lumen'));
});

test('a team copy with no origin file still loads', () => {
  makeTeamCopy('no-origin', '---\ntitle: No origin\n---\n\nBody\n', {}, null);
  const s = skills.all().find((x) => x.id === 'team-no-origin');
  assert.equal(s.source, 'team'); assert.equal(s.sharedBy, '');
});

test('VS Code export takes a team skill an agent uses with its files', () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\n---\n\nBody\n', { 'references/r.md': 'R' });
  const s = skills.all().find((x) => x.id === 'team-status-steps');
  const files = ex.vsCodeKitFiles([{ id: 'a1', name: 'Agent', skills: ['team-status-steps'] }], skills.all());
  const rels = files.map((f) => f.rel.split(path.sep).join('/'));
  assert.ok(rels.includes('.claude/skills/team-status-steps/references/r.md'), rels.join('\n'));
  assert.ok(s);
});

// ---------- Task 2: files, templates and programs in chats ----------

test('read_skill_file and use_skill_template work for a team skill', async () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\n---\n\nBody\n', { 'references/r.md': '# Ref text', 'templates/Report.docx': 'x' });
  assert.match(await userSkills.readSkillFile({ skill: 'team-status-steps', file: 'references/r.md' }), /# Ref text/);
  const project = path.join(temp, 'project'); fs.mkdirSync(project, { recursive: true });
  const execFile = require('node:util').promisify(require('node:child_process').execFile);
  const script = `
    const office = require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'office-mcp.js'))});
    const tool = office.TOOLS.find((t) => t.name === 'use_skill_template');
    Promise.resolve().then(() => tool.run({ skill: 'team-status-steps', template: 'templates/Report.docx' })).then((r) => process.stdout.write(JSON.stringify(r)), (e) => process.stdout.write(JSON.stringify({ error: e.message })));`;
  const r = JSON.parse((await execFile(process.execPath, ['-e', script], { env: { ...process.env, OFFICE_MCP_ROOT: project, OFFICE_MCP_FOLDERS: '[]', OFFICE_MCP_READONLY: '0', OFFICE_MCP_SKILLS: userSkills.skillsDir() } })).stdout);
  assert.equal(r.saved, 'Report.docx', JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(project, 'Report.docx'), 'utf8'), 'x');
  assert.equal(fs.readFileSync(path.join(userSkills.teamDir(), 'team-status-steps', 'templates', 'Report.docx'), 'utf8'), 'x', 'the copy of the skill is unchanged');
});

test('a changed team skill needs allowing again; don\'t ask again needs a run by hand', async () => {
  const trust = require('../lib/skill-trust');
  const scripts = require('../lib/skill-scripts');
  const decisions = require('../lib/server/script-decisions');
  trust.useKeyForTests(Buffer.alloc(32, 4));
  const folder = makeTeamCopy('tidy', '---\ntitle: Tidy\n---\n\nTidy.\n', { 'scripts/t.js': 'console.log(1)' });
  assert.equal((await trust.check('team-tidy')).state, 'none');
  await trust.allow('team-tidy');
  assert.equal((await trust.check('team-tidy')).state, 'ok');
  fs.writeFileSync(path.join(folder, 'scripts', 't.js'), 'console.log(2)');
  assert.equal((await trust.check('team-tidy')).state, 'changed');
  await trust.allow('team-tidy');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-team-ws-'));
  try {
    assert.equal((await scripts.run({ skill: 'team-nope', script: 'scripts/t.js', workspace: ws, sandbox: null })).reason, 'not-allowed');
    const ran = await scripts.run({ skill: 'team-tidy', script: 'scripts/t.js', workspace: ws, sandbox: null });
    assert.equal(ran.ok, true, JSON.stringify(ran));
    assert.match(ran.output, /2/, 'the program of the team copy ran');
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }

  const card = async (id, convId) => (await decisions.describe({ id: 'ls-1', skill: id, script: 'scripts/t.js', args: [], status: 'pending', conversationId: convId, createdAt: Date.now(), expiresAt: Date.now() + 1e6 })).offerAlways;
  assert.equal(await card('team-tidy', 'c-team'), false, 'a team skill: not before a run by hand');
  scripts.audit({ event: 'run', conversationId: 'c-team', skill: 'team-tidy', script: 'scripts/t.js', args: [] });
  assert.equal(await card('team-tidy', 'c-team'), true, 'after a run by hand');

  const mine = (id, origin) => {
    const f = path.join(userSkills.skillsDir(), id);
    put(f, 'SKILL.md', '---\ntitle: Mine\n---\n\nBody\n'); put(f, 'scripts/t.js', 'console.log(1)'); put(f, '.origin.json', JSON.stringify(origin));
    userSkills.clearCache();
  };
  mine('my-from-team', { origin: 'copied', from: 'team', at: 1 });
  mine('my-from-builtin', { origin: 'copied', from: 'builtin', at: 1 });
  mine('my-written', { origin: 'written' });
  for (const id of ['my-from-team', 'my-from-builtin', 'my-written']) await trust.allow(id);
  assert.equal(await card('my-from-team', 'c-x'), false, 'a copy of a team skill: not before a run by hand');
  assert.equal(await card('my-from-builtin', 'c-x'), true);
  assert.equal(await card('my-written', 'c-x'), true);
});

test('tool labels name a team skill as your team\'s', () => {
  const { lumenLabel } = require('../lib/tool-labels');
  assert.match(lumenLabel('read_skill_file', { skill: 'team-status-steps', file: 'references/r.md' }).label, /from your team's skill “status-steps”/);
  assert.match(lumenLabel('run_skill_script', { skill: 'team-status-steps', script: 'scripts/t.js' }).label, /from your team's skill “status-steps”/);
  assert.match(lumenLabel('read_skill_file', { skill: 'my-abc', file: 'references/r.md' }).label, /from your skill “abc”/);
});

test('list_skills in the lumen server lists team skills with no file types until confirmed', () => {
  makeTeamCopy('status-steps', '---\ntitle: Status steps\nextensions: .xlsx\nautoExtensions: confirmed\n---\n\nBody\n');
  fs.rmSync(path.join(userSkills.teamDir(), '.file-types.json'), { force: true });
  const file = require.resolve('../tools/lumen-mcp');
  delete require.cache[file];
  try {
    const rows = require(file).TOOLS.find((t) => t.name === 'lumen_list_skills').run({});
    const row = rows.find((r) => r.id === 'team-status-steps');
    assert.ok(row, 'listed');
    assert.deepEqual(row.opensFileTypes, []);
    assert.match(row.madeBy, /team/);
  } finally { delete require.cache[file]; }
});

test('a team skill counts toward the chat\'s size budget', () => {
  const big = { id: 'team-big', title: 'Big', source: 'team', bytes: userSkills.LIMITS.budget + 1 };
  assert.match(userSkills.budgetProblem([big]), /too long together/);
  assert.equal(userSkills.budgetProblem([{ ...big, source: 'builtin' }]), null);
});

// ---------- Share an agent with the skills of yours it uses ----------

const team = require('../lib/team-library');
const teamSkills = require('../lib/team-skills');
let libN = 0;
function useLibrary() {
  const dir = path.join(temp, `library ${++libN}`);
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  store.settings.set({ teamLibrary: dir });
  return dir;
}
function myAgentWith(id, skillIds) {
  for (const s of skillIds.filter((x) => x.startsWith('my-'))) {
    put(path.join(userSkills.skillsDir(), s), 'SKILL.md', `---\ntitle: ${s}\n---\n\nBody of ${s}\n`);
  }
  userSkills.clearCache();
  return store.assistants.upsert({ id, name: id, instructions: 'Help.', skills: skillIds });
}
const written = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, 'agents', `${id}.json`), 'utf8'));

test('sharing an agent shares the chosen skills of yours and names them team-…', async () => {
  const dir = useLibrary();
  const agent = myAgentWith('agent-one', ['excel', 'my-a', 'my-b']);
  const r = await team.share('assistants', agent, { skills: [{ id: 'my-a' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.skills, [{ id: 'my-a', shared: true }]);
  assert.deepEqual(written(dir, 'agent-one').skills, ['excel', 'team-a'], 'my-b was not chosen: dropped');
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'a', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'b')));
  await team.refresh();
});

test('an agent skill whose name is taken is dropped unless replaced', async () => {
  const dir = useLibrary();
  put(path.join(dir, 'skills', 'a'), 'SKILL.md', '---\ntitle: Someone else\n---\n\nTheirs\n');
  put(path.join(dir, 'skills', 'a'), '.shared.json', JSON.stringify({ sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z', files: {} }));
  const agent = myAgentWith('agent-two', ['excel', 'my-a']);
  const r = await team.share('assistants', agent, { skills: [{ id: 'my-a' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.skills[0].shared, false);
  assert.equal(r.skills[0].exists.sharedBy, 'Priya');
  assert.equal(r.skills[0].exists.mine, false, 'someone else\'s');
  assert.deepEqual(written(dir, 'agent-two').skills, ['excel'], 'never linked by name to someone else\'s skill');
  assert.match(fs.readFileSync(path.join(dir, 'skills', 'a', 'SKILL.md'), 'utf8'), /Theirs/);
  const again = await team.share('assistants', agent, { replace: true, skills: [{ id: 'my-a', replace: true }] });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.skills, [{ id: 'my-a', shared: true }]);
  assert.deepEqual(written(dir, 'agent-two').skills, ['excel', 'team-a']);
  assert.match(fs.readFileSync(path.join(dir, 'skills', 'a', 'SKILL.md'), 'utf8'), /Body of my-a/);
});

test('sharing an agent again keeps its team skill when the skill of yours is unchanged', async () => {
  const dir = useLibrary();
  const agent = myAgentWith('agent-again', ['excel', 'my-same']);
  assert.equal((await team.share('assistants', agent, { skills: [{ id: 'my-same' }] })).ok, true);
  await team.refresh(); // the read the share started: it holds the agent's file open for a moment
  const before = fs.readFileSync(path.join(dir, 'skills', 'same', '.shared.json'), 'utf8');
  const edited = store.assistants.upsert({ ...agent, instructions: 'Help, edited.' });
  const r = await team.share('assistants', edited, { replace: true, skills: [{ id: 'my-same' }] }); // Replace for the agent only
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.skills, [{ id: 'my-same', shared: true }], 'the library already holds exactly these files');
  assert.deepEqual(written(dir, 'agent-again').skills, ['excel', 'team-same']);
  assert.equal(written(dir, 'agent-again').instructions, 'Help, edited.');
  assert.equal(fs.readFileSync(path.join(dir, 'skills', 'same', '.shared.json'), 'utf8'), before, 'the skill folder is not written again');
});

test('sharing an agent again with a changed skill of yours: the skill is offered back as your own earlier share', async () => {
  const dir = useLibrary();
  const agent = myAgentWith('agent-changed', ['my-changed']);
  assert.equal((await team.share('assistants', agent, { skills: [{ id: 'my-changed' }] })).ok, true);
  await team.refresh();
  put(path.join(userSkills.skillsDir(), 'my-changed'), 'SKILL.md', '---\ntitle: my-changed\n---\n\nBetter body\n');
  userSkills.clearCache();
  const r = await team.share('assistants', agent, { replace: true, skills: [{ id: 'my-changed' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.skills[0].shared, false);
  const me = JSON.parse(fs.readFileSync(path.join(dir, 'skills', 'changed', '.shared.json'), 'utf8')).sharedBy;
  assert.equal(r.skills[0].exists.sharedBy, me);
  assert.equal(r.skills[0].exists.mine, true, 'shared earlier by this same person');
  const again = await team.share('assistants', agent, { replace: true, skills: [{ id: 'my-changed', replace: true }] });
  assert.deepEqual(again.skills, [{ id: 'my-changed', shared: true }]);
  assert.deepEqual(written(dir, 'agent-changed').skills, ['team-changed']);
  assert.match(fs.readFileSync(path.join(dir, 'skills', 'changed', 'SKILL.md'), 'utf8'), /Better body/);
});

test('an agent already in the library shares none of its skills either', async () => {
  const dir = useLibrary();
  fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'agents', 'agent-three.json'), JSON.stringify({ name: 'Old', sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z' }));
  const agent = myAgentWith('agent-three', ['my-c']);
  const r = await team.share('assistants', agent, { skills: [{ id: 'my-c' }] });
  assert.equal(r.status, 409);
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'c')), 'nothing written');
});

// ---------- Task 6: see team skills, start from one, confirm file types ----------

const { once } = require('node:events');
let server = null, base = '';
async function api(p, method = 'GET', body, headers = {}) {
  if (!server) {
    store.settings.set({ teamLibrary: '' });
    server = require('../server');
    if (!server.listening) await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
    await team.refresh(); // the read at start settles before the copies below are made
  }
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + p, { method, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.startsWith('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
test.after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); });
const TEAM_REFUSED = 'Team skills are kept in the team library. Start from this skill to make your own version.';
const STEPS_MD = '---\ntitle: Status steps\ndescription: How we write status\ntools: office:read_spreadsheet\nextensions: .xlsx\nnetwork: api.example.com\n---\n\nEnd with PINEAPPLE.\n';
const STEPS_FILES = { 'references/r.md': 'R', 'templates/T.md': '# T', 'scripts/t.js': 'console.log(1)' };

test('a team skill is shown read-only, with who shared it and its files, never its paths', async () => {
  await api('/api/skills'); // starts the server first
  fs.rmSync(path.join(userSkills.teamDir(), '.file-types.json'), { force: true });
  makeTeamCopy('status-steps', STEPS_MD, STEPS_FILES);
  const s = (await api('/api/skills')).data.find((x) => x.id === 'team-status-steps');
  assert.ok(s, 'listed');
  assert.equal(s.source, 'team'); assert.equal(s.origin, 'team');
  assert.equal(s.readOnly, true); assert.equal(s.copyable, true);
  assert.equal(s.sharedBy, 'Priya'); assert.equal(s.sharedAt, '2026-12-03T10:00:00.000Z');
  assert.match(s.body, /PINEAPPLE/);
  assert.deepEqual(s.tools, ['office:read_spreadsheet']);
  assert.deepEqual(s.fileTypes, ['.xlsx']); assert.equal(s.autoExtensions, false); assert.deepEqual(s.extensions, []);
  assert.deepEqual(s.references.map((r) => r.rel), ['references/r.md']);
  assert.deepEqual(s.templates, ['templates/T.md']); assert.deepEqual(s.scripts, ['scripts/t.js']);
  assert.ok(!JSON.stringify(s).includes('team-skills'), 'no file paths reach the page');
  const builtin = (await api('/api/skills')).data.find((x) => x.id === 'excel');
  assert.equal(builtin.readOnly, undefined);
});

test('start from a team skill: a draft names all its files, and adding it copies them all', async () => {
  makeTeamCopy('status-steps', STEPS_MD, STEPS_FILES);
  const draft = await api('/api/skills/team-status-steps/draft');
  assert.equal(draft.status, 200);
  assert.equal(draft.data.from, 'team-status-steps');
  assert.equal(draft.data.title, 'Status steps (my copy)');
  assert.match(draft.data.body, /PINEAPPLE/);
  assert.deepEqual(draft.data.tools, ['office:read_spreadsheet']);
  assert.deepEqual(draft.data.fileTypes, ['.xlsx']); assert.equal(draft.data.autoExtensions, false);
  assert.deepEqual(draft.data.references, ['references/r.md']);
  assert.deepEqual(draft.data.templates, ['templates/T.md']);
  assert.deepEqual(draft.data.scripts, ['scripts/t.js']);
  assert.deepEqual(draft.data.network, ['api.example.com']);
  assert.ok(!JSON.stringify(draft.data).includes('team-skills'), 'no file paths reach the page');
  assert.equal((await api('/api/skills/team-nope/draft')).status, 404);

  const made = await api('/api/skills', 'POST', { ...draft.data, title: 'Status steps (my copy)' });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.equal(made.data.id, 'my-status-steps-my-copy');
  const folder = path.join(userSkills.skillsDir(), 'my-status-steps-my-copy');
  for (const [rel, text] of Object.entries(STEPS_FILES)) assert.equal(fs.readFileSync(path.join(folder, ...rel.split('/')), 'utf8'), text, rel);
  const origin = JSON.parse(fs.readFileSync(path.join(folder, '.origin.json'), 'utf8'));
  assert.equal(origin.origin, 'copied'); assert.equal(origin.from, 'team');
  const mine = skills.all().find((x) => x.id === 'my-status-steps-my-copy');
  assert.ok(userSkills.promptPart(mine).startsWith(userSkills.PROVENANCE['copied-team']));
  assert.deepEqual(mine.network, ['api.example.com'], 'the sites its programs may reach come along');
  assert.ok(fs.existsSync(path.join(userSkills.teamDir(), 'team-status-steps', 'scripts', 't.js')), 'the team copy stays as it is');
  assert.equal((await api('/api/skills', 'POST', { title: 'Bad', from: 'team-nope' })).status, 400);

  const fromBuiltin = await api('/api/skills', 'POST', { ...(await api('/api/skills/dev-pack/draft')).data, title: 'From builtin' });
  assert.equal(fromBuiltin.status, 200);
  const o2 = JSON.parse(fs.readFileSync(path.join(userSkills.skillsDir(), fromBuiltin.data.id, '.origin.json'), 'utf8'));
  assert.equal(o2.origin, 'copied'); assert.equal(o2.from, 'builtin');
  await api('/api/skills/my-status-steps-my-copy', 'DELETE');
  await api(`/api/skills/${fromBuiltin.data.id}`, 'DELETE');
});

test('a team skill\'s file types join chats once this person ticks them', async () => {
  makeTeamCopy('status-steps', STEPS_MD, STEPS_FILES);
  fs.rmSync(path.join(userSkills.teamDir(), '.file-types.json'), { force: true });
  const on = await api('/api/skills/team-status-steps/file-types', 'POST', { on: true });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal(on.data.autoExtensions, true); assert.deepEqual(on.data.extensions, ['.xlsx']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(userSkills.teamDir(), '.file-types.json'), 'utf8'))['team-status-steps'], ['.xlsx'], 'the file types ticked, not just yes');
  assert.deepEqual(skills.all().find((x) => x.id === 'team-status-steps').extensions, ['.xlsx']);
  const off = await api('/api/skills/team-status-steps/file-types', 'POST', { on: false });
  assert.equal(off.data.autoExtensions, false); assert.deepEqual(off.data.extensions, []);
  assert.deepEqual(skills.all().find((x) => x.id === 'team-status-steps').extensions, []);
  for (const id of ['excel', 'my-anything', 'team-nope']) assert.equal((await api(`/api/skills/${id}/file-types`, 'POST', { on: true })).status, 404, id);
});

test('a team skill can\'t be changed, deleted, given files or downloaded; it can be viewed and allowed', async () => {
  makeTeamCopy('status-steps', STEPS_MD, STEPS_FILES);
  const octet = { 'Content-Type': 'application/octet-stream' };
  const tries = [
    ['/api/skills/team-status-steps', 'PUT', { title: 'Changed' }],
    ['/api/skills/team-status-steps', 'DELETE'],
    ['/api/skills/team-status-steps/files?kind=references&name=x.md', 'POST', Buffer.from('x'), octet],
    ['/api/skills/team-status-steps/files?path=references/r.md', 'DELETE'],
    ['/api/skills/team-status-steps/export', 'GET'],
  ];
  for (const [p, m, body, headers] of tries) {
    const r = await api(p, m, body, headers);
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.data.error, TEAM_REFUSED, `${m} ${p}`);
  }
  assert.ok(fs.existsSync(path.join(userSkills.teamDir(), 'team-status-steps', 'references', 'r.md')), 'nothing changed');
  assert.match(fs.readFileSync(path.join(userSkills.teamDir(), 'team-status-steps', 'SKILL.md'), 'utf8'), /Status steps/);
  const view = await api('/api/skills/team-status-steps/files?path=scripts/t.js');
  assert.equal(view.status, 200); assert.equal(view.data.text, 'console.log(1)');
  const allowed = await api('/api/skills/team-status-steps/programs', 'POST');
  assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
  assert.equal(allowed.data.state, 'ok');
});

test('messages about a team skill\'s files call it a team skill', () => {
  assert.throws(() => userSkills.skillFilePath('team-gone', 'references/r.md'), /There is no team skill called "team-gone"/);
  assert.throws(() => userSkills.skillFilePath('my-gone', 'references/r.md'), /There is no skill of yours called "my-gone"/);
});

test('list_skills shows a team skill\'s file types once confirmed, whatever its SKILL.md says', () => {
  makeTeamCopy('plain-types', '---\ntitle: Plain types\nextensions: .csv\n---\n\nBody\n');
  fs.writeFileSync(path.join(userSkills.teamDir(), '.file-types.json'), JSON.stringify({ 'team-plain-types': ['.csv'] }));
  const file = require.resolve('../tools/lumen-mcp');
  delete require.cache[file];
  try {
    const rows = require(file).TOOLS.find((t) => t.name === 'lumen_list_skills').run({});
    assert.deepEqual(rows.find((r) => r.id === 'team-plain-types').opensFileTypes, ['.csv']);
  } finally { delete require.cache[file]; fs.rmSync(path.join(userSkills.teamDir(), '.file-types.json'), { force: true }); }
});

// ---------- A file-type tick covers only the file types the person saw ----------

const typesFile = () => path.join(userSkills.teamDir(), '.file-types.json');
function listedTypes(id) {
  const file = require.resolve('../tools/lumen-mcp');
  delete require.cache[file];
  try { return require(file).TOOLS.find((t) => t.name === 'lumen_list_skills').run({}).find((r) => r.id === id).opensFileTypes; }
  finally { delete require.cache[file]; }
}

test('a tick doesn\'t cover a file type the team adds later', async () => {
  makeTeamCopy('grows', '---\ntitle: Grows\nextensions: .xlsx\n---\n\nBody\n');
  assert.equal((await api('/api/skills/team-grows/file-types', 'POST', { on: true })).status, 200);
  assert.deepEqual(skills.all().find((x) => x.id === 'team-grows').extensions, ['.xlsx']);
  assert.deepEqual(listedTypes('team-grows'), ['.xlsx']);
  makeTeamCopy('grows', '---\ntitle: Grows\nextensions: .xlsx, .docx\n---\n\nBody\n'); // a later copy from the library
  const s = skills.all().find((x) => x.id === 'team-grows');
  assert.deepEqual(s.extensions, [], 'not confirmed until ticked again');
  assert.equal(s.autoExtensions, false);
  assert.deepEqual(listedTypes('team-grows'), []);
  assert.equal((await api('/api/skills/team-grows/file-types', 'POST', { on: true })).data.autoExtensions, true);
  assert.deepEqual(skills.all().find((x) => x.id === 'team-grows').extensions, ['.xlsx', '.docx']);
});

test('an older yes-only tick counts as not confirmed', () => {
  makeTeamCopy('old-yes', '---\ntitle: Old yes\nextensions: .csv\n---\n\nBody\n');
  fs.writeFileSync(typesFile(), JSON.stringify({ 'team-old-yes': true }));
  userSkills.clearCache();
  assert.deepEqual(skills.all().find((x) => x.id === 'team-old-yes').extensions, []);
  assert.deepEqual(listedTypes('team-old-yes'), []);
  fs.rmSync(typesFile(), { force: true });
});

test('a skill removed from the library takes its tick with it, so a new one of that name starts unticked', async (t) => {
  await api('/api/skills'); // the server is up
  const dir = useLibrary();
  const settle = teamSkills.LIMITS.settleMs;
  teamSkills.LIMITS.settleMs = 0; // two reads in a row are enough here
  t.after(() => { teamSkills.LIMITS.settleMs = settle; });
  const md = (who) => `---\ntitle: Reused ${who}\nextensions: .csv\n---\n\nBy ${who}\n`;
  put(path.join(dir, 'skills', 'reused'), 'SKILL.md', md('Ana'));
  await team.refresh(); await team.refresh(); // unchanged across two reads: taken
  assert.ok(skills.all().some((x) => x.id === 'team-reused'), 'copied in');
  assert.equal((await api('/api/skills/team-reused/file-types', 'POST', { on: true })).status, 200);
  fs.rmSync(path.join(dir, 'skills', 'reused'), { recursive: true, force: true });
  await team.refresh(); await team.refresh(); // gone from two good reads: removed
  assert.ok(!skills.all().some((x) => x.id === 'team-reused'), 'removed');
  assert.equal(JSON.parse(fs.readFileSync(typesFile(), 'utf8'))['team-reused'], undefined, 'its tick is dropped');
  put(path.join(dir, 'skills', 'reused'), 'SKILL.md', md('Bo'));
  await team.refresh(); await team.refresh();
  const s = skills.all().find((x) => x.id === 'team-reused');
  assert.match(s.body, /By Bo/);
  assert.deepEqual(s.extensions, [], 'someone else\'s skill under the old name isn\'t ticked');
  store.settings.set({ teamLibrary: '' });
});
