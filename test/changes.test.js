// Undo a reply's file changes (intent 85): the record each reply keeps of the files it changed or created, Undo, Redo,
// a file changed since the reply, a file the reply created, refused paths, and the clean-up of old copies. Also the
// line and paragraph comparisons behind "See changes". Uses a scripted stand-in engine and temporary folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-changes-'));
const workspace = path.join(temp, 'project');
const outside = path.join(temp, 'outside');
fs.mkdirSync(workspace); fs.mkdirSync(outside);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
delete process.env.LUMEN_SNAPSHOT_DIR;
const registry = require('../providers');
const originalGet = registry.get;
let script = async (opts, emit) => emit({ type: 'text', text: 'Hello' });
const fakeEngine = { id: 'fake', models: [], supportsResume: false, run: (opts, emit) => script(opts, emit), complete: async () => 'Test chat' };
registry.get = (id) => (id === 'fake' ? fakeEngine : originalGet(id));
const server = require('../server');
const store = require('../lib/store');
const changes = require('../lib/server/changes');
const { MANIFEST_NAME } = require('../tools/snapshot');
const { diffFiles, sequenceDiff } = require('../lib/server/lifecycle');
let base;

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace, providerId: 'fake', access: 'edit' });
});
test.after(() => { registry.get = originalGet; server.close(); fs.rmSync(temp, { recursive: true, force: true }); });

async function request(url, method = 'GET', body) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const events = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return { status: res.status, events, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
// The engine's own file tool: a "writes" step, the write, then the file event (as Claude's Write/Edit tools report).
const engineWrites = (files) => async (opts, emit) => {
  for (const [i, [f, text]] of Object.entries(files).entries()) {
    const target = path.resolve(opts.cwd, f);
    emit({ type: 'tool', id: `w${i}`, icon: 'pen', label: `Updating ${f}`, file: target, writes: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    emit({ type: 'tool_done', id: `w${i}`, ok: true });
    emit({ type: 'file', path: target });
  }
  emit({ type: 'text', text: 'Done.' });
};
// One turn; returns the chat and its reply as saved.
async function turn(message, { conversationId, attachments, access = 'edit' } = {}) {
  const r = await request('/api/chat', 'POST', { message, conversationId, assistantId: 'lumen', workspace, access, attachments });
  const id = r.events.find((e) => e.type === 'conversation').conversation.id;
  const conv = store.conversations.get(id);
  return { id, conv, reply: conv.messages[conv.messages.length - 1], done: r.events.find((e) => e.type === 'done') };
}
const undo = (body) => request('/api/changes/undo', 'POST', body);
const redo = (body) => request('/api/changes/redo', 'POST', body);
const undoneIn = (mid, ...rel) => path.join(workspace, '.lumen', 'undone', mid, ...rel);

test('a Markdown file the engine rewrites is recorded, undone to the same bytes, and redone', async () => {
  const notes = path.join(workspace, 'notes.md');
  fs.writeFileSync(notes, '# Notes\n\nFirst line\nSecond line\n');
  const original = hash(notes);
  script = engineWrites({ 'notes.md': '# Notes\n\nFirst line\nSecond line, changed\nThird line\n' });
  const { id, reply, done } = await turn('Tidy the notes', { attachments: [notes] });
  const changed = hash(notes);
  assert.deepEqual(reply.changes, { changed: [notes], created: [], noCopy: [] });
  assert.deepEqual(done.message.changes, reply.changes, 'the finished reply tells the page what changed');
  const manifest = JSON.parse(fs.readFileSync(path.join(workspace, '.lumen', 'snapshots', reply.id, MANIFEST_NAME), 'utf8'));
  assert.equal(manifest.files.length, 1);
  assert.equal(manifest.files[0].existed, true);
  assert.equal(manifest.files[0].after.hash, changed);
  assert.equal(hash(manifest.files[0].before), original, 'the start-of-turn copy is the file as it was');

  const status = await request(`/api/changes?conversation=${id}&message=${reply.id}`);
  assert.deepEqual(status.data.files.map((f) => [f.name, f.kind, f.canUndo, f.changedSince]), [['notes.md', 'changed', true, false]]);

  const u = await undo({ conversation: id, message: reply.id });
  assert.equal(u.status, 200);
  assert.deepEqual(u.data.done, [notes]);
  assert.equal(u.data.undone, true);
  assert.equal(hash(notes), original, 'the original bytes are back');
  assert.equal(hash(undoneIn(reply.id, 'notes.md')), changed, 'the reply\'s version is kept under .lumen/undone');
  let saved = store.conversations.get(id);
  assert.equal(saved.messages.at(-1).undone, true);
  assert.match(saved.adoNotes.find((n) => n.id === `files-${reply.id}`).text, /The user undid the file changes from an earlier reply: "notes\.md"/);
  assert.equal(saved.messages.at(-1).content, 'Done.', 'the reply itself stays');

  const r = await redo({ conversation: id, message: reply.id });
  assert.deepEqual(r.data.done, [notes]);
  assert.equal(r.data.undone, false);
  assert.equal(hash(notes), changed, 'the reply\'s version is back');
  assert.equal(fs.existsSync(undoneIn(reply.id, 'notes.md')), false);
  saved = store.conversations.get(id);
  assert.equal(saved.messages.at(-1).undone, undefined);
  assert.match(saved.adoNotes.find((n) => n.id === `files-${reply.id}`).text, /put back the file changes/);

  // The next turn tells the AI, then forgets the note.
  let prompt = '';
  script = async (opts, emit) => { prompt = opts.prompt; emit({ type: 'text', text: 'OK' }); };
  await turn('Carry on', { conversationId: id });
  assert.match(prompt, /put back the file changes from an earlier reply: "notes\.md"/);
  assert.equal((store.conversations.get(id).adoNotes || []).length, 0);
});

test('a file the reply created is moved to .lumen/undone by Undo, and back by Redo', async () => {
  script = engineWrites({ 'Drafts/new plan.md': '# New plan\n' });
  const { id, reply } = await turn('Write a new plan');
  const file = path.join(workspace, 'Drafts', 'new plan.md');
  assert.deepEqual(reply.changes, { changed: [], created: [file], noCopy: [] });
  const u = await undo({ conversation: id, message: reply.id, files: [file] });
  assert.deepEqual(u.data.done, [file]);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(undoneIn(reply.id, 'Drafts', 'new plan.md'), 'utf8'), '# New plan\n');
  await redo({ conversation: id, message: reply.id });
  assert.equal(fs.readFileSync(file, 'utf8'), '# New plan\n');
});

test('a file changed by hand after the reply is only undone when asked again, and the hand-made version is kept', async () => {
  const f = path.join(workspace, 'budget.csv');
  fs.writeFileSync(f, 'Item,Cost\nA,1\n');
  script = engineWrites({ 'budget.csv': 'Item,Cost\nA,2\n' });
  const { id, reply } = await turn('Change the cost', { attachments: [f] });
  fs.writeFileSync(f, 'Item,Cost\nA,3\n'); // changed by hand
  const status = await request(`/api/changes?conversation=${id}&message=${reply.id}`);
  assert.equal(status.data.files[0].changedSince, true);
  const ask = await undo({ conversation: id, message: reply.id });
  assert.deepEqual(ask.data.conflicts.map((c) => c.name), ['budget.csv']);
  assert.deepEqual(ask.data.done, []);
  assert.equal(fs.readFileSync(f, 'utf8'), 'Item,Cost\nA,3\n', 'nothing is touched before the person says so');
  const forced = await undo({ conversation: id, message: reply.id, force: true });
  assert.deepEqual(forced.data.done, [f]);
  assert.equal(fs.readFileSync(f, 'utf8'), 'Item,Cost\nA,1\n');
  assert.equal(fs.readFileSync(undoneIn(reply.id, 'budget.csv'), 'utf8'), 'Item,Cost\nA,3\n', 'the hand-changed version is kept');
});

test('a write by a Lumen tool is recorded through its own copy, and Undo restores the original bytes', async () => {
  const f = path.join(workspace, 'tracker.csv');
  const excel = require('../tools/excel');
  await excel.write(f, [{ name: 'S', columns: ['Task', 'Status'], rows: [['Design', 'Open']] }]);
  const original = hash(f);
  script = async (opts, emit) => {
    // What the office tool server does in its own process, with the environment Lumen gives it.
    const env = opts.tools.servers.office.env;
    Object.assign(process.env, { OFFICE_MCP_ROOT: env.OFFICE_MCP_ROOT, OFFICE_MCP_FOLDERS: env.OFFICE_MCP_FOLDERS, LUMEN_SNAPSHOT_DIR: env.LUMEN_SNAPSHOT_DIR });
    try {
      await excel.update(f, { updates: [{ cell: 'B2', value: 'Done' }] });
      await excel.write(path.join(workspace, 'summary.csv'), [{ name: 'S', columns: ['Done'], rows: [[1]] }]);
    } finally { delete process.env.OFFICE_MCP_ROOT; delete process.env.OFFICE_MCP_FOLDERS; delete process.env.LUMEN_SNAPSHOT_DIR; }
    emit({ type: 'file', path: f });
    emit({ type: 'text', text: 'Updated.' });
  };
  const { id, reply } = await turn('Mark design done', { attachments: [f] });
  assert.deepEqual(reply.changes.changed, [f]);
  assert.deepEqual(reply.changes.created, [path.join(workspace, 'summary.csv')], 'files a tool wrote without a file card are recorded too');
  await undo({ conversation: id, message: reply.id });
  assert.equal(hash(f), original);
  assert.equal(fs.existsSync(path.join(workspace, 'summary.csv')), false);
});

test('a file the engine changed that the chat did not point at has no earlier version, and no Undo', async () => {
  const f = path.join(workspace, 'loose.md');
  fs.writeFileSync(f, 'before\n');
  script = engineWrites({ 'loose.md': 'after\n' });
  const { id, reply } = await turn('Change loose.md');
  assert.deepEqual(reply.changes, { changed: [], created: [], noCopy: [f] });
  const status = await request(`/api/changes?conversation=${id}&message=${reply.id}`);
  assert.deepEqual(status.data.files.map((x) => [x.kind, x.canUndo]), [['no-copy', false]]);
  const u = await undo({ conversation: id, message: reply.id });
  assert.deepEqual(u.data.done, []);
  assert.equal(fs.readFileSync(f, 'utf8'), 'after\n');
});

test('a reply that changed nothing, and a reply from before this change, have no record and no Undo', async () => {
  script = async (opts, emit) => emit({ type: 'text', text: 'Just words.' });
  const { id, reply } = await turn('Say hello');
  assert.equal(reply.changes, undefined);
  assert.equal(fs.existsSync(path.join(workspace, '.lumen', 'snapshots', reply.id)), false, 'no copies are left behind');
  const status = await request(`/api/changes?conversation=${id}&message=${reply.id}`);
  assert.deepEqual(status.data, { files: [], none: true });
  const u = await undo({ conversation: id, message: reply.id });
  assert.equal(u.status, 404);
  // A file the reply only names (a file card) without writing it is not a change.
  const named = path.join(workspace, 'named.md');
  fs.writeFileSync(named, 'as it was\n');
  fs.utimesSync(named, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  script = async (opts, emit) => { emit({ type: 'file', path: named }); emit({ type: 'text', text: 'Here it is.' }); };
  const second = await turn('Show me named.md', { conversationId: id });
  assert.deepEqual(second.reply.files, [named]);
  assert.equal(second.reply.changes, undefined);
});

test('a chat that cannot edit keeps no copies', async () => {
  const f = path.join(workspace, 'read-only.md');
  fs.writeFileSync(f, 'x\n');
  script = async (opts, emit) => emit({ type: 'text', text: 'Read it.' });
  const { reply } = await turn('Read this', { attachments: [f], access: 'read' });
  assert.equal(reply.changes, undefined);
  assert.equal(fs.existsSync(path.join(workspace, '.lumen', 'snapshots', reply.id)), false);
});

test('paths outside the chat\'s folders are refused, in a request and in a crafted record', async () => {
  const f = path.join(workspace, 'safe.md');
  fs.writeFileSync(f, 'one\n');
  script = engineWrites({ 'safe.md': 'two\n' });
  const { id, reply } = await turn('Edit safe.md', { attachments: [f] });
  const victim = path.join(outside, 'victim.md');
  fs.writeFileSync(victim, 'keep me\n');
  const asked = await undo({ conversation: id, message: reply.id, files: [victim] });
  assert.equal(asked.status, 400);
  assert.match(asked.data.error, /isn't a file this reply changed/);
  // A record edited to point outside: the file entry is left out, and a "before" copy elsewhere is never used.
  const manifestFile = path.join(workspace, '.lumen', 'snapshots', reply.id, MANIFEST_NAME);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const evil = path.join(outside, 'evil.md'); fs.writeFileSync(evil, 'evil\n');
  manifest.files.push({ path: victim, existed: true, before: evil, after: null });
  manifest.files[0].before = evil;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const status = await request(`/api/changes?conversation=${id}&message=${reply.id}`);
  assert.deepEqual(status.data.files.map((x) => [x.name, x.kind]), [['safe.md', 'no-copy']]);
  const u = await undo({ conversation: id, message: reply.id, force: true });
  assert.deepEqual(u.data.done, []);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep me\n');
  assert.equal(fs.readFileSync(f, 'utf8'), 'two\n');
  assert.equal(fs.readFileSync(evil, 'utf8'), 'evil\n');
  // An unknown reply or a crafted reply id.
  assert.equal((await undo({ conversation: id, message: '../../x' })).status, 404);
});

test('Undo waits while a reply is running in the chat', async () => {
  const f = path.join(workspace, 'busy.md');
  fs.writeFileSync(f, 'a\n');
  script = engineWrites({ 'busy.md': 'b\n' });
  const first = await turn('Edit busy.md', { attachments: [f] });
  let release; const held = new Promise((r) => { release = r; });
  let started; const running = new Promise((r) => { started = r; });
  script = async (opts, emit) => { started(); await held; emit({ type: 'text', text: 'later' }); };
  const pending = request('/api/chat', 'POST', { message: 'Wait', conversationId: first.id, workspace, access: 'edit' });
  await running;
  const u = await undo({ conversation: first.id, message: first.reply.id });
  assert.equal(u.status, 409);
  release(); await pending;
  assert.equal(fs.readFileSync(f, 'utf8'), 'b\n');
});

test('a file in use that cannot be replaced is reported by name; the others are still undone', { skip: process.platform !== 'win32' }, async () => {
  const a = path.join(workspace, 'locked.md'), b = path.join(workspace, 'free.md');
  fs.writeFileSync(a, 'a1\n'); fs.writeFileSync(b, 'b1\n');
  script = engineWrites({ 'locked.md': 'a2\n', 'free.md': 'b2\n' });
  const { id, reply } = await turn('Edit both', { attachments: [a, b] });
  // Windows refuses to move a file another program has open without sharing delete (as Excel and Word keep it).
  const { execFile } = require('node:child_process');
  const holder = execFile('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${a.replace(/'/g, "''")}','Open','ReadWrite','Read'); Start-Sleep 20; $f.Close()`], { env: require('../lib/windows-powershell').windowsPowerShellEnv() });
  try {
    let locked = false;
    for (let i = 0; i < 100 && !locked; i++) { try { fs.renameSync(a, `${a}.probe`); fs.renameSync(`${a}.probe`, a); await new Promise((r) => setTimeout(r, 100)); } catch { locked = true; } }
    if (!locked) return; // the lock could not be taken here
    const u = await undo({ conversation: id, message: reply.id });
    assert.deepEqual(u.data.done, [b]);
    assert.deepEqual(u.data.failed.map((x) => x.name), ['locked.md']);
    assert.equal(fs.readFileSync(b, 'utf8'), 'b1\n');
    assert.equal(u.data.undone, false);
  } finally { holder.kill(); }
});

test('snapshots and undone files older than 30 days are removed at start; newer ones are kept', () => {
  const root = path.join(temp, 'cleanup');
  const old = path.join(root, '.lumen', 'snapshots', 'old'), recent = path.join(root, '.lumen', 'snapshots', 'recent');
  const oldUndone = path.join(root, '.lumen', 'undone', 'old'), legacy = path.join(root, '.lumen', 'snapshots', 'legacy');
  for (const d of [old, recent, oldUndone, legacy]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'x.md'), 'x'); }
  const day = 86400000, now = Date.now();
  fs.writeFileSync(path.join(old, MANIFEST_NAME), JSON.stringify({ createdAt: now - 31 * day, files: [] }));
  fs.writeFileSync(path.join(recent, MANIFEST_NAME), JSON.stringify({ createdAt: now - 29 * day, files: [] }));
  const past = new Date(now - 40 * day);
  fs.utimesSync(oldUndone, past, past); fs.utimesSync(legacy, past, past); // no manifest: the folder's own date
  // A link out of the folder is never followed.
  const elsewhere = path.join(temp, 'elsewhere-old'); fs.mkdirSync(elsewhere); fs.writeFileSync(path.join(elsewhere, 'keep.md'), 'keep');
  fs.symlinkSync(elsewhere, path.join(root, '.lumen', 'snapshots', 'link'), 'junction');
  assert.equal(changes.cleanUp([root], { now }), 3);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(oldUndone), false);
  assert.equal(fs.existsSync(legacy), false);
  assert.equal(fs.existsSync(recent), true);
  assert.equal(fs.readFileSync(path.join(elsewhere, 'keep.md'), 'utf8'), 'keep');
});

test('line comparison: added, removed and changed lines, with the common start and end set aside', () => {
  const rows = sequenceDiff(['a', 'b', 'c', 'd'], ['a', 'B', 'c', 'd', 'e']);
  assert.deepEqual(rows, [{ n: 2, change: 'changed', before: 'b', after: 'B' }, { n: 5, change: 'added', before: '', after: 'e' }]);
  assert.deepEqual(sequenceDiff(['x', 'y', 'z'], ['x', 'z']), [{ n: 2, change: 'removed', before: 'y', after: '' }]);
  assert.deepEqual(sequenceDiff(['same'], ['same']), []);
  assert.equal(sequenceDiff(Array.from({ length: 900 }, (_, i) => `a${i}`), Array.from({ length: 900 }, (_, i) => `b${i}`)).length, 500, 'capped');
});

test('See changes compares Markdown line by line and Word paragraph by paragraph', async () => {
  const a = path.join(workspace, 'diff-a.md'), b = path.join(workspace, 'diff-b.md');
  fs.writeFileSync(a, '# Title\n\nKeep\nOld line\n'); fs.writeFileSync(b, '# Title\n\nKeep\nNew line\nAdded line\n');
  const md = await request(`/api/diff?workspace=${encodeURIComponent(workspace)}&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
  assert.equal(md.data.kind, 'lines');
  assert.deepEqual(md.data.changes.map((c) => [c.cell, c.change, c.before, c.after]), [['Line 4', 'changed', 'Old line', 'New line'], ['Line 5', 'added', '', 'Added line']]);
  const { markdownToDocx } = require('../tools/md-export');
  const da = path.join(workspace, 'diff-a.docx'), db = path.join(workspace, 'diff-b.docx');
  fs.writeFileSync(da, await markdownToDocx('First paragraph.\n\nSecond paragraph.\n\nThird paragraph.'));
  fs.writeFileSync(db, await markdownToDocx('First paragraph.\n\nSecond paragraph, reworded.\n\nThird paragraph.'));
  const changesFound = await diffFiles(da, db);
  assert.ok(changesFound.some((c) => c.change === 'changed' && c.before === 'Second paragraph.' && c.after === 'Second paragraph, reworded.'), JSON.stringify(changesFound));
  assert.ok(changesFound.every((c) => /^Paragraph \d+$/.test(c.cell)));
});

test('See changes finds the reply\'s own "before" copy', async () => {
  const f = path.join(workspace, 'pair.md');
  fs.writeFileSync(f, 'v1\n');
  script = engineWrites({ 'pair.md': 'v2\n' });
  const { id, reply } = await turn('Edit pair.md', { attachments: [f] });
  const pair = await request(`/api/file-pair?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(f)}&message=${reply.id}&conversation=${id}`);
  assert.equal(fs.readFileSync(pair.data.pair, 'utf8'), 'v1\n');
});
