// The program map watcher (plan 29, D2), final review fixes: chat folders are looked at with the time-limited check (a
// disconnected network share can't freeze the server), whole drives are never built, and ticks never pile up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mapWatch = require('../lib/server/map-watch');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-map-watch-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
let n = 0;
const folder = () => { const d = path.join(temp, `f${n++}`); fs.mkdirSync(d); return d; };
const fakeStore = (workspace, chats = []) => ({
  settings: { get: () => ({ workspace }) },
  conversations: { list: () => chats.map((c, i) => ({ id: `c${i}`, updatedAt: Date.now(), ...c })) },
});

test('the watcher never looks at chat folders with a blocking call', async (t) => {
  const [home, other] = [folder(), folder()];
  const built = [];
  const w = mapWatch.start({ store: fakeStore(home, [{ workspace: other }]), build: async (ws) => { built.push(ws); } });
  t.after(() => w.stop());
  const statSync = fs.statSync;
  fs.statSync = (p, ...rest) => { if ([home, other].includes(String(p))) throw new Error('statSync on a watched folder'); return statSync(p, ...rest); };
  try { await w.tick(); } finally { fs.statSync = statSync; }
  assert.deepEqual(built, [home, other]);
});

test('a whole drive is never built', async (t) => {
  const home = folder();
  const drive = path.parse(home).root;
  const built = [];
  const w = mapWatch.start({ store: fakeStore(drive, [{ workspace: home }]), build: async (ws) => { built.push(ws); } });
  t.after(() => w.stop());
  await w.tick();
  assert.deepEqual(built, [home]);
});

test('a tick is skipped while the previous one is still running', async (t) => {
  const home = folder();
  let calls = 0, release;
  const gate = new Promise((r) => { release = r; });
  const w = mapWatch.start({ store: fakeStore(home), build: async () => { calls++; await gate; } });
  t.after(() => w.stop());
  const first = w.tick();
  const second = w.tick();
  const third = w.tick();
  release();
  await Promise.all([first, second, third]);
  assert.equal(calls, 1, 'one build for three ticks that overlapped');
  await w.tick();
  assert.equal(calls, 2, 'a tick after it ended builds again');
});

test('a folder shown on the Program map page is checked too, after the notebook and before chat folders, for 7 days', async (t) => {
  const [home, shownFolder, chat] = [folder(), folder(), folder()];
  let clock = Date.now();
  const built = [];
  const w = mapWatch.start({ store: fakeStore(home, [{ workspace: chat }]), now: () => clock, build: async (ws) => { built.push(ws); } });
  t.after(() => w.stop());
  w.viewed(shownFolder);
  w.viewed(home); // the notebook is listed once
  w.viewed(path.parse(home).root); // a whole drive is never remembered
  w.viewed('relative/folder');
  await w.tick();
  assert.deepEqual(built, [home, shownFolder, chat]);
  built.length = 0;
  clock += mapWatch.RECENT_MS + 1000;
  await w.tick();
  assert.deepEqual(built, [home], 'forgotten after 7 days (the chat is old by then too)');
});
