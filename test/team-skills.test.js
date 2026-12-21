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
  fs.writeFileSync(path.join(userSkills.teamDir(), '.file-types.json'), JSON.stringify({ 'team-status-steps': true }));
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
