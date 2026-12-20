// Plan 30, task 6: the briefing API (lib/server/routes/briefings.js). The briefing and its narration are confined to
// the project folder; the MP4 is one background job per deck, and PowerPoint's own error text never reaches the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-briefing-routes-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
const wav = require('../tools/briefing/wav');
const video = require('../tools/briefing/video');
const route = require('../lib/server/routes/briefings');

const ws = path.join(temp, 'project');
const folder = path.join(ws, 'Briefings', '2026-10-30 - Executive');
const deck = path.join(folder, 'Contoso CRM Migration - Executive briefing.pptx');
const json = path.join(folder, 'briefing.json');
const BRIEFING = {
  schemaVersion: 1, kind: 'status', audience: 'executive', project: 'Contoso CRM Migration', statusDate: '2026-10-30',
  sources: [{ kind: 'plan', file: 'Contoso CRM Migration.xml' }],
  slides: [{ id: 'title', title: 'Contoso CRM Migration', layout: 'title', bullets: [{ text: 'Overall: Amber' }], say: 'Hello.', text: 'Hello.', seconds: 3, audio: 'audio/01.wav' }],
};
fs.mkdirSync(path.join(folder, 'audio'), { recursive: true });
fs.writeFileSync(path.join(folder, 'audio', '01.wav'), wav.silence(1));
fs.writeFileSync(json, JSON.stringify(BRIEFING)); // no "narration": an older briefing
fs.writeFileSync(deck, 'not really a deck');
fs.writeFileSync(path.join(ws, 'song.wav'), wav.silence(1));
fs.writeFileSync(path.join(ws, 'Other deck.pptx'), 'x');
fs.writeFileSync(path.join(temp, 'secret.wav'), wav.silence(1)); // outside the project folder

let server, base;
test.before(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).slice(1);
    const [resource, rid, action, sub] = parts;
    try {
      await route(req, res, url, { resource, rid, action, sub, m: req.method, parts });
      if (!res.headersSent) { res.writeHead(404); res.end(); }
    } catch (e) { res.writeHead(e.httpStatus || 500); res.end(e.message); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fs.rmSync(temp, { recursive: true, force: true }); });

const q = (o) => new URLSearchParams(o).toString();
const get = (p, o) => fetch(`${base}${p}?${q({ workspace: ws, ...o })}`);
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspace: ws, ...body }) });
// Stand in for PowerPoint: `present` says whether it is installed; each makeVideo call is recorded and finished by hand.
function stubVideo(present) {
  const real = { hasPowerPoint: video.hasPowerPoint, makeVideo: video.makeVideo };
  const calls = [];
  video.hasPowerPoint = () => present;
  video.makeVideo = (pptx, opts) => new Promise((resolve, reject) => calls.push({ pptx, opts, resolve, reject }));
  return { calls, restore: () => Object.assign(video, real) };
}
const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error('timed out'); };

test('GET /api/briefings gives the briefing, with narration true when an older file lacks it', async () => {
  const res = await get('/api/briefings', { file: json });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.briefing.project, 'Contoso CRM Migration');
  assert.equal(body.briefing.narration, true);
  assert.equal(path.resolve(body.file).toLowerCase(), path.resolve(json).toLowerCase());
});

test('GET /api/briefings refuses a file that is not a briefing, or is outside the folder', async () => {
  const other = path.join(folder, 'v2', 'briefing.json');
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.writeFileSync(other, JSON.stringify({ ...BRIEFING, schemaVersion: 2 }));
  assert.equal((await get('/api/briefings', { file: other })).status, 400);
  assert.equal((await get('/api/briefings', { file: '../secret.wav' })).status, 404);
  assert.equal((await get('/api/briefings', { file: deck })).status, 404); // only briefing.json is read
});

test('GET /api/briefings/audio streams narration only from a Briefings audio folder in the project folder', async () => {
  const ok = await get('/api/briefings/audio', { file: path.join(folder, 'audio', '01.wav') });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'audio/wav');
  assert.ok((await ok.arrayBuffer()).byteLength > 44);
  for (const file of ['../secret.wav', path.join(temp, 'secret.wav'), 'song.wav', path.join(folder, 'briefing.json')]) {
    const res = await get('/api/briefings/audio', { file });
    assert.ok([403, 404].includes(res.status), `${file}: ${res.status}`);
  }
});

test('GET /api/briefings/video says whether a deck is a briefing and whether PowerPoint is there', async () => {
  const s = stubVideo(false);
  try {
    const plain = await (await get('/api/briefings/video', { file: path.join(ws, 'Other deck.pptx') })).json();
    assert.equal(plain.briefing, null);
    const card = await (await get('/api/briefings/video', { file: deck })).json();
    assert.equal(card.state, 'none');
    assert.equal(card.powerpoint, false);
    assert.equal(path.resolve(card.briefing).toLowerCase(), path.resolve(json).toLowerCase());
    assert.equal((await get('/api/briefings/video', { file: '../secret.wav' })).status, 404);
  } finally { s.restore(); }
});

test('POST /api/briefings/video without PowerPoint starts nothing', async () => {
  const s = stubVideo(false);
  try {
    const res = await post('/api/briefings/video', { file: deck });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /needs PowerPoint/);
    assert.equal(s.calls.length, 0);
  } finally { s.restore(); }
});

test('one MP4 job per deck: a second request while it runs starts nothing; when it ends the MP4 is done', async () => {
  const s = stubVideo(true);
  const mp4 = deck.replace(/\.pptx$/, '.mp4');
  try {
    assert.deepEqual(await (await post('/api/briefings/video', { file: deck })).json(), { state: 'running' });
    assert.deepEqual(await (await post('/api/briefings/video', { file: deck })).json(), { state: 'running' });
    assert.equal(s.calls.length, 1);
    assert.equal(path.resolve(s.calls[0].pptx).toLowerCase(), path.resolve(deck).toLowerCase());
    assert.equal((await (await get('/api/briefings/video', { file: deck })).json()).state, 'running');
    fs.writeFileSync(mp4, 'mp4');
    s.calls[0].resolve({ mp4 });
    await until(async () => (await (await get('/api/briefings/video', { file: deck })).json()).state === 'done');
    const done = await (await get('/api/briefings/video', { file: deck })).json();
    assert.equal(path.resolve(done.mp4).toLowerCase(), path.resolve(mp4).toLowerCase());
  } finally { s.restore(); fs.rmSync(mp4, { force: true }); }
});

test('a failed MP4 gives a plain message; PowerPoint\'s own error text is only logged', async () => {
  const s = stubVideo(true);
  const logged = [];
  const realError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await post('/api/briefings/video', { file: deck });
    s.calls[0].reject(new Error('PowerPoint could not make the video. Exception from HRESULT: 0x80048240 (COM) #< CLIXML <Objs Version="1.1.0.1">'));
    await until(async () => (await (await get('/api/briefings/video', { file: deck })).json()).state === 'failed');
    const failed = await (await get('/api/briefings/video', { file: deck })).json();
    assert.equal(failed.error, "PowerPoint couldn't make the video. Try again, or open the briefing deck and use File > Export.");
    assert.doesNotMatch(JSON.stringify(failed), /HRESULT|COM|CLIXML|Objs/);
    assert.ok(logged.some((l) => l.includes('HRESULT')));
    // Trying again starts a new job.
    assert.deepEqual(await (await post('/api/briefings/video', { file: deck })).json(), { state: 'running' });
    assert.equal(s.calls.length, 2);
    s.calls[1].reject(new Error('again'));
    await until(async () => (await (await get('/api/briefings/video', { file: deck })).json()).state === 'failed');
  } finally { console.error = realError; s.restore(); }
});

test('an MP4 already next to the deck counts as done', async () => {
  const s = stubVideo(true);
  // A fresh deck name, so no job from the tests above is remembered for it.
  const deck2 = path.join(folder, 'Second briefing.pptx');
  const mp4 = deck2.replace(/\.pptx$/, '.mp4');
  try {
    fs.writeFileSync(deck2, 'x');
    fs.writeFileSync(mp4, 'mp4');
    const r = await (await get('/api/briefings/video', { file: deck2 })).json();
    assert.equal(r.state, 'done');
    assert.ok(r.mp4.endsWith('Second briefing.mp4'));
  } finally { s.restore(); fs.rmSync(mp4, { force: true }); fs.rmSync(deck2, { force: true }); }
});

test('an MP4 older than the deck is not the briefing\'s video: the deck was made again since', async () => {
  const s = stubVideo(true);
  const deck3 = path.join(folder, 'Third briefing.pptx');
  const mp4 = deck3.replace(/\.pptx$/, '.mp4');
  try {
    fs.writeFileSync(mp4, 'old video');
    fs.writeFileSync(deck3, 'remade deck');
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(mp4, old, old); // the deck is newer than the video
    const r = await (await get('/api/briefings/video', { file: deck3 })).json();
    assert.equal(r.state, 'none');
    assert.equal(r.stale, true);
    assert.equal(r.mp4, undefined);
  } finally { s.restore(); fs.rmSync(mp4, { force: true }); fs.rmSync(deck3, { force: true }); }
});

test('a briefing with no slides is refused with a plain message', async () => {
  const empty = path.join(folder, 'empty', 'briefing.json');
  fs.mkdirSync(path.dirname(empty), { recursive: true });
  fs.writeFileSync(empty, JSON.stringify({ ...BRIEFING, slides: [] }));
  const res = await get('/api/briefings', { file: empty });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /no slides/);
});

// ------------------------------------------------------------------ final review fixes (plan 30)
test('a deck made again while its MP4 is being made does not get the old video', async () => {
  const s = stubVideo(true);
  const deck4 = path.join(folder, 'Fourth briefing.pptx');
  const mp4 = deck4.replace(/\.pptx$/, '.mp4');
  try {
    fs.writeFileSync(deck4, 'first deck');
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(deck4, old, old);
    await post('/api/briefings/video', { file: deck4 });
    await until(async () => s.calls.length === 1);
    fs.writeFileSync(deck4, 'remade deck'); // made again while PowerPoint works on the earlier one
    fs.writeFileSync(mp4, 'video of the first deck');
    s.calls[0].resolve({ mp4 });
    await until(async () => (await (await get('/api/briefings/video', { file: deck4 })).json()).state !== 'running');
    const r = await (await get('/api/briefings/video', { file: deck4 })).json();
    assert.equal(r.state, 'none');
    assert.equal(r.stale, true);
  } finally { s.restore(); fs.rmSync(mp4, { force: true }); fs.rmSync(deck4, { force: true }); }
});

test('one MP4 at a time across all decks: a second deck waits, and shows as running', async () => {
  const s = stubVideo(true);
  const decks = ['Fifth briefing.pptx', 'Sixth briefing.pptx'].map((n) => path.join(folder, n));
  const mp4s = decks.map((d) => d.replace(/\.pptx$/, '.mp4'));
  try {
    decks.forEach((d) => fs.writeFileSync(d, 'deck'));
    assert.deepEqual(await (await post('/api/briefings/video', { file: decks[0] })).json(), { state: 'running' });
    assert.deepEqual(await (await post('/api/briefings/video', { file: decks[1] })).json(), { state: 'running' });
    await until(async () => s.calls.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(s.calls.length, 1, 'the second deck waits for the first');
    assert.equal((await (await get('/api/briefings/video', { file: decks[1] })).json()).state, 'running');
    fs.writeFileSync(mp4s[0], 'mp4');
    s.calls[0].resolve({ mp4: mp4s[0] });
    await until(async () => s.calls.length === 2);
    assert.equal(path.resolve(s.calls[1].pptx).toLowerCase(), path.resolve(decks[1]).toLowerCase());
    assert.equal((await (await get('/api/briefings/video', { file: decks[0] })).json()).state, 'done');
    fs.writeFileSync(mp4s[1], 'mp4');
    s.calls[1].resolve({ mp4: mp4s[1] });
    await until(async () => (await (await get('/api/briefings/video', { file: decks[1] })).json()).state === 'done');
  } finally { s.restore(); [...decks, ...mp4s].forEach((f) => fs.rmSync(f, { force: true })); }
});
