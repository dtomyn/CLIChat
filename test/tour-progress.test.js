const test = require('node:test');
const assert = require('node:assert');

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

const throwing = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
  removeItem() { throw new Error('denied'); },
};

test('markDone then loadProgress contains the id', async () => {
  const { loadProgress, markDone } = await import('../tour/lib/progress.js');
  const s = fakeStorage();
  markDone('02-chat-and-stream', s);
  markDone('05-guided-tasks', s);
  markDone('02-chat-and-stream', s);
  const done = loadProgress(s);
  assert.ok(done instanceof Set);
  assert.deepStrictEqual([...done].sort(), ['02-chat-and-stream', '05-guided-tasks']);
});

test('resetProgress clears it', async () => {
  const { loadProgress, markDone, resetProgress } = await import('../tour/lib/progress.js');
  const s = fakeStorage();
  markDone('01-find-your-way', s);
  resetProgress(s);
  assert.strictEqual(loadProgress(s).size, 0);
});

test('a storage whose getItem throws gives an empty set', async () => {
  const { loadProgress } = await import('../tour/lib/progress.js');
  const done = loadProgress(throwing);
  assert.ok(done instanceof Set);
  assert.strictEqual(done.size, 0);
});

test('unusable or missing storage never throws', async () => {
  const { loadProgress, markDone, resetProgress } = await import('../tour/lib/progress.js');
  assert.doesNotThrow(() => markDone('01-find-your-way', undefined));
  assert.doesNotThrow(() => markDone('01-find-your-way', throwing));
  assert.doesNotThrow(() => resetProgress(undefined));
  assert.doesNotThrow(() => resetProgress(throwing));
  assert.strictEqual(loadProgress(undefined).size, 0);
  assert.strictEqual(loadProgress(null).size, 0);
});

test('a corrupt stored value gives an empty set', async () => {
  const { loadProgress } = await import('../tour/lib/progress.js');
  const s = fakeStorage();
  s.setItem('lumen-tour-progress', '{not json');
  assert.strictEqual(loadProgress(s).size, 0);
  s.setItem('lumen-tour-progress', '{"a":1}');
  assert.strictEqual(loadProgress(s).size, 0);
});
