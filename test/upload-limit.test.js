// Intent 94: the upload limit is stated once (http-util), told to the page by /api/status, and enforced with a clear answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-upload-limit-'));
const workspace = path.join(temp, 'project');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
const store = require('../lib/store');
const { UPLOAD_LIMIT } = require('../lib/server/http-util');
let base;

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  store.settings.set({ workspace });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('the limit is 25 MB and /api/status tells the page', async () => {
  assert.equal(UPLOAD_LIMIT, 25 * 1024 * 1024);
  const st = await (await fetch(`${base}/api/status?fast=1`)).json();
  assert.equal(st.limits.uploadBytes, UPLOAD_LIMIT);
});

test('a 26 MB upload is answered 413 with the reason, and nothing is saved', async () => {
  const r = await fetch(`${base}/api/upload?workspace=${encodeURIComponent(workspace)}&name=big.bin`, { method: 'POST', body: Buffer.alloc(26 * 1024 * 1024) });
  assert.equal(r.status, 413);
  assert.equal((await r.json()).error, 'That is too large. The limit is 25 MB.');
  assert.deepEqual(fs.readdirSync(path.join(workspace, 'Attachments')), []);
});

test('a file within the limit is saved', async () => {
  const r = await fetch(`${base}/api/upload?workspace=${encodeURIComponent(workspace)}&name=ok.txt`, { method: 'POST', body: 'hello' });
  assert.equal(r.status, 200);
  assert.equal(fs.readFileSync((await r.json()).path, 'utf8'), 'hello');
});
