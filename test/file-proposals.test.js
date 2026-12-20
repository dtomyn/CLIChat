// Approve cards for drafted updates to Markdown sections (plan 29, task 3). propose_section_update stages a proposal
// under data/file-pending/<chat>/; nothing is written until a person clicks Apply, which writes "<name> (updated).md"
// with only that section replaced, or refuses when the section changed after the draft was made.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-file-proposals-'));
const workspace = path.join(temp, 'workspace');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
process.env.LUMEN_NO_MAP_WATCH = '1';
process.env.OFFICE_MCP_ROOT = workspace;
delete process.env.OFFICE_MCP_READONLY;
delete process.env.OFFICE_MCP_FOLDERS;
delete process.env.FILE_NO_PROPOSALS;

const server = require('../server');
const store = require('../lib/store');
const fileProposals = require('../lib/file-proposals');
const { decideFileProposal } = require('../lib/server/file-decisions');
const { pendingChangeSet, proposalTool, officeLabel } = require('../lib/tool-labels');
const skills = require('../lib/skills');
const build = require('../tools/program-map/build');
const changes = require('../tools/program-map/changes');
const replyChanges = require('../lib/server/changes');
const { TOOLS } = require('../tools/office-mcp');

const propose = TOOLS.find((t) => t.name === 'propose_section_update');
let base;

const REQS = '# Requirements\n\n## BR-1 Fees\n\nThe renewal fee is $12.\n';
const DESIGN = '# Design\r\n\r\nIntro text.\r\n\r\n## FD-1 Pay\r\n\r\nThe payment screen charges the fee from BR-1.\r\n\r\n## FD-2 Receipt\r\n\r\nA receipt is emailed.\r\n';
const NEW_SECTION = '## FD-1 Pay\n\nThe payment screen charges the $12 fee from BR-1.';

/** A folder in the workspace with a requirement and a design that refers to it. */
function folder(name, design = DESIGN) {
  const dir = path.join(workspace, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Requirements.md'), REQS);
  fs.writeFileSync(path.join(dir, 'Design.md'), design);
  return dir;
}
/** A chat in the workspace with one reply, the one the Approve card belongs to. */
function chat() {
  const conv = store.conversations.create({ assistantId: 'lumen', workspace, messages: [
    { id: store.id(), role: 'user', content: 'Update the design', createdAt: Date.now() },
    { id: store.id(), role: 'assistant', content: 'Here is a draft.', tools: [], files: [], approvals: [], createdAt: Date.now() },
  ] });
  process.env.LUMEN_CONVERSATION_ID = conv.id;
  process.env.LUMEN_DATA = store.DATA;
  return conv;
}
/** Runs the tool, then puts the pending id on the chat's reply as runTurn does. */
async function stageVia(conv, args) {
  const out = await propose.run(args);
  const text = typeof out === 'string' ? out : JSON.stringify(out);
  const id = pendingChangeSet(text);
  assert.ok(id, `no pending id in ${text}`);
  const c = store.conversations.get(conv.id);
  c.messages[1].approvals.push(id);
  store.conversations.save(c);
  return id;
}
const listing = (dir) => fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', userName: 'Dana Lee' });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('stagesAndDescribes', () => {
  const conv = chat();
  const p = fileProposals.stage(conv.id, { file: 'Design.md', workspace, heading: 'FD-1 Pay', before: '## FD-1 Pay\n\nOld text.', after: '## FD-1 Pay\n\nNew text.', reason: 'BR-1 changed', links: ['FD-1→BR-1'] });
  assert.match(p.id, /^lf-[0-9a-f-]{36}$/);
  assert.equal(p.status, 'pending');
  assert.equal(p.kind, 'section');
  assert.equal(p.beforeHash, fileProposals.sectionHash('## FD-1 Pay\n\nOld text.'));
  assert.ok(fs.existsSync(path.join(store.DATA, 'file-pending', conv.id, `${p.id}.json`)));
  const d = fileProposals.describe(fileProposals.load(conv.id, p.id));
  assert.equal(d.source, 'lumen');
  assert.equal(d.rows[0].target, 'Design.md › FD-1 Pay');
  assert.equal(d.rows[0].field, 'Section');
  assert.ok(d.diff.lines.some((l) => l.t === '+' && l.s === 'New text.'));
  assert.ok(d.diff.lines.some((l) => l.t === '-' && l.s === 'Old text.'));
  assert.ok(d.rows.some((r) => r.after === 'Design (updated).md'), 'the card says where the update is saved');
  assert.ok(d.rows.some((r) => /FD-1 refers to BR-1/.test(r.after)), 'the card says which links Apply marks as checked');
  assert.equal(fileProposals.list(conv.id).length, 1);
  assert.equal(fileProposals.isProposalId(p.id), true);
  assert.equal(fileProposals.isProposalId('lp-1'), false);
});

test('pendingIdRecognised', () => {
  const id = 'lf-0b9c8f7e-1234-4abc-8def-0123456789ab';
  assert.equal(pendingChangeSet(`{"pending": "${id}"}`), id);
  assert.equal(pendingChangeSet('{"pending": "lp-0b9c8f7e-1234-4abc-8def-0123456789ab"}'), 'lp-0b9c8f7e-1234-4abc-8def-0123456789ab');
  assert.equal(proposalTool('office', 'propose_section_update'), true);
  assert.equal(proposalTool('office', 'read_document'), false);
  assert.equal(officeLabel('propose_section_update', { path: 'Docs/Design.md', heading: 'FD-1 Pay' }).label, 'Drafting an update to Design.md › FD-1 Pay');
});

test('appliesToUpdatedCopy', async () => {
  const dir = folder('apply');
  await build.refresh(workspace);
  assert.ok(changes.loadChecks(workspace)['FD-1→BR-1'], 'the map links FD-1 to BR-1');
  const conv = chat();
  const id = await stageVia(conv, { path: 'apply/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'BR-1 now says $12.', links: ['FD-1→BR-1'] });
  assert.ok(!fs.existsSync(path.join(dir, 'Design (updated).md')), 'nothing is written before Apply');

  const r = await decideFileProposal(conv.id, id, 'apply');
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'applied');
  assert.equal(fs.readFileSync(path.join(dir, 'Design.md'), 'utf8'), DESIGN, 'the original is untouched');
  const updated = fs.readFileSync(path.join(dir, 'Design (updated).md'), 'utf8');
  assert.equal(updated, DESIGN.replace('The payment screen charges the fee from BR-1.', 'The payment screen charges the $12 fee from BR-1.'), 'only that section changed, line endings kept');

  const check = changes.loadChecks(workspace)['FD-1→BR-1'];
  assert.equal(check.how, 'applied');
  assert.equal(check.by, 'Dana Lee');

  // The reply's record of file changes has the new copy, so "See changes" and Undo work.
  const c = store.conversations.get(conv.id), msg = c.messages[1];
  const file = path.join(dir, 'Design (updated).md');
  assert.ok(msg.files.includes(file));
  assert.ok(msg.changes.created.includes(file));
  const manifest = JSON.parse(fs.readFileSync(path.join(workspace, '.lumen', 'snapshots', msg.id, '.manifest.lumen.json'), 'utf8'));
  assert.ok(manifest.files.some((e) => e.path === file && e.existed === false && e.after?.hash));
  assert.ok((c.adoNotes || []).some((n) => n.id === id && /applied/.test(n.text)), 'the AI is told on the next turn');

  assert.equal((await decideFileProposal(conv.id, id, 'apply')).code, 409, 'a proposal is applied once');
  const undone = await replyChanges.undo(workspace, msg, [workspace]);
  assert.deepEqual(undone.done, [file], 'Undo removes the copy the Apply created');
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readFileSync(path.join(dir, 'Design.md'), 'utf8'), DESIGN);
});

test('a second update to the same file is applied onto the (updated) copy', async () => {
  const dir = folder('again');
  const conv = chat();
  const first = await stageVia(conv, { path: 'again/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'BR-1 changed' });
  const second = await stageVia(conv, { path: 'again/Design.md', heading: 'FD-2 Receipt', text: '## FD-2 Receipt\n\nA receipt is emailed and shown on screen.', reason: 'BR-1 changed' });
  assert.equal((await decideFileProposal(conv.id, first, 'apply')).code, 200);
  assert.equal((await decideFileProposal(conv.id, second, 'apply')).code, 200);
  const updated = fs.readFileSync(path.join(dir, 'Design (updated).md'), 'utf8');
  assert.match(updated, /charges the \$12 fee/, 'the first update is kept');
  assert.match(updated, /emailed and shown on screen/);
  assert.equal(fs.readFileSync(path.join(dir, 'Design.md'), 'utf8'), DESIGN);
  // Both Applies belong to the same reply, which created the copy (the first write of a reply decides).
  const msg = store.conversations.get(conv.id).messages[1];
  assert.deepEqual(msg.changes.created, [path.join(dir, 'Design (updated).md')]);
  assert.deepEqual(msg.changes.changed, []);
});

test('refusesWhenSectionMoved', async () => {
  const dir = folder('moved');
  const conv = chat();
  const id = await stageVia(conv, { path: 'moved/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'BR-1 changed' });
  const edited = DESIGN.replace('charges the fee', 'charges the renewal fee');
  fs.writeFileSync(path.join(dir, 'Design.md'), edited);
  const r = await decideFileProposal(conv.id, id, 'apply');
  assert.equal(r.code, 409);
  assert.match(r.body.error, /changed after the draft/);
  assert.ok(!fs.existsSync(path.join(dir, 'Design (updated).md')), 'nothing is written');
  assert.equal(fs.readFileSync(path.join(dir, 'Design.md'), 'utf8'), edited);
  assert.equal(fileProposals.load(conv.id, id).status, 'pending');
});

test('refusesDuplicateHeading', async () => {
  folder('dup', '# Design\n\n## FD-1 Pay\n\nOne.\n\n## FD-1 Pay\n\nTwo.\n');
  chat();
  await assert.rejects(async () => propose.run({ path: 'dup/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'x' }),
    (e) => e.friendly && /"FD-1 Pay"/.test(e.message) && /2 times/.test(e.message));
  await assert.rejects(async () => propose.run({ path: 'dup/Requirements.md', heading: 'Nope', text: 'x', reason: 'x' }),
    (e) => e.friendly && /no heading "Nope"/.test(e.message));
  fs.writeFileSync(path.join(workspace, 'dup', 'Plan.csv'), 'a,b\n');
  await assert.rejects(async () => propose.run({ path: 'dup/Plan.csv', heading: 'a', text: 'x', reason: 'x' }),
    (e) => e.friendly && /Markdown or text/.test(e.message));
  await assert.rejects(async () => propose.run({ path: path.join(temp, 'outside.md'), heading: 'a', text: 'x', reason: 'x' }),
    (e) => e.friendly && /outside/.test(e.message));
});

test('refusedInScheduledRuns', () => {
  const list = (env) => {
    const input = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`;
    const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'office-mcp.js')], { input, encoding: 'utf8', env: { ...process.env, OFFICE_MCP_ROOT: workspace, ...env } });
    return JSON.parse(out.stdout.trim().split('\n')[0]).result.tools.map((t) => t.name);
  };
  assert.ok(list({ FILE_NO_PROPOSALS: '0' }).includes('propose_section_update'));
  assert.ok(!list({ FILE_NO_PROPOSALS: '1' }).includes('propose_section_update'));

  const skill = [{ id: 't', server: 'office', readTools: ['read_document'], writeTools: ['propose_section_update'] }];
  const ctx = { dataDir: store.DATA, conversationId: 'c1' };
  const live = skills.toolConfig(skill, 'edit', workspace, ctx);
  assert.equal(live.servers.office.env.FILE_NO_PROPOSALS, '0');
  assert.equal(live.servers.office.env.LUMEN_DATA, store.DATA);
  assert.equal(live.servers.office.env.LUMEN_CONVERSATION_ID, 'c1');
  assert.ok(live.allow.some((a) => a.tool === 'propose_section_update'));
  const scheduled = skills.toolConfig(skill, 'edit', workspace, { ...ctx, scheduled: true });
  assert.equal(scheduled.servers.office.env.FILE_NO_PROPOSALS, '1');
  assert.ok(!scheduled.allow.some((a) => a.tool === 'propose_section_update'));
});

test('rejectWritesNothing', async () => {
  const dir = folder('reject');
  const conv = chat();
  const id = await stageVia(conv, { path: 'reject/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'BR-1 changed' });
  const before = listing(dir);
  const r = await decideFileProposal(conv.id, id, 'reject');
  assert.equal(r.code, 200);
  assert.equal(r.body.status, 'rejected');
  assert.deepEqual(listing(dir), before);
  assert.equal(fileProposals.load(conv.id, id).status, 'rejected');
  assert.ok((store.conversations.get(conv.id).adoNotes || []).some((n) => n.id === id && /rejected/.test(n.text)));
});

test('the chat approvals routes list and decide file proposals', async () => {
  const dir = folder('routes');
  const conv = chat();
  const id = await stageVia(conv, { path: 'routes/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'BR-1 changed' });
  const req = async (url, method = 'GET', body) => {
    const res = await fetch(base + url, { method, headers: { Connection: 'close', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: JSON.parse(await res.text()) };
  };
  const cards = (await req(`/api/chat/${conv.id}/approvals`)).data;
  assert.ok(cards.some((c) => c.id === id && c.source === 'lumen' && c.rows[0].target === 'routes/Design.md › FD-1 Pay'));
  assert.equal((await req(`/api/chat/${conv.id}/approvals/${id}`)).data.id, id);
  assert.deepEqual((await req(`/api/chat/${conv.id}/approvals/apply-all`, 'POST', { ids: [id] })).data, [], 'Apply all skips it');
  const applied = await req(`/api/chat/${conv.id}/approvals/${id}`, 'POST');
  assert.equal(applied.status, 200);
  assert.equal(applied.data.status, 'applied');
  assert.ok(fs.existsSync(path.join(dir, 'Design (updated).md')));

  const other = await stageVia(conv, { path: 'routes/Design.md', heading: 'FD-2 Receipt', text: '## FD-2 Receipt\n\nNo receipt.', reason: 'x' });
  const rejected = await req(`/api/chat/${conv.id}/approvals/${other}`, 'DELETE');
  assert.equal(rejected.data.status, 'rejected');

  assert.equal((await req(`/api/conversations/${conv.id}`, 'DELETE')).status, 200);
  assert.ok(!fs.existsSync(path.join(store.DATA, 'file-pending', conv.id)), 'deleting the chat removes its proposals');
});

// ---- Final review fixes (plan 29) ----
const mapStore = require('../tools/program-map/store');
const SPACED_REQS = '# Requirements\n\n## BR-71 Fees\n\nThe renewal fee is $12.\n';

test('a link from a document whose path has a space is recorded as checked on Apply', async () => {
  const dir = path.join(workspace, 'spaces');
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Requirements.md'), SPACED_REQS);
  fs.writeFileSync(path.join(dir, 'notes', 'Start here.md'), '# Start here\n\n## Overview\n\nRead BR-71 first.\n');
  await build.refresh(workspace);
  fs.writeFileSync(path.join(dir, 'Requirements.md'), SPACED_REQS.replace('$12', '$15'));
  await build.refresh(workspace);
  const key = 'DOC:spaces/notes/Start here.md→BR-71';
  const stale = () => changes.staleLinks(mapStore.load(workspace), changes.loadChecks(workspace)).map((l) => `${l.from}→${l.to}`);
  assert.ok(stale().includes(key), `out of date before: ${stale().join(', ')}`);
  const conv = chat();
  const id = await stageVia(conv, { path: 'spaces/notes/Start here.md', heading: 'Overview', text: '## Overview\n\nRead BR-71 first: the fee is $15.', reason: 'BR-71 changed', links: [key] });
  assert.deepEqual(fileProposals.load(conv.id, id).links, [key], 'the link is kept on the draft');
  assert.equal((await decideFileProposal(conv.id, id, 'apply')).code, 200);
  assert.equal(changes.loadChecks(workspace)[key].how, 'applied');
  assert.ok(!stale().includes(key), 'Apply cleared the alert');
});

test('Apply marks as checked only the links written in the edited file', async () => {
  const dir = path.join(workspace, 'only-mine');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Requirements.md'), '# Requirements\n\n## BR-81 Fees\n\nThe renewal fee is $12.\n');
  fs.writeFileSync(path.join(dir, 'Design.md'), '# Design\n\n## FD-81 Pay\n\nCharges the fee from BR-81.\n');
  fs.writeFileSync(path.join(dir, 'Stories.md'), '# Stories\n\n## US-81 Pay online\n\nBuilt from BR-81.\n');
  await build.refresh(workspace);
  const conv = chat();
  const id = await stageVia(conv, { path: 'only-mine/Design.md', heading: 'FD-81 Pay', text: '## FD-81 Pay\n\nCharges the $12 fee from BR-81.', reason: 'x', links: ['FD-81→BR-81', 'US-81→BR-81'] });
  assert.equal((await decideFileProposal(conv.id, id, 'apply')).code, 200);
  const checks = changes.loadChecks(workspace);
  assert.equal(checks['FD-81→BR-81'].how, 'applied');
  assert.equal(checks['US-81→BR-81'].how, 'baseline', 'a link written in another file is not marked by this Apply');
});

test('headings inside a fenced code block are not sections', async () => {
  const raw = '# Guide\n\n## Setup\n\n```bash\n# install deps\nnpm ci\n```\n\n~~~\n## not a heading\n~~~\n\nDone.\n\n## Use\n\nRun it.\n';
  const s = fileProposals.findSection(raw, 'Setup');
  assert.ok(!s.missing && !s.duplicate, JSON.stringify(s));
  assert.match(s.text, /# install deps/);
  assert.match(s.text, /Done\.$/, 'the section runs to the next real heading');
  assert.deepEqual(fileProposals.findSection(raw, 'install deps').missing, ['Guide', 'Setup', 'Use']);
  // Through Apply: the "(updated)" copy keeps the code block and the next section.
  const dir = path.join(workspace, 'fenced');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Guide.md'), raw);
  const conv = chat();
  const id = await stageVia(conv, { path: 'fenced/Guide.md', heading: 'Setup', text: '## Setup\n\n```bash\n# install deps\nnpm ci\n```\n\nDone, then sign in.', reason: 'x' });
  assert.equal((await decideFileProposal(conv.id, id, 'apply')).code, 200);
  assert.equal(fs.readFileSync(path.join(dir, 'Guide (updated).md'), 'utf8'), raw.replace('~~~\n## not a heading\n~~~\n\nDone.', 'Done, then sign in.'));
});

test('two Applies at once on one reply keep both notes and the true original', async () => {
  const dir = folder('parallel');
  const conv = chat();
  const first = await stageVia(conv, { path: 'parallel/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'x' });
  const second = await stageVia(conv, { path: 'parallel/Design.md', heading: 'FD-2 Receipt', text: '## FD-2 Receipt\n\nA receipt is emailed and shown on screen.', reason: 'x' });
  const [a, b] = await Promise.all([decideFileProposal(conv.id, first, 'apply'), decideFileProposal(conv.id, second, 'apply')]);
  assert.equal(a.code, 200, JSON.stringify(a.body));
  assert.equal(b.code, 200, JSON.stringify(b.body));
  const copy = path.join(dir, 'Design (updated).md');
  const updated = fs.readFileSync(copy, 'utf8');
  assert.match(updated, /charges the \$12 fee/);
  assert.match(updated, /emailed and shown on screen/);
  const c = store.conversations.get(conv.id), msg = c.messages[1];
  assert.deepEqual((c.adoNotes || []).map((n) => n.id).sort(), [first, second].sort(), 'both notes are kept');
  assert.deepEqual(msg.changes.created, [copy]);
  assert.deepEqual(msg.changes.changed, []);
  const manifest = JSON.parse(fs.readFileSync(path.join(workspace, '.lumen', 'snapshots', msg.id, '.manifest.lumen.json'), 'utf8'));
  const entries = manifest.files.filter((e) => e.path === copy);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].existed, false, 'the copy did not exist before this reply');
  assert.equal(entries[0].before, null);
});

test('Apply waits until the reply that drafted it has finished', async () => {
  folder('live');
  const conv = chat();
  const id = await stageVia(conv, { path: 'live/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'x' });
  const { running } = require('../lib/server/chat');
  running.set(conv.id, { abort() {} });
  try {
    const r = await decideFileProposal(conv.id, id, 'apply');
    assert.equal(r.code, 409);
    assert.equal(r.body.error, 'Wait for the reply to finish, then click Apply.');
    assert.equal(fileProposals.load(conv.id, id).status, 'pending');
  } finally { running.delete(conv.id); }
  assert.equal((await decideFileProposal(conv.id, id, 'apply')).code, 200);
});

test('an expired draft says so', async () => {
  folder('expired');
  const conv = chat();
  const id = await stageVia(conv, { path: 'expired/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'x' });
  const p = fileProposals.load(conv.id, id);
  p.expiresAt = Date.now() - 1;
  fileProposals.save(p);
  const r = await decideFileProposal(conv.id, id, 'apply');
  assert.equal(r.code, 409);
  assert.equal(r.body.error, 'This draft has expired.');
});

test('updatedName keeps the name of an "(updated)" or "(updated) (n)" copy', () => {
  assert.equal(fileProposals.updatedName(path.join('d', 'X.md')), path.join('d', 'X (updated).md'));
  assert.equal(fileProposals.updatedName(path.join('d', 'X (updated).md')), path.join('d', 'X (updated).md'));
  assert.equal(fileProposals.updatedName(path.join('d', 'X (Updated) (2).md')), path.join('d', 'X (Updated) (2).md'));
});

test('targets uses the newest copy, as the program map does', () => {
  const dir = path.join(temp, 'copies');
  fs.mkdirSync(dir, { recursive: true });
  const [x, u, u2] = ['X.md', 'X (updated).md', 'X (updated) (2).md'].map((n) => path.join(dir, n));
  for (const f of [x, u, u2]) fs.writeFileSync(f, '# X\n');
  const at = (f, s) => fs.utimesSync(f, s, s);
  at(x, 1000); at(u, 2000); at(u2, 3000);
  assert.deepEqual(fileProposals.targets(x), { base: u2, target: u2 }, 'the newest copy, kept under its own name');
  assert.deepEqual(fileProposals.targets(u), { base: u2, target: u2 });
  at(x, 4000);
  assert.deepEqual(fileProposals.targets(u2), { base: x, target: u }, 'the original edited since: read it, write the "(updated)" copy');
  at(x, 3000); at(u, 3000); at(u2, 3000);
  assert.deepEqual(fileProposals.targets(x), { base: u2, target: u2 }, 'a tie goes to the later copy');
  assert.deepEqual(fileProposals.targets(x, { usable: (f) => f !== u2 }), { base: u, target: u }, 'a copy the chat cannot use is passed over');
  fs.rmSync(u2); fs.rmSync(u);
  assert.deepEqual(fileProposals.targets(x), { base: x, target: u });
});

test('propose_section_update does not read an "(updated)" copy that is a link leading out of the folder', async (t) => {
  const dir = folder('linked');
  const outsideFile = path.join(temp, 'outside-design.md');
  fs.writeFileSync(outsideFile, '# Design\n\n## FD-1 Pay\n\nSecret text from elsewhere.\n');
  try { fs.symlinkSync(outsideFile, path.join(dir, 'Design (updated).md'), 'file'); }
  catch (e) { t.skip(`file links can't be made here (${e.code})`); return; }
  chat();
  const out = await propose.run({ path: 'linked/Design.md', heading: 'FD-1 Pay', text: NEW_SECTION, reason: 'x' });
  const p = fileProposals.load(process.env.LUMEN_CONVERSATION_ID, pendingChangeSet(out));
  assert.doesNotMatch(p.before, /Secret text/);
});
