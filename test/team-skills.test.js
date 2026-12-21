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
