// Plan 32, Release 2: the AI asks to run a program of the person's own skill, the person decides on a card, Lumen runs
// it, records what it changed on the reply, tells the AI and carries on. Also: when the tool is offered at all, "don't
// ask again in this chat" (D9) and what ends it, Don't run, and the routes for allowing a skill.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-script-wiring-'));
const project = path.join(temp, 'project');
fs.mkdirSync(project);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
process.env.LUMEN_MXC_EXEC = 'off'; // no MXC sandbox here, even if it is installed: programs run as in Release 2 and say so (Release 3)
const server = require('../server');
const store = require('../lib/store');
const skills = require('../lib/skills');
const userSkills = require('../lib/user-skills');
const trust = require('../lib/skill-trust');
const scriptProposals = require('../lib/script-proposals');
const decisions = require('../lib/server/script-decisions');
const { running } = require('../lib/server/chat');
const { pendingChangeSet, proposalTool } = require('../lib/tool-labels');
const registry = require('../providers');
const SKILLS = path.join(store.DATA, 'skills');
let base;

// A stand-in engine: each turn calls `next(opts, emit)` when set (and remembers what it was given).
const runs = [];
let next = null;
registry.providers.scripttest = {
  id: 'scripttest', name: 'Test engine', vendor: 'Lumen tests', description: 'Stand-in engine', models: [], supportsResume: false,
  async detect() { return { available: true, version: 'test' }; },
  async run(opts, emit) { runs.push(opts); if (next) await next(opts, emit); emit({ type: 'text', text: 'ok' }); },
  async complete() { return 'Test chat'; },
};
// The engine asks to run a program, as run_skill_script would: the request is staged and its id comes back.
const asks = (skill, script, args = []) => (opts, emit) => { const p = scriptProposals.stage(opts.conversationId, { skill, script, args, reason: 'Tidy it' }); emit({ type: 'approval', id: p.id }); };

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace: project, providerId: 'scripttest', access: 'edit' });
  trust.useKeyForTests(Buffer.alloc(32, 5));
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });
test.beforeEach(() => { next = null; runs.length = 0; decisions.clearAllowances(); });

async function request(p, method = 'GET', body) {
  const res = await fetch(base + p, { method, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.startsWith('application/json') ? await res.json() : await res.text() };
}
function makeSkill(id, files, origin) {
  const folder = path.join(SKILLS, id);
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [rel, text] of Object.entries({ 'SKILL.md': `---\ntitle: ${id}\n---\n\nTidy things.\n`, ...files })) {
    const f = path.join(folder, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
  }
  if (origin) fs.writeFileSync(path.join(folder, '.origin.json'), JSON.stringify({ origin, at: Date.now() }));
  userSkills.clearCache();
  return folder;
}
const TIDY = { 'scripts/tidy.js': 'const fs=require("fs");const n=process.argv[2]||"tidy";fs.writeFileSync(n+".txt","tidied "+n);if(fs.existsSync("notes.md"))fs.writeFileSync("notes.md","# Notes, tidied");console.log("did "+n)' };
// Until the chat is quiet: no reply running and no automatic run after one (each run may start another turn).
const idle = async (id) => {
  for (let i = 0; i < 400; i++) {
    if (running.has(id)) { await new Promise((r) => setTimeout(r, 25)); continue; }
    await decisions.settled(id);
    if (!running.has(id)) return;
  }
};
async function chat(message, extra = {}) {
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ message, providerId: 'scripttest', skills: ['my-tidy'], ...extra }) });
  const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  const conv = events.find((e) => e.type === 'conversation');
  await idle(conv.conversation.id);
  return { id: conv.conversation.id, reply: conv.assistantMessageId, events };
}
const card = async (convId) => (await request(`/api/chat/${convId}/approvals`)).data.find((x) => x.kind === 'script');
const run = async (convId, id, body) => { const r = await request(`/api/chat/${convId}/approvals/${id}`, 'POST', body); await idle(convId); return r; };

test('the ls- id is a proposal of the lumen tool run_skill_script', () => {
  assert.equal(pendingChangeSet('x {"pending": "ls-123e4567-e89b-12d3-a456-426614174000"}'), 'ls-123e4567-e89b-12d3-a456-426614174000');
  assert.equal(proposalTool('lumen', 'run_skill_script'), true);
  assert.equal(proposalTool('office', 'run_skill_script'), false);
});

test('the tool is offered only in edit chats a person started, for active skills allowed to run programs', () => {
  makeSkill('my-tidy', TIDY);
  const tidy = skills.all().find((s) => s.id === 'my-tidy');
  const cfg = (access, ctx) => skills.toolConfig([tidy], access, project, { dataDir: store.DATA, conversationId: 'c1', ...ctx });
  const has = (c) => !!c?.allow.some((a) => a.server === 'lumen' && a.tool === 'run_skill_script');
  assert.equal(has(cfg('edit', { scriptSkills: ['my-tidy'] })), true);
  assert.equal(cfg('edit', { scriptSkills: ['my-tidy'] }).servers.lumen.env.LUMEN_SCRIPT_SKILLS, 'my-tidy');
  assert.equal(has(cfg('read', { scriptSkills: ['my-tidy'] })), false);
  assert.equal(has(cfg('chat', { scriptSkills: ['my-tidy'] })), false);
  assert.equal(has(cfg('edit', { scriptSkills: ['my-tidy'], scheduled: true })), false);
  assert.equal(has(cfg('edit', { scriptSkills: ['my-tidy'], stageChat: true })), false);
  assert.equal(has(cfg('edit', { scriptSkills: [] })), false);
  assert.equal(has(cfg('edit', { scriptSkills: ['my-other'] })), false, 'only skills active in this chat');
  // No skill can ask for it by name.
  const sneaky = makeSkill('my-sneaky', {});
  fs.writeFileSync(path.join(sneaky, 'SKILL.md'), '---\ntitle: S\ntools: lumen:run_skill_script, run_skill_script\n---\n\nS.\n');
  userSkills.clearCache();
  assert.equal(has(skills.toolConfig([skills.all().find((s) => s.id === 'my-sneaky')], 'edit', project, { dataDir: store.DATA })), false);
});

test('the lumen tool stages a request and only for the skills it was given', () => {
  const env = { LUMEN_SCRIPT_SKILLS: process.env.LUMEN_SCRIPT_SKILLS, LUMEN_CONVERSATION_ID: process.env.LUMEN_CONVERSATION_ID };
  const file = require.resolve('../tools/lumen-mcp');
  const load = (skillsEnv) => { delete require.cache[file]; process.env.LUMEN_SCRIPT_SKILLS = skillsEnv; process.env.LUMEN_CONVERSATION_ID = 'conv-tool'; return require(file).TOOLS; };
  try {
    assert.equal(load('').some((t) => t.name === 'run_skill_script'), false);
    const tool = load('my-tidy').find((t) => t.name === 'run_skill_script');
    assert.ok(tool);
    const text = tool.run({ skill: 'my-tidy', script: 'scripts\\tidy.js', args: ['a'] });
    const id = pendingChangeSet(text);
    assert.match(id, /^ls-/);
    assert.deepEqual(scriptProposals.load('conv-tool', id).args, ['a']);
    assert.equal(scriptProposals.load('conv-tool', id).script, 'scripts/tidy.js');
    assert.throws(() => tool.run({ skill: 'my-other', script: 'scripts/tidy.js' }), /can't run programs in this chat/);
    assert.throws(() => tool.run({ skill: 'my-tidy', script: 'scripts/tidy.cmd' }), /Only \.ps1, \.js and \.py/);
    assert.throws(() => tool.run({ skill: 'my-tidy', script: 'scripts/tidy.js', args: Array(21).fill('x') }), /at most 20/);
  } finally {
    delete require.cache[file];
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('allowing a skill from its Files: the state, the fingerprint and stopping', async () => {
  makeSkill('my-tidy', TIDY);
  let r = await request('/api/skills/my-tidy/programs');
  assert.equal(r.data.state, 'none');
  assert.equal(r.data.supported, true);
  assert.equal(r.data.dataInFolder, false);
  r = await request('/api/skills/my-tidy/programs', 'POST');
  assert.equal(r.data.state, 'ok');
  assert.match(r.data.short, /^[0-9a-f]{12}$/);
  fs.appendFileSync(path.join(SKILLS, 'my-tidy', 'scripts', 'tidy.js'), '\n');
  assert.equal((await request('/api/skills/my-tidy/programs')).data.state, 'changed');
  assert.equal((await request('/api/skills/my-tidy/programs', 'DELETE')).data.state, 'none');
  assert.equal((await request('/api/skills/excel/programs', 'POST')).status, 404);
  const view = await request('/api/skills/my-tidy/files?path=scripts/tidy.js');
  assert.match(view.data.text, /tidied/);
  assert.equal((await request('/api/skills/my-tidy/files?path=../../secrets/x')).status, 400);
});

test('the AI asks, the card shows it, Run runs it, records the files and the chat carries on', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  fs.writeFileSync(path.join(project, 'notes.md'), '# Notes');
  next = asks('my-tidy', 'scripts/tidy.js', ['first']);
  const { id, reply } = await chat('Tidy my notes');
  assert.ok(runs[0].tools.allow.some((a) => a.tool === 'run_skill_script'), 'the engine was offered the tool');
  next = null;
  const c = await card(id);
  assert.equal(c.status, 'pending');
  assert.equal(c.script, 'scripts/tidy.js');
  assert.deepEqual(c.args, ['first']);
  assert.equal(c.offerAlways, true, 'a skill written here may offer "don\'t ask again"');
  assert.equal(c.sandbox, 'none', 'the card says the program runs without a sandbox on this computer');
  assert.deepEqual(c.network, []);
  assert.equal(fs.existsSync(path.join(project, 'first.txt')), false, 'nothing ran before Run');
  // A fingerprint other than the folder's is refused.
  assert.equal((await run(id, c.id, { hash: 'f'.repeat(64) })).data.status, 'refused');
  next = asks('my-tidy', 'scripts/tidy.js', ['first']);
  await chat('Again', { conversationId: id });
  next = null;
  const c2 = (await request(`/api/chat/${id}/approvals`)).data.filter((x) => x.kind === 'script').at(-1);
  runs.length = 0;
  const done = await run(id, c2.id, { hash: c2.hash });
  assert.equal(done.status, 200);
  assert.equal(done.data.status, 'ran');
  assert.equal(done.data.result.exitCode, 0);
  assert.equal(done.data.result.sandbox, 'none');
  assert.equal(done.data.sandbox, 'none');
  assert.match(done.data.result.output, /did first/);
  assert.deepEqual(done.data.result.files.sort(), ['first.txt', 'notes.md']);
  assert.equal(done.data.followUp, true);
  assert.equal(fs.readFileSync(path.join(project, 'first.txt'), 'utf8'), 'tidied first');
  // The follow-up turn told the AI the result; the chat shows a small line, not a message from the person.
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, /The user ran tidy\.js from the skill "my-tidy" with inputs "first"\. It ended with exit code 0\./);
  assert.match(runs[0].prompt, /did first/);
  const conv = store.conversations.get(id);
  const line = conv.messages.at(-2);
  assert.equal(line.role, 'user');
  assert.equal(line.auto, 'script');
  assert.equal(line.content, 'Lumen ran tidy.js and is continuing.');
  // The reply that holds the card has the files, and See changes can put notes.md back.
  const holder = conv.messages.find((m) => (m.approvals || []).includes(c2.id));
  assert.ok(holder.files.some((f) => f.endsWith('first.txt')));
  assert.ok(holder.changes.created.some((f) => f.endsWith('first.txt')));
  assert.ok(holder.changes.changed.some((f) => f.endsWith('notes.md')));
  const manifest = JSON.parse(fs.readFileSync(path.join(project, '.lumen', 'snapshots', holder.id, '.manifest.lumen.json'), 'utf8'));
  const before = manifest.files.find((e) => e.path.endsWith('notes.md')).before;
  assert.equal(fs.readFileSync(before, 'utf8'), '# Notes');
  // Deciding twice is refused; the audit has the run.
  assert.equal((await run(id, c2.id, { hash: c2.hash })).status, 409);
  const audit = fs.readFileSync(path.join(store.DATA, 'skill-script-audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(audit.some((l) => l.event === 'run' && l.conversationId === id && l.exitCode === 0 && l.sandbox === 'none'));
  assert.ok(audit.some((l) => l.event === 'refused' && l.reason === 'changed'));
  assert.ok(reply);
});

test('a run stored before Release 3 (no sandbox field) shows as run without a sandbox, whatever this computer has now', async () => {
  makeSkill('my-tidy', TIDY);
  const p = scriptProposals.stage('c-old', { skill: 'my-tidy', script: 'scripts/tidy.js', args: [] });
  p.status = 'ran'; p.result = { exitCode: 0, output: 'did', files: [], message: 'Ran successfully.' };
  scriptProposals.save(p);
  assert.equal((await decisions.describe(p)).sandbox, 'none');
  p.result.sandbox = 'mxc';
  assert.equal((await decisions.describe(p)).sandbox, 'mxc');
});

test('Don\'t run tells the AI and starts nothing', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['never']);
  const { id } = await chat('Tidy');
  next = null;
  const c = await card(id);
  runs.length = 0;
  const r = await request(`/api/chat/${id}/approvals/${c.id}`, 'DELETE');
  assert.equal(r.data.status, 'not-run');
  assert.equal(r.data.sandbox, null, 'a card decided without a run has no protection line');
  await idle(id);
  assert.equal(runs.length, 0);
  assert.equal(fs.existsSync(path.join(project, 'never.txt')), false);
  assert.match(store.conversations.get(id).adoNotes.at(-1).text, /chose not to run tidy\.js/);
});

test('"Run and don\'t ask again" runs the next request by itself, until the skill changes', async () => {
  const folder = makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['one']);
  const { id } = await chat('Tidy');
  next = null;
  const c = await card(id);
  await run(id, c.id, { hash: c.hash, always: true });
  // The next turn's request runs without a click, shown as automatic.
  next = asks('my-tidy', 'scripts/tidy.js', ['two']);
  await chat('More', { conversationId: id });
  next = null;
  await idle(id);
  assert.equal(fs.readFileSync(path.join(project, 'two.txt'), 'utf8'), 'tidied two');
  const auto = (await request(`/api/chat/${id}/approvals`)).data.filter((x) => x.kind === 'script').at(-1);
  assert.equal(auto.status, 'ran');
  assert.equal(auto.auto, true);
  assert.equal(auto.allowed, true);
  assert.ok(JSON.parse(`[${fs.readFileSync(path.join(store.DATA, 'skill-script-audit.jsonl'), 'utf8').trim().split('\n').join(',')}]`).some((l) => l.event === 'automatic' && l.conversationId === id));
  // A changed skill folder ends it: allow the new version, and the request waits for a click again.
  fs.appendFileSync(path.join(folder, 'scripts', 'tidy.js'), '\n// changed');
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['three']);
  await chat('Again', { conversationId: id });
  next = null;
  assert.equal(fs.existsSync(path.join(project, 'three.txt')), false);
  assert.equal((await request(`/api/chat/${id}/approvals`)).data.filter((x) => x.kind === 'script').at(-1).status, 'pending');
  // Another chat never inherits it.
  next = asks('my-tidy', 'scripts/tidy.js', ['four']);
  await chat('Other chat');
  next = null;
  assert.equal(fs.existsSync(path.join(project, 'four.txt')), false);
});

test('Stop allowing ends "don\'t ask again"', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['s1']);
  const { id } = await chat('Tidy');
  next = null;
  const c = await card(id);
  await run(id, c.id, { hash: c.hash, always: true });
  assert.equal((await request(`/api/chat/${id}/approvals/${c.id}`, 'POST', { stopAllowing: true })).data.ok, true);
  next = asks('my-tidy', 'scripts/tidy.js', ['s2']);
  await chat('More', { conversationId: id });
  next = null;
  assert.equal(fs.existsSync(path.join(project, 's2.txt')), false);
});

test('an uploaded skill offers "don\'t ask again" only after a run by hand', async () => {
  makeSkill('my-tidy', TIDY, 'uploaded');
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['u1']);
  const { id } = await chat('Tidy');
  next = null;
  const c = await card(id);
  assert.equal(c.offerAlways, false);
  const r = await run(id, c.id, { hash: c.hash, always: true });
  assert.equal(r.data.status, 'ran');
  next = asks('my-tidy', 'scripts/tidy.js', ['u2']);
  await chat('More', { conversationId: id });
  next = null;
  assert.equal(fs.existsSync(path.join(project, 'u2.txt')), false, '"always" was not taken before a run by hand');
  const c2 = (await request(`/api/chat/${id}/approvals`)).data.filter((x) => x.kind === 'script').at(-1);
  assert.equal(c2.offerAlways, true);
});

test('a skill not allowed is not offered the tool, and a chat that can\'t edit refuses to run', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'DELETE');
  const { id } = await chat('Tidy');
  assert.ok(!runs[0].tools?.allow.some((a) => a.tool === 'run_skill_script'));
  // A request in a read-only chat (staged by hand) is refused when Run is clicked.
  await request('/api/skills/my-tidy/programs', 'POST');
  const conv = store.conversations.get(id);
  conv.access = 'read'; store.conversations.save(conv);
  const p = scriptProposals.stage(id, { skill: 'my-tidy', script: 'scripts/tidy.js', args: ['ro'] });
  conv.messages.at(-1).approvals = [p.id]; store.conversations.save(conv);
  const c = await card(id);
  const r = await run(id, p.id, { hash: c.hash });
  assert.equal(r.data.status, 'refused');
  assert.match(r.data.result.message, /Create & edit files/);
  assert.equal(fs.existsSync(path.join(project, 'ro.txt')), false);
});

test('scheduled checks and workflow stages never get the tool', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  const conv = store.conversations.create({ assistantId: 'lumen', workspace: project, access: 'edit', skills: ['my-tidy'], scheduled: true });
  await chat('Scheduled', { conversationId: conv.id });
  assert.ok(!runs.at(-1).tools?.allow.some((a) => a.tool === 'run_skill_script'));
});

test('Apply all never runs a program, and deleting a chat removes its requests', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['bulk']);
  const { id } = await chat('Tidy');
  next = null;
  const c = await card(id);
  const r = await request(`/api/chat/${id}/approvals/apply-all`, 'POST', { ids: [c.id] });
  assert.deepEqual(r.data, []);
  assert.equal(fs.existsSync(path.join(project, 'bulk.txt')), false);
  await request(`/api/conversations/${id}`, 'DELETE');
  assert.equal(fs.existsSync(path.join(store.DATA, 'script-pending', id)), false);
});

test('automatic follow-ups stop after five in a row without the person', async () => {
  makeSkill('my-tidy', TIDY);
  await request('/api/skills/my-tidy/programs', 'POST');
  next = asks('my-tidy', 'scripts/tidy.js', ['loop']);
  const { id } = await chat('Tidy');
  const c = await card(id);
  // Every turn asks again; allowed for the chat, each runs by itself and starts another turn.
  await run(id, c.id, { hash: c.hash, always: true });
  await idle(id);
  next = null;
  const autos = store.conversations.get(id).messages.filter((m) => m.auto === 'script').length;
  assert.equal(autos, decisions.AUTO_LIMIT);
});
