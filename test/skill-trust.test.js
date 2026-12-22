// Plan 32, Release 2: which skills may run programs (lib/skill-trust.js). The whole skill folder is fingerprinted;
// approval is stored with an HMAC under a key kept through DPAPI, so an entry written by anything else doesn't verify;
// a changed file needs approving again; trust is never in a backup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-skill-trust-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const trust = require('../lib/skill-trust');
const SKILLS = path.join(process.env.LUMEN_DATA, 'skills');
const KEY = Buffer.alloc(32, 7);

test.before(() => trust.useKeyForTests(KEY));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

function makeSkill(id, files) {
  const folder = path.join(SKILLS, id);
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) { const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  return folder;
}
const SKILL = { 'SKILL.md': '---\ntitle: Tidy\n---\n\nTidy.\n', 'scripts/tidy.js': 'console.log(1)', 'references/notes.md': '# Notes' };

test('the fingerprint covers every file, is stable, and leaves out .origin.json and links', async () => {
  const folder = makeSkill('my-tidy', SKILL);
  const a = await trust.fingerprint(folder);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(a.files.map((f) => f.rel), ['SKILL.md', 'references/notes.md', 'scripts/tidy.js']);
  fs.writeFileSync(path.join(folder, '.origin.json'), '{"origin":"uploaded"}');
  assert.equal((await trust.fingerprint(folder)).hash, a.hash);
  const outside = fs.mkdtempSync(path.join(temp, 'outside-'));
  fs.writeFileSync(path.join(outside, 'x.txt'), 'x');
  fs.symlinkSync(outside, path.join(folder, 'references', 'linked'), 'junction');
  assert.equal((await trust.fingerprint(folder)).hash, a.hash, 'a junction is never followed');
  fs.rmSync(path.join(folder, 'references', 'linked'));
  fs.writeFileSync(path.join(folder, 'references', 'notes.md'), '# Notes, changed');
  assert.notEqual((await trust.fingerprint(folder)).hash, a.hash, 'a changed reference file changes the fingerprint');
  assert.equal(trust.short(a.hash), a.hash.slice(0, 12));
});

test('allowing a skill records it; a changed folder is no longer allowed', async () => {
  const folder = makeSkill('my-tidy', SKILL);
  assert.equal((await trust.check('my-tidy')).state, 'none');
  const { hash } = await trust.allow('my-tidy');
  assert.deepEqual(await trust.check('my-tidy'), { state: 'ok', hash });
  fs.writeFileSync(path.join(folder, 'scripts', 'tidy.js'), 'console.log(2)');
  const changed = await trust.check('my-tidy');
  assert.equal(changed.state, 'changed');
  assert.notEqual(changed.hash, hash);
  await trust.revoke('my-tidy');
  assert.equal((await trust.check('my-tidy')).state, 'none');
});

test('an entry written by anything else, or moved to another skill, does not verify', async () => {
  makeSkill('my-tidy', SKILL);
  makeSkill('my-other', SKILL);
  await trust.allow('my-tidy');
  const file = path.join(process.env.LUMEN_DATA, 'skill-trust.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  // The same files in another skill: copying the entry across doesn't allow it.
  saved.entries['my-other'] = { ...saved.entries['my-tidy'] };
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.equal((await trust.check('my-other')).state, 'forged');
  // A made-up mac.
  saved.entries['my-tidy'].mac = 'ab'.repeat(32);
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.equal((await trust.check('my-tidy')).state, 'forged');
  // A later time with the old mac.
  await trust.allow('my-tidy');
  const again = JSON.parse(fs.readFileSync(file, 'utf8'));
  again.entries['my-tidy'].at += 1000;
  fs.writeFileSync(file, JSON.stringify(again));
  assert.equal((await trust.check('my-tidy')).state, 'forged');
  // Under another key (another Windows user), nothing verifies.
  await trust.allow('my-tidy');
  trust.useKeyForTests(Buffer.alloc(32, 9));
  assert.equal((await trust.check('my-tidy')).state, 'forged');
  trust.useKeyForTests(KEY);
});

test('a broken trust file allows nothing and is not a crash', async () => {
  makeSkill('my-tidy', SKILL);
  fs.writeFileSync(path.join(process.env.LUMEN_DATA, 'skill-trust.json'), '{not json');
  assert.equal((await trust.check('my-tidy')).state, 'none');
  await trust.allow('my-tidy');
  assert.equal((await trust.check('my-tidy')).state, 'ok');
});

test('a skill that is not a user skill, or has no folder, is never allowed', async () => {
  await assert.rejects(() => trust.allow('excel'), /only skills of yours or your team's/i);
  await assert.rejects(() => trust.allow('my-missing'), /could not be found/i);
  assert.equal((await trust.check('my-missing')).state, 'none');
});

test('copying fingerprints what it copies, and the copy is what runs', async () => {
  const folder = makeSkill('my-tidy', SKILL);
  const dest = path.join(temp, 'copy-1');
  const copied = await trust.copyTo(folder, dest);
  assert.equal(copied.hash, (await trust.fingerprint(folder)).hash);
  assert.equal(fs.readFileSync(path.join(dest, 'scripts', 'tidy.js'), 'utf8'), 'console.log(1)');
  assert.equal(fs.existsSync(path.join(dest, '.origin.json')), false);
});

test('a skill never allowed is not fingerprinted when a chat looks for skills that may run programs', async () => {
  const folder = makeSkill('my-never', SKILL);
  makeSkill('my-tidy', SKILL);
  await trust.allow('my-tidy');
  const real = fs.promises.readFile;
  const read = [];
  fs.promises.readFile = function (p, ...rest) { read.push(String(p)); return real.call(this, p, ...rest); };
  let ids;
  try {
    ids = await trust.scriptSkills([
      { id: 'my-never', source: 'user', scripts: ['scripts/tidy.js'] },
      { id: 'my-tidy', source: 'user', scripts: ['scripts/tidy.js'] },
    ]);
  } finally { fs.promises.readFile = real; }
  assert.deepEqual(ids, ['my-tidy']);
  assert.ok(read.some((p) => p.includes('my-tidy')), 'the allowed one is checked');
  assert.deepEqual(read.filter((p) => p.startsWith(folder)), [], 'no file of the one never allowed is read');
  await trust.revoke('my-tidy');
});

test('without a key store (not Windows), nothing can be allowed', async () => {
  makeSkill('my-tidy', SKILL);
  trust.useKeyForTests(null);
  assert.equal(trust.supported(), false);
  await assert.rejects(() => trust.allow('my-tidy'), /only available on Windows/i);
  assert.equal((await trust.check('my-tidy')).state, 'none');
  trust.useKeyForTests(KEY);
  assert.equal(trust.supported(), true);
});

test('the key is created once through the secret store and kept in memory', async () => {
  const calls = [];
  const fake = { supported: () => true, has: () => calls.some((c) => c[0] === 'save'), async load() { calls.push(['load']); return this.v || null; }, async save(n, v) { calls.push(['save', n]); this.v = v; } };
  trust.useSecretsForTests(fake);
  makeSkill('my-tidy', SKILL);
  await trust.allow('my-tidy');
  await trust.check('my-tidy');
  await trust.check('my-tidy');
  assert.deepEqual(calls.filter((c) => c[0] === 'save'), [['save', 'skill-trust-key']]);
  assert.ok(calls.filter((c) => c[0] === 'load').length <= 1, 'loaded at most once');
  assert.equal((await trust.check('my-tidy')).state, 'ok');
  trust.useKeyForTests(KEY);
});
