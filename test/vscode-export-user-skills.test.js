// Export to VS Code with the person's own skills (plan 32): a my-… skill an agent uses is written to .claude/skills and
// .github/skills with all its files (references, templates, scripts), never .origin.json, dot files or anything behind
// a link; built-in skills export exactly as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-vscode-user-skills-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const store = require('../lib/store');
const skills = require('../lib/skills');
const userSkills = require('../lib/user-skills');
const ex = require('../lib/copilot-export');
const exportsLib = require('../lib/server/exports');
const SKILLS = path.join(store.DATA, 'skills');
const posix = (p) => p.split(path.sep).join('/');

test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x0d, 0x0a, 0x1a]); // bytes that must arrive unchanged
function makeSkill() {
  const folder = path.join(SKILLS, 'my-checks');
  if (fs.existsSync(folder)) return folder;
  const put = (rel, data) => { const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  put('SKILL.md', '---\ntitle: Our checks\ndescription: Checks our team runs\ntools: read_spreadsheet\n---\n\nRun the checks in references/check.md.\n');
  put('references/check.md', '# Check\r\nline two\r\n');
  put('templates/Report.docx', DOCX);
  put('scripts/tidy.ps1', 'Write-Host hi');
  put('.origin.json', JSON.stringify({ origin: 'uploaded', at: 1 }));
  put('references/.hidden', 'hidden');
  const outside = path.join(temp, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  fs.symlinkSync(outside, path.join(folder, 'references', 'linked'), 'junction');
  userSkills.clearCache();
  return folder;
}

test('a user skill an agent uses is exported with its files to .claude and .github, never .origin.json, dot files or links', async () => {
  makeSkill();
  const ws = fs.mkdtempSync(path.join(temp, 'ws-'));
  const agent = { id: 'checker', name: 'Checker', tagline: 'Runs our checks', instructions: 'You are a checker.', skills: ['my-checks'] };
  const r = await exportsLib.exportAssistant(agent, ws);
  assert.equal(r.workspace, ws);
  const rels = r.files.map((f) => posix(path.relative(ws, f))).filter((f) => f.includes('/skills/')).sort();
  assert.deepEqual(rels, [
    '.claude/skills/my-checks/SKILL.md', '.claude/skills/my-checks/references/check.md', '.claude/skills/my-checks/scripts/tidy.ps1', '.claude/skills/my-checks/templates/Report.docx',
    '.github/skills/my-checks/SKILL.md', '.github/skills/my-checks/references/check.md', '.github/skills/my-checks/scripts/tidy.ps1', '.github/skills/my-checks/templates/Report.docx',
  ]);
  for (const root of ['.claude', '.github']) {
    const dir = path.join(ws, root, 'skills', 'my-checks');
    assert.equal(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), '---\nname: my-checks\ndescription: "Checks our team runs"\n---\n\nRun the checks in references/check.md.\n');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'templates', 'Report.docx')), DOCX);
    assert.equal(fs.readFileSync(path.join(dir, 'references', 'check.md'), 'utf8'), '# Check\r\nline two\r\n');
    assert.ok(!fs.existsSync(path.join(dir, '.origin.json')), '.origin.json is Lumen\'s own');
    assert.ok(!fs.existsSync(path.join(dir, 'references', '.hidden')), 'dot files stay behind');
    assert.ok(!fs.existsSync(path.join(dir, 'references', 'linked')), 'a junction is not followed');
  }
  const claude = fs.readFileSync(r.claude, 'utf8'), github = fs.readFileSync(r.github, 'utf8');
  assert.match(claude, /Reference files: `\.claude\/skills\/my-checks\/references\/check\.md`, `\.claude\/skills\/my-checks\/scripts\/tidy\.ps1`, `\.claude\/skills\/my-checks\/templates\/Report\.docx`\./);
  assert.match(github, /## Our checks\n\nRun the checks in references\/check\.md\.[\s\S]*Reference files: `\.github\/skills\/my-checks\/references\/check\.md`, `\.github\/skills\/my-checks\/scripts\/tidy\.ps1`, `\.github\/skills\/my-checks\/templates\/Report\.docx`\./);
  assert.doesNotMatch(claude + github, /secret|linked|origin\.json|\.hidden/);
});

test('a user skill with no description is described by its title', () => {
  const folder = path.join(SKILLS, 'my-plain');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\ntitle: Plain steps\n---\n\nDo it plainly.\n');
  userSkills.clearCache();
  const files = ex.vsCodeKitFiles([{ name: 'Plain', instructions: 'x', skills: ['my-plain'] }], skills.all());
  const md = files.find((f) => posix(f.rel) === '.claude/skills/my-plain/SKILL.md').content;
  assert.equal(md, '---\nname: my-plain\ndescription: "Plain steps"\n---\n\nDo it plainly.\n');
});

test('built-in agents export exactly as before when the person has skills of their own', async () => {
  makeSkill();
  const agents = require('../lib/builtin-agents').all().filter((a) => (a.skills || []).length);
  assert.ok(agents.length > 5);
  assert.ok(skills.all().some((s) => s.source === 'user'));
  const text = (list) => list.map((f) => ({ rel: f.rel, content: Buffer.from(f.content).toString('base64') }));
  for (const a of agents) assert.deepEqual(text(ex.vsCodeKitFiles([a], skills.all())), text(ex.vsCodeKitFiles([a], skills.builtins())), a.id);
  // And through the export itself: the files on disk are the built-in ones, byte for byte.
  const agent = agents.find((a) => a.id === 'developer-copilot') || agents[0];
  const ws = fs.mkdtempSync(path.join(temp, 'ws-builtin-'));
  const r = await exportsLib.exportAssistant(agent, ws);
  for (const f of ex.vsCodeKitFiles([agent], skills.builtins())) assert.deepEqual(fs.readFileSync(path.join(ws, f.rel)), Buffer.from(f.content), f.rel);
  assert.ok(!r.files.some((f) => /my-checks/.test(f)), 'a user skill the agent doesn\'t use is not exported');
});
