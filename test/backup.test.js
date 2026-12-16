// Back up and restore (intent 79): what a backup holds and leaves out, the round trip into an empty data folder, the
// name checks, the format check, the Add rules, the automatic backups, putting things back after a failed restore,
// and the routes (download, "wait" while a reply runs, Restore defaults saves a backup first).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const JSZip = require('jszip');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-backup-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
const store = require('../lib/store');
const backup = require('../lib/backup');
const { running } = require('../lib/server/chat');
const DATA = store.DATA;
let base;

test.before(async () => { if (!server.listening) await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });

// A schedule whose window is long over, so the scheduler never runs it during the tests.
const NEVER = { kind: 'interval', start: '2020-01-01T00:00', end: '2020-01-02T00:00', minutes: 60 };
const chat = (id, title, updatedAt = 1000) => ({ id, title, assistantId: 'lumen', messages: [{ id: `m-${id}`, role: 'user', content: title }], sessions: {}, createdAt: 1, updatedAt });
const write = (rel, text) => { const f = path.join(DATA, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
// Every file under `dir`, as relative paths with forward slashes.
function walk(dir, rel = '') {
  let out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out = out.concat(walk(dir, r)); else out.push(r);
  }
  return out;
}
async function zipOf(entries) {
  const zip = new JSZip();
  for (const [name, value] of Object.entries(entries)) zip.file(name, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer' });
}
const manifest = (format = 1) => ({ format, version: '1.0.0', createdAt: '2026-12-01T10:00:00.000Z', counts: {} });
async function refused(promise, re) { await assert.rejects(promise, (e) => { assert.match(e.message, re); assert.ok(e.httpStatus >= 400); return true; }); }

test('entryKind accepts the data folder\'s own names and refuses everything else', () => {
  for (const ok of ['lumen-backup.json', 'settings.json', 'builtins.json', 'recipes.json', 'schedules.json', 'assistants.removed.json', 'agents/lumen.json',
    'conversations/0b7e-11.json', 'trash/conversations/abc.json', 'runs/r1.json', 'runs/r1.audit.jsonl', 'ado-audit.jsonl', 'ado-audit (from backup 2026-12-01).jsonl', 'ado-audit (from backup 2026-12-01) 2.jsonl']) {
    assert.ok(backup.entryKind(ok).kind, ok);
  }
  for (const dir of ['agents/', 'conversations/', 'runs/', 'trash/', 'trash/conversations/']) assert.equal(backup.entryKind(dir, { dir: true }).kind, 'folder');
  for (const bad of ['../evil.json', 'agents/../../evil.json', '/etc/passwd', 'C:/Windows/evil.json', 'agents\\evil.json', 'agents//x.json', './settings.json', 'conversations/a\u0000.json', '', 'a'.repeat(301)]) {
    assert.throws(() => backup.entryKind(bad), /points outside Lumen's folder/, JSON.stringify(bad));
  }
  for (const bad of ['secrets/ado-pat.dpapi', 'ado-pending/c1/x.json', 'foundry-pending/c1/x.json', 'lumen-pending/c1/x.json', 'workiq-connection/a.txt', 'backups/before-reset-2026.zip',
    'agents/a.b.json', 'agents/sub/a.json', 'notes.txt', 'settings.json.bak', 'conversations/x.txt']) {
    assert.throws(() => backup.entryKind(bad), /doesn't expect/, bad);
  }
  assert.throws(() => backup.entryKind('secrets/', { dir: true }), /doesn't expect/);
});

test('a backup restored with Replace into an empty folder gives the same files, without secrets or waiting changes', async () => {
  store.assistants.upsert({ id: 'my-agent', name: 'Mine', instructions: 'Be brief' });
  store.recipes.upsert({ id: 'my-task', name: 'My task', template: 'Do {{x}}' });
  store.prompts.upsert({ id: 'my-prompt', title: 'Mine', text: 'Hello' });
  store.pipelines.upsert({ id: 'my-flow', name: 'My flow', stages: [] });
  store.schedules.upsert({ id: 'sched-1', recipeId: 'my-task', values: {}, workspace: temp, when: NEVER, enabled: true });
  store.assistants.remove('budget-controller'); // a deleted built-in
  store.settings.set({ userName: 'Pat', theme: 'dark' });
  store.builtins.set({ agents: { lumen: 'abcd' } });
  store.conversations.save(chat('chat-1', 'First'), { touch: false });
  store.conversations.save(chat('chat-2', 'Second'), { touch: false });
  store.conversations.save(chat('chat-gone', 'Deleted one'), { touch: false });
  store.conversations.trash('chat-gone');
  store.runs.put({ id: 'run-1', pipelineId: 'my-flow', stages: [{ id: 's1', status: 'approved' }], createdAt: 5, updatedAt: 6 });
  write('runs/run-1.audit.jsonl', '{"at":1,"event":"created"}\n{"at":2,"event":"started"}\n');
  write('ado-audit.jsonl', '{"time":"2026-11-01","op":"update"}\n');
  // What a backup must leave out.
  write('secrets/ado-pat.dpapi', 'SECRET');
  write('ado-pending/chat-1/cs1.json', '{}');
  write('foundry-pending/chat-1/x.json', '{}');
  write('lumen-pending/chat-1/x.json', '{}');
  write('workiq-connection/check.txt', 'x');

  const buffer = await backup.build();
  const names = Object.keys((await JSZip.loadAsync(buffer)).files);
  assert.ok(names.includes('lumen-backup.json'));
  for (const left of ['secrets/', 'ado-pending/', 'foundry-pending/', 'lumen-pending/', 'workiq-connection/', 'backups/']) assert.ok(!names.some((n) => n.startsWith(left)), left);
  for (const kept of ['agents/my-agent.json', 'recipes.json', 'prompts.json', 'pipelines.json', 'schedules.json', 'assistants.removed.json', 'conversations/chat-1.json',
    'trash/conversations/chat-gone.json', 'runs/run-1.json', 'runs/run-1.audit.jsonl', 'settings.json', 'builtins.json', 'ado-audit.jsonl']) assert.ok(names.includes(kept), kept);
  const info = JSON.parse(await (await JSZip.loadAsync(buffer)).file('lumen-backup.json').async('string'));
  assert.equal(info.format, 1); assert.ok(info.version); assert.ok(Date.parse(info.createdAt));
  assert.equal(info.counts.chats, 2); assert.equal(info.counts.deletedChats, 1); assert.equal(info.counts.runs, 1);

  // Restore into an empty data folder, in a separate Node process (the store is bound to one folder per process).
  const target = path.join(temp, 'empty');
  const zipFile = path.join(temp, 'round-trip.zip');
  fs.writeFileSync(zipFile, buffer);
  const script = "require('./lib/backup').apply(require('fs').readFileSync(process.argv[1]), 'replace').then((r) => console.log(JSON.stringify(r)), (e) => { console.error(e.message); process.exit(1); })";
  const out = execFileSync(process.execPath, ['-e', script, zipFile], { cwd: path.join(__dirname, '..'), env: { ...process.env, LUMEN_DATA: target }, encoding: 'utf8' });
  assert.equal(JSON.parse(out).mode, 'replace');

  const excluded = /^(secrets|ado-pending|foundry-pending|lumen-pending|workiq-connection|backups)\//;
  for (const rel of walk(DATA).filter((r) => !excluded.test(r))) {
    const a = fs.readFileSync(path.join(DATA, rel), 'utf8');
    if (rel === 'ado-audit.jsonl') { // never overwritten: the backup's copy is saved beside it
      assert.equal(fs.existsSync(path.join(target, rel)), false);
      const copy = fs.readdirSync(target).find((f) => /^ado-audit \(from backup \d{4}-\d{2}-\d{2}\)\.jsonl$/.test(f));
      assert.equal(fs.readFileSync(path.join(target, copy), 'utf8'), a);
      continue;
    }
    if (rel === 'schedules.json') { // restored schedules are paused
      const restored = JSON.parse(fs.readFileSync(path.join(target, rel), 'utf8'));
      assert.deepEqual(restored, JSON.parse(a).map((s) => ({ ...s, enabled: false })));
      continue;
    }
    assert.equal(fs.readFileSync(path.join(target, rel), 'utf8'), a, rel);
  }
  for (const dir of ['agents', 'conversations', 'trash/conversations', 'runs']) {
    assert.deepEqual(fs.readdirSync(path.join(target, dir)).sort(), fs.readdirSync(path.join(DATA, dir)).filter((f) => !f.endsWith('.old')).sort(), dir);
  }
  assert.ok(!fs.existsSync(path.join(target, 'secrets')));
  assert.equal(fs.readdirSync(path.join(target, 'backups')).filter((f) => f.startsWith('before-restore-')).length, 1, 'an automatic backup was saved first');
});

test('a backup with an entry outside the data folder, an unknown file or bad JSON is refused and nothing is written', async () => {
  const before = walk(DATA).sort();
  const cases = [
    [{ 'lumen-backup.json': manifest(), '../evil.json': {} }, /points outside Lumen's folder/],
    [{ 'lumen-backup.json': manifest(), 'secrets/ado-pat.dpapi': 'x' }, /doesn't expect/],
    [{ 'lumen-backup.json': manifest(), 'conversations/c9.json': '{ not json' }, /damaged/],
    [{ 'lumen-backup.json': manifest(), 'conversations/c9.json': { id: 'other', messages: [] } }, /damaged/],
    [{ 'lumen-backup.json': manifest(), 'recipes.json': { not: 'a list' } }, /damaged/],
    [{ 'lumen-backup.json': manifest(), 'runs/r9.audit.jsonl': '{"a":1}\nnope\n' }, /damaged/],
    [{ 'settings.json': {} }, /isn't a Lumen backup/],
  ];
  for (const [entries, re] of cases) {
    const zip = await zipOf(entries);
    await refused(backup.inspect(zip), re);
    await refused(backup.apply(zip, 'replace'), re);
  }
  await refused(backup.inspect(Buffer.from('not a zip at all')), /isn't a Lumen backup/);
  assert.deepEqual(walk(DATA).sort(), before, 'nothing was written');
  assert.equal(fs.existsSync(path.join(temp, 'evil.json')), false);
});

test('a backup from a newer Lumen is refused with the "newer version" message', async () => {
  const zip = await zipOf({ 'lumen-backup.json': manifest(99) });
  await refused(backup.inspect(zip), /This backup was made by a newer version of Lumen/);
  await refused(backup.apply(zip, 'add'), /newer version/);
});

test('Add to what\'s here adds what is new, keeps what is here unless the backup\'s copy is newer, pauses schedules', async () => {
  store.conversations.save(chat('add-here', 'Here and in the backup', 5000), { touch: false });
  store.conversations.save(chat('add-mine', 'Only here', 5000), { touch: false });
  store.assistants.put([{ id: 'agent-old', name: 'Old here', updatedAt: 10 }, { id: 'agent-new', name: 'Newer here', updatedAt: 9000 }]);
  const settingsBefore = fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8');
  const zip = await zipOf({
    'lumen-backup.json': manifest(),
    'conversations/add-new.json': chat('add-new', 'Only in the backup'),
    'conversations/add-here.json': chat('add-here', 'Backup copy, same age', 5000),
    'agents/agent-old.json': { id: 'agent-old', name: 'Newer in backup', updatedAt: 20 },
    'agents/agent-new.json': { id: 'agent-new', name: 'Older in backup', updatedAt: 100 },
    'schedules.json': [{ id: 'sched-add', recipeId: 'my-task', values: {}, workspace: temp, when: NEVER, enabled: true, createdAt: 1, updatedAt: 1 }],
    'settings.json': { userName: 'Someone else' },
  });
  const summary = await backup.inspect(zip);
  assert.deepEqual(summary.items.chats, { total: 2, new: 1, existing: 1 });
  assert.deepEqual(summary.items.agents, { total: 2, new: 0, existing: 2 });
  assert.deepEqual(summary.items.schedules, { total: 1, new: 1, existing: 0 });
  assert.equal(summary.createdAt, '2026-12-01T10:00:00.000Z');

  const r = await backup.apply(zip, 'add');
  assert.equal(store.conversations.get('add-new').title, 'Only in the backup');
  assert.equal(store.conversations.get('add-here').title, 'Here and in the backup', 'a chat that is here is unchanged');
  assert.equal(store.conversations.get('add-mine').title, 'Only here', 'no chat here is removed');
  assert.equal(store.assistants.get('agent-old').name, 'Newer in backup', 'the backup\'s newer copy wins');
  assert.equal(store.assistants.get('agent-new').name, 'Newer here');
  assert.equal(store.schedules.get('sched-add').enabled, false, 'restored schedules are paused');
  assert.equal(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'), settingsBefore, 'settings are not changed');
  assert.equal(r.added.chats, 1); assert.equal(r.kept.chats, 1); assert.equal(r.updated.agents, 1);
  assert.match(r.message, /Added from the backup: 1 chat and 1 schedule\./);
  assert.match(r.message, /Restored schedules are paused\./);
  assert.ok(fs.existsSync(r.saved));
});

test('Replace makes Lumen match the backup; only the last three automatic backups are kept', async () => {
  const zip = await zipOf({
    'lumen-backup.json': manifest(),
    'conversations/only-one.json': chat('only-one', 'The only chat'),
    'settings.json': { userName: 'From backup' },
  });
  for (let i = 0; i < 3; i++) await backup.apply(zip, 'replace');
  assert.deepEqual(store.conversations.ids(), ['only-one']);
  assert.equal(store.settings.get().userName, 'From backup');
  assert.equal(store.assistants.get('my-agent'), undefined, 'agents match the backup (which has none)');
  assert.ok(store.recipes.get('my-task'), 'a list the backup does not hold is left as it is');
  const kept = fs.readdirSync(backup.BACKUP_DIR).filter((f) => f.startsWith('before-restore-'));
  assert.equal(kept.length, 3);
});

test('a restore that fails partway puts everything back as it was', async () => {
  store.conversations.save(chat('keep-me', 'Keep me'), { touch: false });
  const before = store.conversations.ids().sort();
  const zip = await zipOf({ 'lumen-backup.json': manifest(), 'conversations/x1.json': chat('x1', 'One'), 'conversations/x2.json': chat('x2', 'Two') });
  const save = store.conversations.save;
  let calls = 0;
  store.conversations.save = (c, o) => { if (++calls === 2) throw new Error('disk full'); return save(c, o); };
  try { await refused(backup.apply(zip, 'replace'), /put everything back as it was/); } finally { store.conversations.save = save; }
  assert.deepEqual(store.conversations.ids().sort(), before);
  assert.equal(store.conversations.get('keep-me').title, 'Keep me');
});

test('routes: download, check and restore; "wait" while a reply runs; Restore defaults saves a backup first', async () => {
  const res = await fetch(`${base}/api/backup`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="Lumen backup \d{4}-\d{2}-\d{2}\.zip"$/);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.ok((await JSZip.loadAsync(zip)).file('lumen-backup.json'));

  const check = async (body, type = 'application/zip') => fetch(`${base}/api/backup/check`, { method: 'POST', headers: { 'Content-Type': type }, body });
  assert.equal((await check(zip, 'text/plain')).status, 415);
  const checked = await check(zip);
  assert.equal(checked.status, 200);
  const summary = await checked.json();
  assert.ok(summary.id); assert.ok(summary.items.chats.total >= 1);
  const restore = (body) => fetch(`${base}/api/backup/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await restore({ id: summary.id, mode: 'merge' })).status, 400);
  assert.equal((await restore({ id: 'not-it', mode: 'add' })).status, 400);
  const bad = await check(await zipOf({ 'lumen-backup.json': manifest(99) }));
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /newer version/);

  // While a reply is running, Back up now and Restore answer with the "wait" message.
  running.set('busy-chat', new AbortController());
  try {
    for (const r of [await fetch(`${base}/api/backup`), await check(zip), await restore({ id: summary.id, mode: 'add' })]) {
      assert.equal(r.status, 409); assert.equal((await r.json()).error, 'Wait for replies to finish, then try again.');
    }
  } finally { running.delete('busy-chat'); }
  const recheck = await (await check(zip)).json();
  const done = await restore({ id: recheck.id, mode: 'add' });
  assert.equal(done.status, 200);
  assert.match((await done.json()).message, /A copy of what was here before is saved as/);
  assert.equal((await restore({ id: recheck.id, mode: 'add' })).status, 400, 'the id is used once');

  // Restore defaults, with "also remove mine": a before-reset backup restores the agent the user made.
  store.assistants.upsert({ id: 'made-by-me', name: 'Made by me' });
  const reset = await fetch(`${base}/api/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removeMine: true }) });
  assert.equal(reset.status, 200);
  const saved = (await reset.json()).backup;
  assert.match(path.basename(saved), /^before-reset-[0-9-]+\.zip$/);
  assert.equal(path.dirname(saved), backup.BACKUP_DIR);
  assert.equal(store.assistants.get('made-by-me'), undefined);
  await backup.apply(fs.readFileSync(saved), 'add');
  assert.equal(store.assistants.get('made-by-me').name, 'Made by me');
});
