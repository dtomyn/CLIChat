// Intent 91: the engine list can be read without waiting (cached), one check is shared by everyone who asks, and an
// old list is returned at once and refreshed behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../providers');

let calls = 0, wait = 0;
for (const id of Object.keys(registry.providers)) delete registry.providers[id]; // only the stand-in below is checked
registry.providers.slow = {
  id: 'slow', name: 'Slow engine', vendor: 'Tests', description: '', models: [], supportsResume: false,
  async detect() { calls++; await new Promise((r) => setTimeout(r, wait)); return { available: true, version: String(calls) }; },
  async run() {},
};

test('cached() is null until a check has finished, and never starts one', async () => {
  assert.equal(registry.cached(), null);
  assert.equal(calls, 0);
});

test('callers who ask while a check runs share it', async () => {
  wait = 100;
  const [a, b, c] = await Promise.all([registry.status(), registry.status(), registry.status(true)]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(a[0].name, 'Slow engine');
  assert.equal(registry.cached(), a);
});

test('a list is kept: asking again does not check again', async () => {
  const again = await registry.status();
  assert.equal(calls, 1);
  assert.equal(again, registry.cached());
});

test('forcing a check waits for a new one', async () => {
  const fresh = await registry.status(true);
  assert.equal(calls, 2);
  assert.equal(fresh[0].version, '2');
});

test('a list older than a minute is returned at once and refreshed behind', async (t) => {
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + 61_000;
  wait = 200;
  const started = realNow();
  const old = await registry.status();
  assert.ok(realNow() - started < wait, 'did not wait for the new check');
  assert.equal(old[0].version, '2');
  for (let i = 0; i < 100 && calls < 3; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls, 3);
  for (let i = 0; i < 100 && registry.cached()[0].version !== '3'; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(registry.cached()[0].version, '3');
});
