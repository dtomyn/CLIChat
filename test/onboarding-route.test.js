'use strict';
// The New here? routes (lib/server/routes/onboarding.js) through the real server: Done ticks sent together all last.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-onboarding-route-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
let base;
test.before(async () => { if (!server.listening) await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); });

const patch = (body) => fetch(`${base}/api/onboarding`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('quick Done ticks sent at the same time are all kept', async () => {
  const ws = path.join(temp, 'notebook');
  fs.cpSync(path.join(__dirname, '..', 'samples', 'aidlc'), ws, { recursive: true });
  assert.equal((await patch({ workspace: ws, role: 'ba' })).status, 200);
  const ids = ['pid', 'brd', 'decisions', 'wow'];
  const replies = await Promise.all(ids.map((id) => patch({ workspace: ws, step: { id, done: true } })));
  for (const r of replies) assert.equal(r.status, 200, JSON.stringify(r.body));
  const rec = (await (await fetch(`${base}/api/onboarding?workspace=${encodeURIComponent(ws)}`)).json()).record;
  assert.deepEqual(Object.keys(rec.steps).sort(), [...ids].sort());
  assert.equal(rec.role, 'ba');
  // Un-ticking one at the same time as ticking another keeps the other.
  await Promise.all([patch({ workspace: ws, step: { id: 'pid', done: false } }), patch({ workspace: ws, step: { id: 'rtm', done: true } })]);
  const again = (await (await fetch(`${base}/api/onboarding?workspace=${encodeURIComponent(ws)}`)).json()).record;
  assert.deepEqual(Object.keys(again.steps).sort(), ['brd', 'decisions', 'rtm', 'wow']);
});
