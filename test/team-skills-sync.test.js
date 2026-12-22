// Team skills (plan 32, design 32-team-skills, "In the library" and "On this computer"): the team library's
// <library>/skills/<name>/ folders are checked like an upload and copied into <LUMEN_DATA>/team-skills/team-<name>/
// once they are settled (they match their .shared.json, or are the same on two reads in a row). Copies stay while the
// library can't be read, and belong to the library chosen in Settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-team-skills-sync-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const store = require('../lib/store');
const skills = require('../lib/skills');
const userSkills = require('../lib/user-skills');
let team = require('../lib/team-library');
let teamSkills = require('../lib/team-skills');
// Most tests here rely on two reads in a row; the minimum time between them is tried in its own tests.
teamSkills.LIMITS.settleMs = 0;

const TEAM_LIMITS = { ...teamSkills.LIMITS };
const USER_LIMITS = { ...userSkills.LIMITS };
test.afterEach(async () => {
  Object.assign(teamSkills.LIMITS, TEAM_LIMITS);
  Object.assign(userSkills.LIMITS, USER_LIMITS);
  store.settings.set({ teamLibrary: '' });
  await team.refresh();
});
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function put(folder, rel, data) { const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); }
let n = 0;
const library = () => { const dir = path.join(temp, `library ${++n}`); fs.mkdirSync(path.join(dir, 'skills'), { recursive: true }); return dir; };
const md = (title, body = 'Body') => `---\ntitle: ${title}\n---\n\n${body}\n`;
// One skill folder in the library; `shared`: write a .shared.json matching the files, as Share with my team does.
function skillIn(dir, name, files, { shared = true } = {}) {
  const folder = path.join(dir, 'skills', name);
  for (const [rel, text] of Object.entries(files)) put(folder, rel, text);
  if (shared) share(folder, files);
  return folder;
}
function share(folder, files) {
  const hashes = Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, sha(Buffer.from(text))]));
  put(folder, '.shared.json', JSON.stringify({ sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z', files: hashes }));
}
async function use(dir) { store.settings.set({ teamLibrary: dir }); return team.refresh(); }
const read = () => team.refresh();
const teamIds = () => skills.all().filter((s) => s.source === 'team').map((s) => s.id);
const copyOf = (name, rel = 'SKILL.md') => { try { return fs.readFileSync(path.join(userSkills.teamDir(), `team-${name}`, ...rel.split('/')), 'utf8'); } catch { return null; } };
const noteFor = (st, name) => (st.notes || []).filter((x) => x.name === name).map((x) => x.note).join(' | ');

test('a shared skill with a matching .shared.json is copied at the first read', async () => {
  const dir = library();
  skillIn(dir, 'status-steps', { 'SKILL.md': md('Status steps', 'End with PINEAPPLE.'), 'references/r.md': '# R' });
  const st = await use(dir);
  assert.equal(st.reachable, true);
  assert.equal(st.counts.skills, 1);
  const s = skills.all().find((x) => x.id === 'team-status-steps');
  assert.ok(s, 'listed');
  assert.equal(s.source, 'team');
  assert.equal(s.sharedBy, 'Priya');
  assert.equal(s.sharedAt, '2026-12-03T10:00:00.000Z');
  assert.match(s.body, /PINEAPPLE/);
  assert.deepEqual(s.references.map((r) => r.rel), ['references/r.md']);
  assert.equal(JSON.parse(copyOf('status-steps', '.origin.json')).origin, 'team');
  assert.equal(copyOf('status-steps', '.shared.json'), null, 'the library\'s .shared.json is not copied');
  assert.deepEqual(noteFor(st, 'status-steps'), '');
});

test('a folder without .shared.json, or not matching it, is copied once it is the same on two reads', async () => {
  const dir = library();
  skillIn(dir, 'hand', { 'SKILL.md': md('Hand') }, { shared: false });
  let st = await use(dir);
  assert.ok(!teamIds().includes('team-hand'), 'not at the first read');
  assert.match(noteFor(st, 'hand'), /hand is still being copied into the folder/);
  st = await read();
  assert.ok(teamIds().includes('team-hand'), 'unchanged at the second read: copied');
  assert.equal(noteFor(st, 'hand'), '');

  const folder = skillIn(dir, 'edited', { 'SKILL.md': md('Edited', 'Version one') });
  await read();
  assert.match(copyOf('edited'), /Version one/);
  put(folder, 'SKILL.md', md('Edited', 'Version two')); // a typo fixed in OneDrive after sharing
  st = await read();
  assert.match(copyOf('edited'), /Version one/, 'the first read after the edit keeps the old copy');
  assert.match(noteFor(st, 'edited'), /still being copied/);
  st = await read();
  assert.match(copyOf('edited'), /Version two/, 'the same on two reads: taken as it now is');
  assert.match(noteFor(st, 'edited'), /edited was changed in the folder since it was shared/);
});

test('a folder still changing keeps the old copy', async () => {
  const dir = library();
  const folder = skillIn(dir, 'busy', { 'SKILL.md': md('Busy', 'First') }, { shared: false });
  await use(dir); await read();
  assert.match(copyOf('busy'), /First/);
  for (let i = 0; i < 4; i++) {
    put(folder, 'SKILL.md', md('Busy', `Change ${i}`));
    if (i % 2) put(folder, 'references/half.md', 'x'.repeat(i * 100)); // a file arriving in pieces
    const st = await read();
    assert.match(copyOf('busy'), /First/, `read ${i}: the old copy stays`);
    assert.match(noteFor(st, 'busy'), /still being copied/);
  }
  assert.equal(copyOf('busy', 'references/half.md'), null);
});

// Runs `fn` with the clock `ms` later than it is.
async function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return await fn(); } finally { Date.now = real; }
}

test('a folder the same on two reads is taken only once it has stayed so for the minimum time', async () => {
  teamSkills.LIMITS.settleMs = 60000;
  const dir = library();
  skillIn(dir, 'slow-sync', { 'SKILL.md': md('Slow sync') }, { shared: false });
  skillIn(dir, 'sealed', { 'SKILL.md': md('Sealed') }); // matches its .shared.json
  let st = await use(dir);
  assert.ok(teamIds().includes('team-sealed'), 'a folder matching .shared.json is taken at once');
  assert.ok(!teamIds().includes('team-slow-sync'));
  st = await read(); // seconds later: two reads, but not long enough
  assert.ok(!teamIds().includes('team-slow-sync'), 'two reads within the minimum time: not taken');
  assert.match(noteFor(st, 'slow-sync'), /still being copied/);
  st = await later(61000, read);
  assert.ok(teamIds().includes('team-slow-sync'), 'unchanged past the minimum time: taken');
  assert.equal(noteFor(st, 'slow-sync'), '');
});

test('a change starts the minimum time again', async () => {
  teamSkills.LIMITS.settleMs = 60000;
  const dir = library();
  const folder = skillIn(dir, 'moving', { 'SKILL.md': md('Moving', 'One') }, { shared: false });
  await use(dir);
  await later(30000, async () => {
    put(folder, 'SKILL.md', md('Moving', 'Two'));
    await read();
  });
  await later(61000, read); // 61 s after the first sight, 31 s after the change
  assert.ok(!teamIds().includes('team-moving'));
  await later(91000, read);
  assert.match(copyOf('moving'), /Two/);
});

test('an older .state.json without the time counts the folder as first seen now; copies it holds stay', async () => {
  const dir = library();
  skillIn(dir, 'kept', { 'SKILL.md': md('Kept') }, { shared: false });
  skillIn(dir, 'pending', { 'SKILL.md': md('Pending') }, { shared: false });
  await use(dir); await read(); // settleMs 0: both taken
  assert.deepEqual(teamIds().filter((x) => ['team-kept', 'team-pending'].includes(x)).sort(), ['team-kept', 'team-pending']);
  const file = path.join(userSkills.teamDir(), '.state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const s of Object.values(state.seen)) for (const k of Object.keys(s)) if (!['sig', 'reads', 'copied', 'bytes'].includes(k)) delete s[k];
  state.seen.pending = { ...state.seen.pending, copied: '' }; // seen twice but never copied, by an older Lumen
  fs.rmSync(path.join(userSkills.teamDir(), 'team-pending'), { recursive: true, force: true });
  fs.writeFileSync(file, JSON.stringify(state));
  userSkills.clearCache();
  teamSkills.LIMITS.settleMs = 60000;
  let st = await read();
  assert.ok(teamIds().includes('team-kept'), 'a copy already taken stays');
  assert.equal(noteFor(st, 'kept'), '');
  assert.ok(!teamIds().includes('team-pending'), 'no time recorded: first seen now');
  st = await later(61000, read);
  assert.ok(teamIds().includes('team-pending'));
});

test('a skill gone from two reads in a row is removed; a missing skills folder removes nothing', async () => {
  const dir = library();
  skillIn(dir, 'a', { 'SKILL.md': md('A') });
  await use(dir);
  assert.ok(teamIds().includes('team-a'));
  fs.renameSync(path.join(dir, 'skills'), path.join(dir, 'skills-away'));
  for (let i = 0; i < 3; i++) {
    const st = await read();
    assert.equal(st.reachable, true, 'the rest of the library is still read');
    assert.ok(teamIds().includes('team-a'), 'no skills folder: copies kept');
  }
  fs.renameSync(path.join(dir, 'skills-away'), path.join(dir, 'skills'));
  fs.renameSync(path.join(dir, 'skills', 'a'), path.join(dir, 'a-away'));
  await read();
  assert.ok(teamIds().includes('team-a'), 'gone from one read: kept');
  const st = await read();
  assert.ok(!teamIds().includes('team-a'), 'gone from two reads in a row: removed');
  assert.equal(fs.existsSync(path.join(userSkills.teamDir(), 'team-a')), false);
  assert.equal(st.counts.skills, 0);
});

test('a skill back before its second missing read is kept', async () => {
  const dir = library();
  skillIn(dir, 'a', { 'SKILL.md': md('A') });
  await use(dir);
  fs.renameSync(path.join(dir, 'skills', 'a'), path.join(dir, 'a-away'));
  await read();
  fs.renameSync(path.join(dir, 'a-away'), path.join(dir, 'skills', 'a'));
  await read();
  fs.renameSync(path.join(dir, 'skills', 'a'), path.join(dir, 'a-away'));
  await read();
  assert.ok(teamIds().includes('team-a'), 'the count of missing reads starts again');
});

test('links are skipped and named', async (t) => {
  const dir = library();
  const outside = path.join(temp, `outside ${++n}`);
  put(outside, 'SKILL.md', md('Outside'));
  put(outside, 'secret.md', 'SECRET');
  try { fs.symlinkSync(outside, path.join(dir, 'skills', 'linked'), 'junction'); } catch { t.skip('links cannot be made here'); return; }
  const inner = skillIn(dir, 'inner', { 'SKILL.md': md('Inner') }, { shared: false });
  fs.symlinkSync(outside, path.join(inner, 'references'), 'junction');
  skillIn(dir, 'fine', { 'SKILL.md': md('Fine') });
  await use(dir);
  const st = await read();
  const skipped = Object.fromEntries(st.skipped.map((s) => [s.file, s.why]));
  assert.equal(skipped['skills/linked'], 'leads outside the team library');
  assert.match(skipped['skills/inner'], /holds a link \(references\)/);
  assert.deepEqual(teamIds(), ['team-fine']);
  assert.equal(fs.existsSync(path.join(userSkills.teamDir(), 'team-linked')), false);
  assert.equal(fs.existsSync(path.join(userSkills.teamDir(), 'team-inner')), false);
  const all = fs.readdirSync(userSkills.teamDir(), { recursive: true }).map(String);
  assert.ok(!all.some((f) => f.includes('secret')), 'nothing of a linked folder is copied');
});

test('limits: bad names, too many files, too large, over 100 skills or 200 MB are skipped and named', async () => {
  userSkills.LIMITS.files = 2;
  userSkills.LIMITS.unpacked = 1000;
  userSkills.LIMITS.skillMd = 500;
  teamSkills.LIMITS.skills = 3;
  teamSkills.LIMITS.total = 1500;
  const dir = library();
  const pad = (k) => 'x'.repeat(k);
  skillIn(dir, 'Bad_Name', { 'SKILL.md': md('Bad') });
  skillIn(dir, 'con', { 'SKILL.md': md('Device') });
  skillIn(dir, 'a-ok', { 'SKILL.md': md('A') });
  skillIn(dir, 'b-big', { 'SKILL.md': md('B'), 'references/big.md': pad(1200) });
  skillIn(dir, 'c-many', { 'SKILL.md': md('C'), 'references/1.md': '1', 'references/2.md': '2', 'references/3.md': '3' });
  skillIn(dir, 'c-long', { 'SKILL.md': md('Long', pad(600)) });
  skillIn(dir, 'c-name', { 'SKILL.md': md('Name'), 'references/nul.txt': 'x' });
  skillIn(dir, 'd-ok', { 'SKILL.md': md('D'), 'references/d.md': pad(850) });
  skillIn(dir, 'e-over', { 'SKILL.md': md('E'), 'references/e.md': pad(600) });
  skillIn(dir, 'f-ok', { 'SKILL.md': md('F') });
  skillIn(dir, 'g-more', { 'SKILL.md': md('G') });
  skillIn(dir, 'b-none', { 'README.md': 'no SKILL.md here' });
  const st = await use(dir);
  const skipped = Object.fromEntries(st.skipped.map((s) => [s.file, s.why]));
  assert.match(skipped['skills/Bad_Name'], /name Lumen can't use/);
  assert.match(skipped['skills/con'], /name Lumen can't use/);
  assert.match(skipped['skills/b-big'], /larger than 1 KB/);
  assert.match(skipped['skills/c-many'], /more than 2 files/);
  assert.match(skipped['skills/c-long'], /a SKILL\.md larger than 1 KB/);
  // (Older Windows never makes a file called nul.txt: there is nothing to skip then.)
  if (fs.existsSync(path.join(dir, 'skills', 'c-name', 'references', 'nul.txt'))) assert.match(skipped['skills/c-name'], /file name Lumen can't use \(references\/nul\.txt\)/);
  assert.match(skipped['skills/e-over'], /more than 1 KB in all/);
  assert.match(skipped['skills/g-more'], /more than 3 team skills/);
  assert.match(skipped['skills/b-none'], /has no SKILL\.md/);
  assert.deepEqual(teamIds(), ['team-a-ok', 'team-d-ok', 'team-f-ok']);
  assert.equal(st.counts.skills, 3);
});

test('copies follow the library in Settings', async () => {
  const a = library();
  skillIn(a, 'from-a', { 'SKILL.md': md('From A') });
  await use(a);
  assert.deepEqual(teamIds(), ['team-from-a']);

  const b = library();
  skillIn(b, 'from-b', { 'SKILL.md': md('From B') });
  await use(b);
  assert.deepEqual(teamIds(), ['team-from-b'], 'another folder: the old library\'s copies are gone after its read');

  store.settings.set({ teamLibrary: '' });
  const reading = team.refresh();
  assert.deepEqual(fs.readdirSync(userSkills.teamDir()), [], 'no library: gone at once');
  await reading;
  assert.deepEqual(teamIds(), []);

  await use(b);
  assert.deepEqual(teamIds(), ['team-from-b']);
  fs.writeFileSync(path.join(userSkills.teamDir(), '.file-types.json'), JSON.stringify({ 'team-from-b': true }));
  fs.renameSync(b, `${b} offline`);
  try {
    const st = await read();
    assert.equal(st.reachable, false);
    assert.deepEqual(teamIds(), ['team-from-b'], 'a failed read keeps the copies');
    // A restart: the modules load again; what was copied and .state.json are on disk.
    for (const m of ['../lib/team-library', '../lib/team-skills']) delete require.cache[require.resolve(m)];
    team = require('../lib/team-library');
    teamSkills = require('../lib/team-skills');
    const again = await team.refresh();
    assert.equal(again.reachable, false);
    assert.equal(again.counts.skills, 1, 'Settings counts the kept copies');
    userSkills.clearCache();
    assert.deepEqual(teamIds(), ['team-from-b'], 'after a restart too');
    assert.ok(fs.existsSync(path.join(userSkills.teamDir(), '.state.json')));
    assert.ok(fs.existsSync(path.join(userSkills.teamDir(), '.file-types.json')), 'the person\'s choices stay with the same library');
  } finally { fs.renameSync(`${b} offline`, b); }
  const st = await read();
  assert.equal(st.reachable, true);
  assert.deepEqual(teamIds(), ['team-from-b']);
});

test('a skill that runs out of time keeps its old copy and the agents still refresh', async () => {
  const dir = library();
  const slow = skillIn(dir, 'slow', { 'SKILL.md': md('Slow', 'Old'), 'references/big.md': 'old' });
  const quick = skillIn(dir, 'quick', { 'SKILL.md': md('Quick', 'Old') });
  await use(dir);
  assert.match(copyOf('slow'), /Old/);
  // New versions of both skills, and a new shared prompt.
  for (const [folder, title] of [[slow, 'Slow'], [quick, 'Quick']]) {
    const files = { 'SKILL.md': md(title, 'New'), ...(folder === slow ? { 'references/big.md': 'new' } : {}) };
    for (const [rel, text] of Object.entries(files)) put(folder, rel, text);
    share(folder, files);
  }
  put(dir, 'prompts/p.json', JSON.stringify({ title: 'Weekly', text: 'Write the weekly update' }));
  teamSkills.LIMITS.copyMs = 50;
  const copyFile = fs.promises.copyFile;
  fs.promises.copyFile = (src, ...rest) => (String(src).endsWith('big.md') ? new Promise((resolve) => setTimeout(resolve, 400)) : copyFile(src, ...rest));
  let st;
  try { st = await read(); } finally { fs.promises.copyFile = copyFile; }
  assert.equal(st.reachable, true);
  assert.match(copyOf('slow'), /Old/, 'the skill that ran out of time keeps its old copy');
  assert.equal(copyOf('slow', 'references/big.md'), 'old');
  assert.match(noteFor(st, 'slow'), /took too long/);
  assert.match(copyOf('quick'), /New/, 'the others are finished');
  assert.ok(team.items('prompts').some((p) => p.id === 'team-p'), 'the rest of the library is read');
  await new Promise((resolve) => setTimeout(resolve, 450)); // the slow copy answers at last
  teamSkills.LIMITS.copyMs = TEAM_LIMITS.copyMs;
  st = await read();
  assert.match(copyOf('slow'), /New/, 'tried again at the next read');
  assert.equal(noteFor(st, 'slow'), '');
  assert.deepEqual(fs.readdirSync(userSkills.teamDir()).filter((f) => f.startsWith('.incoming') || f.startsWith('.old')), [], 'nothing half-made is left');
});

test('while one skill\'s look is still out, the other skills are not looked at', async () => {
  const dir = library();
  skillIn(dir, 'a-slow', { 'SKILL.md': md('A'), 'references/big.md': 'a' });
  skillIn(dir, 'b-slow', { 'SKILL.md': md('B'), 'references/big.md': 'b' });
  put(dir, 'prompts/p.json', JSON.stringify({ title: 'Weekly', text: 'Write the weekly update' }));
  teamSkills.LIMITS.copyMs = 50;
  const copyFile = fs.promises.copyFile;
  const slow = [];
  fs.promises.copyFile = (src, ...rest) => {
    if (!String(src).endsWith('big.md')) return copyFile(src, ...rest);
    slow.push(String(src));
    return new Promise((resolve) => setTimeout(resolve, 400));
  };
  let st;
  try { st = await use(dir); } finally { fs.promises.copyFile = copyFile; }
  assert.equal(slow.length, 1, 'only one look left hanging');
  assert.match(noteFor(st, 'a-slow'), /took too long/);
  assert.match(noteFor(st, 'b-slow'), /took too long/);
  assert.equal(st.reachable, true);
  assert.ok(team.items('prompts').some((p) => p.id === 'team-p'), 'the rest of the library is read');
  await new Promise((resolve) => setTimeout(resolve, 450));
  teamSkills.LIMITS.copyMs = TEAM_LIMITS.copyMs;
  await read();
  assert.deepEqual(teamIds(), ['team-a-slow', 'team-b-slow'], 'both copied once nothing is out');
});

test('a copy that finishes after another library is chosen leaves nothing behind', async () => {
  const dir = library(), other = library();
  skillIn(dir, 'x', { 'SKILL.md': md('X'), 'references/r.md': 'R' });
  const copyFile = fs.promises.copyFile;
  let changed = false;
  fs.promises.copyFile = async (...args) => {
    await copyFile(...args);
    store.settings.set({ teamLibrary: other }); changed = true; // Settings names another library while x is being copied
  };
  try {
    store.settings.set({ teamLibrary: dir });
    await team.refresh();
  } finally { fs.promises.copyFile = copyFile; }
  assert.ok(changed, 'the copy was under way');
  assert.equal(fs.existsSync(path.join(userSkills.teamDir(), 'team-x')), false, 'no copy of the old library');
  assert.notEqual(teamSkills.stateFolder(), dir, 'nothing saved for the old library');
  userSkills.clearCache();
  assert.deepEqual(teamIds(), []);
});

test('the skills part has its own time budget and never fails the read', async () => {
  const dir = library();
  skillIn(dir, 'one', { 'SKILL.md': md('One') });
  skillIn(dir, 'two', { 'SKILL.md': md('Two') });
  put(dir, 'agents/a.json', JSON.stringify({ name: 'Agent A' }));
  teamSkills.LIMITS.budgetMs = 0; // out of time before the first skill
  let st = await use(dir);
  assert.equal(st.reachable, true);
  assert.equal(st.counts.agents, 1);
  assert.deepEqual(teamIds(), []);
  assert.match(noteFor(st, 'one'), /took too long/);
  teamSkills.LIMITS.budgetMs = TEAM_LIMITS.budgetMs;
  st = await read();
  assert.deepEqual(teamIds(), ['team-one', 'team-two']);
});

test('a shared agent keeps its team skills', async () => {
  const dir = library();
  skillIn(dir, 'status-steps', { 'SKILL.md': md('Status steps') });
  put(dir, 'agents/a.json', JSON.stringify({ name: 'Agent A', skills: ['team-status-steps', 'team-nope', 'excel'] }));
  await use(dir);
  assert.deepEqual(team.items('assistants')[0].skills, ['team-status-steps', 'excel']);
});

// ---------- Share with my team ----------

// A skill of yours on this computer: <LUMEN_DATA>/skills/my-<name>/ with SKILL.md and files.
function mySkill(name, files, { origin = true } = {}) {
  const folder = path.join(userSkills.skillsDir(), `my-${name}`);
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) put(folder, rel, text);
  if (origin) put(folder, '.origin.json', JSON.stringify({ origin: 'written' }));
  userSkills.clearCache();
  return `my-${name}`;
}

test('Share with my team writes the skill folder and .shared.json; the next read lists it for everyone', async () => {
  const dir = library();
  await use(dir);
  const id = mySkill('status-steps', { 'SKILL.md': md('Status steps', 'End with PINEAPPLE.'), 'references/r.md': '# R', 'templates/t.md': 'T' });
  const r = await teamSkills.shareSkill(id);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.folder, 'skills/status-steps');
  const folder = path.join(dir, 'skills', 'status-steps');
  assert.deepEqual(fs.readdirSync(folder, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).sort(), ['.shared.json', 'SKILL.md', 'references', 'references/r.md', 'templates', 'templates/t.md']);
  assert.ok(!fs.existsSync(path.join(folder, '.origin.json')));
  const shared = JSON.parse(fs.readFileSync(path.join(folder, '.shared.json'), 'utf8'));
  assert.ok(shared.sharedBy && !Number.isNaN(Date.parse(shared.sharedAt)));
  assert.deepEqual(Object.keys(shared.files).sort(), ['SKILL.md', 'references/r.md', 'templates/t.md']);
  assert.equal(shared.files['references/r.md'], sha(Buffer.from('# R')));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')), ['status-steps'], 'no temporary folder left behind');
  assert.ok(teamIds().includes('team-status-steps'), 'the share answers once the library is read again, so the page lists it at once');
  assert.equal(team.status().counts.skills, 1);
  const st = await read(); // accepted at once because it matches .shared.json, with no second read
  assert.ok(teamIds().includes('team-status-steps'), JSON.stringify(st));
  assert.match(copyOf('status-steps'), /PINEAPPLE/);
  assert.equal(copyOf('status-steps', 'references/r.md'), '# R');
  assert.ok(skills.all().some((s) => s.id === 'my-status-steps'), 'yours stays');
});

test('sharing over a skill already there answers who and when, and replaces only when asked', async () => {
  const dir = library();
  await use(dir);
  skillIn(dir, 'status-steps', { 'SKILL.md': md('Old one', 'Old text'), 'references/old.md': 'old' });
  const id = mySkill('status-steps', { 'SKILL.md': md('New one', 'New text') });
  const again = await teamSkills.shareSkill(id);
  assert.equal(again.status, 409);
  assert.equal(again.exists.sharedBy, 'Priya');
  assert.equal(again.exists.sharedAt, '2026-12-03T10:00:00.000Z');
  assert.equal(again.exists.mine, false);
  assert.match(fs.readFileSync(path.join(dir, 'skills', 'status-steps', 'SKILL.md'), 'utf8'), /Old text/, 'nothing written');
  const r = await teamSkills.shareSkill(id, { replace: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  const folder = path.join(dir, 'skills', 'status-steps');
  assert.match(fs.readFileSync(path.join(folder, 'SKILL.md'), 'utf8'), /New text/);
  assert.ok(!fs.existsSync(path.join(folder, 'references', 'old.md')), 'the old folder is replaced whole');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')), ['status-steps'], 'old and temporary folders are gone');
  await read();
  assert.match(copyOf('status-steps'), /New text/);
});

test('sharing again a skill the library already holds exactly is not asked about; a changed one is, as yours', async () => {
  const dir = library();
  await use(dir);
  const id = mySkill('twice', { 'SKILL.md': md('Twice', 'One'), 'references/r.md': '# R' });
  assert.equal((await teamSkills.shareSkill(id)).ok, true);
  const sharedFile = path.join(dir, 'skills', 'twice', '.shared.json');
  const before = fs.readFileSync(sharedFile, 'utf8');
  const same = await teamSkills.shareSkill(id);
  assert.equal(same.ok, true, JSON.stringify(same));
  assert.equal(same.folder, 'skills/twice');
  assert.equal(fs.readFileSync(sharedFile, 'utf8'), before, 'nothing written');
  mySkill('twice', { 'SKILL.md': md('Twice', 'Two'), 'references/r.md': '# R' });
  const changed = await teamSkills.shareSkill(id);
  assert.equal(changed.status, 409);
  assert.equal(changed.exists.sharedBy, JSON.parse(before).sharedBy);
  assert.equal(changed.exists.mine, true);
  // Same files as someone else's: the folder's own files are compared, not only its .shared.json.
  put(path.join(dir, 'skills', 'twice'), 'SKILL.md', md('Twice', 'Two'));
  put(path.join(dir, 'skills', 'twice'), 'extra.md', 'added by hand');
  assert.equal((await teamSkills.shareSkill(id)).status, 409, 'an extra file in the folder: not the same');
});

test('a skill with links or refused files is not shared, and the message names them', async (t) => {
  const dir = library();
  await use(dir);
  const outside = path.join(temp, `outside ${++n}`);
  put(outside, 'secret.txt', 'secret');
  const id = mySkill('linky', { 'SKILL.md': md('Linky'), 'references/ok.md': 'ok' });
  try { fs.symlinkSync(outside, path.join(userSkills.skillsDir(), id, 'references', 'out'), 'junction'); } catch { t.skip('links not allowed here'); return; }
  const r = await teamSkills.shareSkill(id);
  assert.equal(r.status, 400);
  assert.match(r.error, /references\/out/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')), [], 'nothing written');
});

test('sharing needs a library, a skill of yours, and a folder that answers', async () => {
  const id = mySkill('lonely', { 'SKILL.md': md('Lonely') });
  assert.match((await teamSkills.shareSkill(id)).error, /team library folder in Settings/);
  const dir = library();
  await use(dir);
  for (const bad of ['team-x', 'excel', 'nope', '../my-x', 'my-UPPER']) assert.equal((await teamSkills.shareSkill(bad)).status, 400, bad);
  assert.equal((await teamSkills.shareSkill('my-no-such-skill')).status, 404);
  userSkills.LIMITS.skillMd = 10;
  assert.match((await teamSkills.shareSkill(id)).error, /larger than/);
});

test('folders starting with a dot under skills/ are never read as skills', async () => {
  const dir = library();
  skillIn(dir, '.sharing-abc', { 'SKILL.md': md('Half done') });
  skillIn(dir, '.replaced-abc', { 'SKILL.md': md('Old') });
  skillIn(dir, 'real', { 'SKILL.md': md('Real') });
  const st = await use(dir);
  assert.deepEqual(teamIds(), ['team-real']);
  assert.deepEqual(st.skipped.filter((s) => /\.sharing|\.replaced/.test(s.file)), []);
});

test('a skills/ folder that is a link leading outside the library is not written to', async (t) => {
  const dir = path.join(temp, `library ${++n}`);
  const outside = path.join(temp, `outside ${++n}`);
  fs.mkdirSync(path.join(dir), { recursive: true }); fs.mkdirSync(outside, { recursive: true });
  try { fs.symlinkSync(outside, path.join(dir, 'skills'), 'junction'); } catch { t.skip('links not allowed here'); return; }
  await use(dir);
  const r = await teamSkills.shareSkill(mySkill('via-link', { 'SKILL.md': md('Via link') }));
  assert.equal(r.status, 400); assert.match(r.error, /leads somewhere else/);
  assert.deepEqual(fs.readdirSync(outside), [], 'nothing written outside');
});

test('a target that is a link is never replaced or written through', async (t) => {
  const dir = library();
  const outside = path.join(temp, `outside ${++n}`);
  put(outside, 'keep.txt', 'keep');
  try { fs.symlinkSync(outside, path.join(dir, 'skills', 'linked'), 'junction'); } catch { t.skip('links not allowed here'); return; }
  await use(dir);
  const id = mySkill('linked', { 'SKILL.md': md('Linked') });
  for (const replace of [false, true]) {
    const r = await teamSkills.shareSkill(id, { replace });
    assert.equal(r.status, 400, JSON.stringify(r)); assert.match(r.error, /something other than a skill folder/);
  }
  assert.deepEqual(fs.readdirSync(outside), ['keep.txt']);
});

test('Replace puts the old folder back when the new one cannot be renamed in', async () => {
  const dir = library();
  skillIn(dir, 'status-steps', { 'SKILL.md': md('Old one', 'Old text') });
  await use(dir);
  const id = mySkill('status-steps', { 'SKILL.md': md('New one', 'New text') });
  const real = fs.promises.rename;
  fs.promises.rename = async (from, to) => { if (path.basename(from).startsWith('.sharing-')) throw Object.assign(new Error('denied'), { code: 'EPERM' }); return real(from, to); };
  let r;
  try { r = await teamSkills.shareSkill(id, { replace: true }); } finally { fs.promises.rename = real; }
  assert.equal(r.status, 500); assert.match(r.error, /EPERM/);
  assert.match(fs.readFileSync(path.join(dir, 'skills', 'status-steps', 'SKILL.md'), 'utf8'), /Old text/, 'the old folder is back');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')), ['status-steps'], 'no temporary or replaced folder left');
});

test('if the old folder cannot be put back either, the answer says where it is', async () => {
  const dir = library();
  skillIn(dir, 'status-steps', { 'SKILL.md': md('Old one', 'Old text') });
  await use(dir);
  const id = mySkill('status-steps', { 'SKILL.md': md('New one', 'New text') });
  const real = fs.promises.rename;
  fs.promises.rename = async (from, to) => { if (/^\.(sharing|replaced)-/.test(path.basename(from))) throw Object.assign(new Error('denied'), { code: 'EPERM' }); return real(from, to); };
  let r;
  try { r = await teamSkills.shareSkill(id, { replace: true }); } finally { fs.promises.rename = real; }
  assert.equal(r.status, 500); assert.match(r.error, /skills\/\.replaced-/);
  assert.ok(fs.readdirSync(path.join(dir, 'skills')).some((f) => f.startsWith('.replaced-')));
});
