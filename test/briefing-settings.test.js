// Settings > Video briefings: GET /api/briefings/voices lists the voices installed in Windows (and the built-in
// pronunciations), behind the same request checks as every API route; PUT /api/settings saves { voice, say } cleaned,
// and older settings with no "briefing" key still read as "Automatic" with an empty list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-briefing-settings-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';

const voiceTools = require('../tools/briefing/voice');
const { DEFAULT_SAY } = require('../tools/briefing/say');
const server = require('../server');
const store = require('../lib/store');

let base;
async function request(url, method = 'GET', body, headers = {}) {
  const res = await fetch(base + url, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
// Stand in for Windows speech: listVoices answers `voices` (and counts its calls).
function stubVoices(voices) {
  const real = voiceTools.listVoices;
  const calls = [];
  voiceTools.listVoices = async () => { calls.push(1); return voices; };
  return { calls, restore: () => { voiceTools.listVoices = real; } };
}

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('the voices route lists the installed voices and the built-in pronunciations', async () => {
  const stub = stubVoices([
    { name: 'Microsoft David Desktop', culture: 'en-US', gender: 'Male' },
    { name: 'Microsoft Hortense Desktop', culture: 'fr-FR', gender: 'Female' },
    { culture: 'en-GB' }, // no name: left out
  ]);
  try {
    const r = await request('/api/briefings/voices');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.voices, [
      { name: 'Microsoft David Desktop', culture: 'en-US', gender: 'Male' },
      { name: 'Microsoft Hortense Desktop', culture: 'fr-FR', gender: 'Female' },
    ]);
    assert.deepEqual(r.data.builtIn, DEFAULT_SAY);
    assert.equal(stub.calls.length, 1);
  } finally { stub.restore(); }
});

test('with no Windows speech the voices list is empty, not an error', async () => {
  const stub = stubVoices([]);
  try {
    const r = await request('/api/briefings/voices');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.voices, []);
  } finally { stub.restore(); }
});

test('the voices route is refused to another site', async () => {
  const stub = stubVoices([{ name: 'Microsoft David Desktop', culture: 'en-US', gender: 'Male' }]);
  try {
    const r = await request('/api/briefings/voices', 'GET', undefined, { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(r.status, 403);
    assert.equal(stub.calls.length, 0); // refused before Windows speech is asked
  } finally { stub.restore(); }
});

test('older settings with no briefing key read as Automatic with an empty list', async () => {
  const s = store.settings.get();
  assert.equal(s.briefing, undefined);
  const r = await request('/api/status?fast=1');
  assert.equal(r.status, 200);
  assert.equal(r.data.settings.briefing, undefined); // the page treats a missing key as { voice: null, say: {} }
});

test('the voice and pronunciation list are saved cleaned', async () => {
  const r = await request('/api/settings', 'PUT', { briefing: { voice: '  Microsoft David Desktop ', say: { ' CRM ': 'C R M', Contoso: 'con-TOE-so', '': 'dropped', 'Line\nbreak': 'one line' } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.briefing, { voice: 'Microsoft David Desktop', say: { CRM: 'C R M', Contoso: 'con-TOE-so', 'Line break': 'one line' } });
  assert.deepEqual(store.settings.get().briefing, r.data.briefing);
  // Automatic: no voice saved, so the briefing picks one itself.
  const auto = await request('/api/settings', 'PUT', { briefing: { voice: '', say: {} } });
  assert.deepEqual(auto.data.briefing, { voice: null, say: {} });
  // null clears both.
  const none = await request('/api/settings', 'PUT', { briefing: null });
  assert.deepEqual(none.data.briefing, { voice: null, say: {} });
});

test('a bad briefing setting is refused in plain words and nothing changes', async () => {
  await request('/api/settings', 'PUT', { briefing: { voice: 'Microsoft Zira Desktop', say: { UAT: 'user testing' } } });
  for (const [body, msg] of [
    [{ briefing: 'loud' }, /must be an object/],
    [{ briefing: { voice: 7 } }, /Choose a voice/],
    [{ briefing: { say: ['CRM'] } }, /pairs of written and spoken/],
    [{ briefing: { say: { CRM: '  ' } } }, /Say how “CRM” should be spoken/],
    [{ briefing: { say: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`W${i}`, 'x'])) } }, /up to 200/],
  ]) {
    const r = await request('/api/settings', 'PUT', body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
    assert.match(r.data.error, msg);
    assert.doesNotMatch(r.data.error, /\b(TTS|SAPI|COM|CLI|session|token)\b/);
  }
  assert.deepEqual(store.settings.get().briefing, { voice: 'Microsoft Zira Desktop', say: { UAT: 'user testing' } });
});
