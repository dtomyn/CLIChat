// The Lumen narrator (tools/briefing/narrator.js): the voice of the Lumen videos, downloaded once from Settings and
// checked before use; voice.js uses it when chosen, and for Automatic once it is here, falling back to Windows speech.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-narrator-'));
// Where a real download lives, for the real-voice test: LUMEN_NARRATOR_DATA, else Lumen's own data folder.
const REPO_DATA = process.env.LUMEN_NARRATOR_DATA || path.join(__dirname, '..', 'data');
process.env.LUMEN_DATA = path.join(temp, 'data');
const narrator = require('../tools/briefing/narrator');
const voice = require('../tools/briefing/voice');
const wav = require('../tools/briefing/wav');
const route = require('../lib/server/routes/briefings');

test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Small stand-in files for the model, with their real sizes and hashes swapped in while `fn` runs.
async function withFakeModel(fn) {
  const real = narrator.FILES.map((f) => ({ ...f }));
  const bodies = {};
  for (const f of narrator.FILES) {
    const body = Buffer.from(`fake ${f.path}`);
    bodies[narrator.urlOf(f)] = body;
    Object.assign(f, { size: body.length, sha256: sha(body) });
  }
  try { return await fn(bodies); } finally { narrator.FILES.forEach((f, i) => Object.assign(f, real[i])); }
}
const fetchFrom = (bodies, seen = []) => async (url) => {
  seen.push(url);
  const body = bodies[url];
  if (!body) return { ok: false, status: 404 };
  return { ok: true, status: 200, body: (async function* () { yield body.subarray(0, 3); yield body.subarray(3); })() };
};

test('the narrator is the films\' voice, from a pinned revision', () => {
  assert.equal(narrator.NAME, 'Lumen narrator');
  assert.equal(narrator.VOICE, 'af_heart'); // as film/make_video.py and film/kokoro_tts.py
  assert.match(narrator.REVISION, /^[0-9a-f]{40}$/);
  for (const f of narrator.FILES) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(narrator.urlOf(f).startsWith(`https://huggingface.co/${narrator.REPO}/resolve/${narrator.REVISION}/`));
  }
  // The voice itself comes with kokoro-js, so only the model is downloaded.
  assert.ok(fs.existsSync(path.join(path.dirname(require.resolve('kokoro-js')), '..', 'voices', 'af_heart.bin')));
});

test('pcm16 writes a 16-bit mono WAV of the right length', () => {
  const samples = new Float32Array(24000).map((_, i) => Math.sin(i / 10) * 1.5); // past 1: clipped, not wrapped
  const b = wav.pcm16(samples, 24000);
  assert.equal(wav.duration(b), 1);
  assert.equal(b.readUInt32LE(24), 24000);
  assert.equal(b.readUInt16LE(34), 16);
  assert.equal(b.readUInt16LE(22), 1);
  assert.equal(b.length, 44 + 48000);
});

test('download checks every file and only then puts the model in place', async () => {
  const data = path.join(temp, 'dl-ok');
  await withFakeModel(async (bodies) => {
    assert.equal(narrator.installed(data), false);
    const seen = [], progress = [];
    await narrator.download(data, { fetchImpl: fetchFrom(bodies, seen), systemDownload: null, onProgress: (p) => progress.push(p.bytes) });
    assert.equal(seen.length, narrator.FILES.length);
    assert.ok(progress.length && progress.every((v, i) => i === 0 || v >= progress[i - 1]));
    assert.equal(narrator.installed(data), true);
    assert.ok(!fs.existsSync(`${narrator.modelDir(data)}.download`));
  });
});

test('a file that doesn\'t match, or a failed request, leaves nothing installed', async () => {
  const data = path.join(temp, 'dl-bad');
  await withFakeModel(async (bodies) => {
    const tampered = { ...bodies, [narrator.urlOf(narrator.FILES[1])]: Buffer.from('fake tokenizer.jsoX') };
    await assert.rejects(narrator.download(data, { fetchImpl: fetchFrom(tampered), systemDownload: null }), /didn't match/);
    assert.equal(narrator.installed(data), false);
    assert.ok(!fs.existsSync(`${narrator.modelDir(data)}.download`));
    const missing = { ...bodies }; delete missing[narrator.urlOf(narrator.FILES[3])];
    await assert.rejects(narrator.download(data, { fetchImpl: fetchFrom(missing), systemDownload: null }), /HTTP 404/);
    assert.equal(narrator.installed(data), false);
  });
});

// A fetch that answers, then never sends another byte (a dropped connection or a proxy holding it open). It honours the
// abort signal the way Node's fetch does.
const stallingFetch = async (url, { signal } = {}) => ({
  ok: true, status: 200,
  body: (async function* () {
    yield Buffer.from('fa');
    await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  })(),
});

test('a download that stops receiving data fails, so Settings can offer Try again', async () => {
  const data = path.join(temp, 'dl-stall');
  await withFakeModel(async () => {
    const t = Date.now();
    await assert.rejects(narrator.download(data, { fetchImpl: stallingFetch, systemDownload: null, idleMs: 100 }), /stopped receiving data/);
    assert.ok(Date.now() - t < 5000);
    assert.equal(narrator.installed(data), false);
    assert.ok(!fs.existsSync(`${narrator.modelDir(data)}.download`));
    // A request that never answers at all is stopped the same way.
    const silent = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    await assert.rejects(narrator.download(data, { fetchImpl: silent, systemDownload: null, idleMs: 100 }), /stopped receiving data/);
  });
});

test('when fetch can\'t get a file, the Windows system proxy download is tried, and its file is checked too', async () => {
  const data = path.join(temp, 'dl-proxy');
  await withFakeModel(async (bodies) => {
    const viaProxy = [];
    const systemDownload = async (url, out, { onBytes }) => { viaProxy.push(url); fs.writeFileSync(out, bodies[url]); onBytes(bodies[url].length); };
    const blocked = async () => { throw new TypeError('fetch failed'); };
    await narrator.download(data, { fetchImpl: blocked, systemDownload, idleMs: 100 });
    assert.equal(viaProxy.length, narrator.FILES.length);
    assert.equal(narrator.installed(data), true);
    // A stalled fetch falls back too.
    const data2 = path.join(temp, 'dl-proxy-stall');
    await narrator.download(data2, { fetchImpl: stallingFetch, systemDownload, idleMs: 100 });
    assert.equal(narrator.installed(data2), true);
    // What the proxy download brings is checked like anything else.
    const data3 = path.join(temp, 'dl-proxy-bad');
    const wrong = async (url, out) => { fs.writeFileSync(out, 'not the file'); };
    await assert.rejects(narrator.download(data3, { fetchImpl: blocked, systemDownload: wrong, idleMs: 100 }), /didn't match/);
    assert.equal(narrator.installed(data3), false);
    // Both failing: the message names both reasons, for the log.
    await assert.rejects(narrator.download(data3, { fetchImpl: blocked, systemDownload: async () => { throw new Error('proxy said no'); }, idleMs: 100 }), /fetch failed; then proxy said no/);
  });
});

test('the system proxy download takes the address and file as data, never in the script', () => {
  assert.ok(!narrator.PROXY_SCRIPT.includes('huggingface'));
  assert.match(narrator.PROXY_SCRIPT, /GetSystemWebProxy/);
  assert.match(narrator.PROXY_SCRIPT, /DefaultNetworkCredentials/);
  assert.match(narrator.PROXY_SCRIPT, /OpenStandardInput/);
});

test('four-digit counts are read as numbers, and likely years stay years', () => {
  assert.equal(narrator.forNarrator('Remaining effort is 1250 hours.'), 'Remaining effort is 1,250 hours.');
  assert.equal(narrator.forNarrator('$1250 spent, £3400 left'), '$1,250 spent, £3,400 left');
  assert.equal(narrator.forNarrator('by 14 December 2026, in 1999'), 'by 14 December 2026, in 1999');
  assert.equal(narrator.forNarrator('$2026 budget'), '$2,026 budget'); // money is never a year
  assert.equal(narrator.forNarrator('1,250 rows, 12500 total, 3.1250 ratio, 1100 items'), '1,250 rows, 12500 total, 3.1250 ratio, 1,100 items');
});

test('long sentences are read in pieces short enough not to be cut, and nothing is lost', () => {
  const items = Array.from({ length: 40 }, (_, i) => `approve vendor contract number ${i + 1}`);
  const text = `Decisions this period: ${items.join(', ')}. Short one. A last line without a stop`;
  const pieces = narrator.chunks(text);
  assert.ok(pieces.length > 3);
  assert.ok(pieces.every((p) => p.length <= 240), pieces.map((p) => p.length).join(','));
  const words = (t) => t.split(/\s+/).filter(Boolean);
  assert.deepEqual(words(pieces.join(' ')), words(text));
  assert.deepEqual(narrator.chunks(`${'word '.repeat(150).trim()}.`).map((p) => p.length <= 240), Array(narrator.chunks(`${'word '.repeat(150).trim()}.`).length).fill(true)); // no commas: split at spaces
  assert.deepEqual(narrator.chunks('Hello there.'), ['Hello there.']);
});

// voice.synthesise with the narrator stood in for: which engine reads, and what happens when the narrator can't.
async function withNarrator({ installed, speak }, fn) {
  const real = { installed: narrator.installed, synthesise: narrator.synthesise };
  const calls = [];
  narrator.installed = () => installed;
  narrator.synthesise = async (jobs, opts) => { calls.push(jobs.length); return speak(jobs, opts); };
  try { return await fn(calls); } finally { Object.assign(narrator, real); }
}
const fakeSpeak = async (jobs) => ({ files: jobs.map((j) => { fs.writeFileSync(j.out, wav.silence(2, { rate: 24000 })); return { out: j.out, seconds: 2 }; }), voice: narrator.NAME });

test('Automatic uses the narrator once it is downloaded, and a chosen Windows voice still wins', async () => {
  const jobs = [{ text: 'Hello.', out: path.join(temp, 'auto', '01.wav') }];
  fs.mkdirSync(path.dirname(jobs[0].out), { recursive: true });
  await withNarrator({ installed: true, speak: fakeSpeak }, async (calls) => {
    const r = await voice.synthesise(jobs, {});
    assert.equal(r.voice, 'Lumen narrator');
    assert.equal(r.warning, undefined);
    assert.deepEqual(calls, [1]);
    await voice.synthesise(jobs, { voice: 'No Such Voice' }); // a Windows voice by name: not the narrator
    assert.deepEqual(calls, [1]);
  });
  await withNarrator({ installed: false, speak: fakeSpeak }, async (calls) => {
    await voice.synthesise(jobs, { voice: 'No Such Voice' });
    assert.deepEqual(calls, []); // not downloaded: Automatic never tries it
  });
});

test('when the narrator can\'t read, Windows speech does (Automatic), never a silent failure from the narrator', async () => {
  const jobs = [{ text: 'Hello.', out: path.join(temp, 'fallback', '01.wav') }];
  const realError = console.error;
  const logged = [];
  console.error = (m) => logged.push(String(m));
  try {
    await withNarrator({ installed: true, speak: async () => { throw new Error('broken'); } }, async (calls) => {
      const r = await voice.synthesise(jobs, { voice: 'Lumen narrator' });
      assert.deepEqual(calls, [1]);
      assert.notEqual(r.voice, 'Lumen narrator');
      if (process.platform !== 'win32') assert.match(r.warning, /Windows speech isn't available/);
      else assert.ok(r.files[0].seconds > 0);
    });
  } finally { console.error = realError; }
  assert.ok(logged.some((m) => /narrator couldn't read/.test(m) && /broken/.test(m)));
});

test('the narrator reads nothing when it isn\'t downloaded', async () => {
  await assert.rejects(narrator.synthesise([{ text: 'Hi', out: path.join(temp, 'x.wav') }], { data: path.join(temp, 'empty') }), /isn't downloaded/);
});

// The real voice, when this machine has it downloaded in Lumen's own data folder (Settings > Get the Lumen narrator).
test('the real narrator speaks a line', { skip: !narrator.installed(REPO_DATA) && 'the Lumen narrator is not downloaded in data/' }, async () => {
  const out = path.join(temp, 'real', '01.wav');
  const r = await narrator.synthesise([{ text: 'The Contoso CRM migration is amber this week. Two risks need a decision.', out }, { text: '', out: path.join(temp, 'real', '02.wav') }], { data: REPO_DATA });
  assert.equal(r.voice, 'Lumen narrator');
  assert.ok(r.files[0].seconds > 2 && r.files[0].seconds < 15, `seconds ${r.files[0].seconds}`);
  assert.equal(fs.readFileSync(out).readUInt32LE(24), 24000);
  assert.equal(r.files[1].seconds, 0.5);
});

// The routes Settings uses: GET /api/briefings/narrator and POST to start the one download.
test('the narrator routes report and start the download once', async () => {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).slice(1);
    const [resource, rid, action, sub] = parts;
    await route(req, res, url, { resource, rid, action, sub, m: req.method, parts });
    if (!res.headersSent) { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/briefings/narrator`;
  const real = { download: narrator.download, installed: narrator.installed };
  const realError = console.error;
  let finish, have = false, starts = 0;
  narrator.installed = () => have;
  narrator.download = (data, { onProgress }) => { starts++; onProgress({ bytes: narrator.TOTAL / 4, total: narrator.TOTAL }); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); };
  console.error = () => {};
  try {
    let r = await (await fetch(base)).json();
    assert.equal(r.state, 'none');
    assert.equal(r.name, 'Lumen narrator');
    assert.equal(r.size, narrator.TOTAL);
    r = await (await fetch(base, { method: 'POST' })).json();
    assert.equal(r.state, 'downloading');
    await new Promise((res) => setTimeout(res, 20));
    assert.equal((await (await fetch(base)).json()).percent, 25);
    await (await fetch(base, { method: 'POST' })).json(); // a second click while it runs: still one download
    assert.equal(starts, 1);
    finish.reject(new Error('offline'));
    await new Promise((res) => setTimeout(res, 20));
    r = await (await fetch(base)).json();
    assert.equal(r.state, 'failed');
    assert.match(r.error, /couldn't download the narrator/);
    assert.ok(!/offline/.test(r.error)); // the technical reason is logged, not shown
    await fetch(base, { method: 'POST' }); // Try again
    assert.equal(starts, 2);
    have = true; finish.resolve();
    await new Promise((res) => setTimeout(res, 20));
    assert.equal((await (await fetch(base)).json()).state, 'ready');
    await fetch(base, { method: 'POST' }); // already here: nothing to do
    assert.equal(starts, 2);
  } finally { Object.assign(narrator, real); console.error = realError; server.close(); }
});
