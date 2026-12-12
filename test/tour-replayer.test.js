const test = require('node:test');
const assert = require('node:assert');

const cap = (step, method, path, response, extra = {}) => ({
  step, method, path, query: '', body: null, status: 200, type: 'json', response, ...extra,
});

test('requestKey ignores query order and body key order', async () => {
  const { requestKey } = await import('../tour/lib/replayer.js');
  assert.strictEqual(requestKey('GET', '/api/x', 'b=2&a=1', null), requestKey('GET', '/api/x', 'a=1&b=2', null));
  assert.strictEqual(requestKey('POST', '/api/x', '', { a: 1, b: 2 }), requestKey('POST', '/api/x', '', { b: 2, a: 1 }));
  assert.strictEqual(requestKey('POST', '/api/x', '', '{"a":1,"b":2}'), requestKey('POST', '/api/x', '', { b: 2, a: 1 }));
  assert.notStrictEqual(requestKey('POST', '/api/x', '', { a: 1 }), requestKey('POST', '/api/x', '', { a: 2 }));
  assert.strictEqual(requestKey('POST', '/api/x', '', 'not json'), requestKey('POST', '/api/x', '', 'also not'));
});

test('latest step wins', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [
    cap(0, 'GET', '/api/conversations', []),
    cap(2, 'GET', '/api/conversations', [{ id: 'c1' }]),
  ] });
  assert.deepStrictEqual(r.answer({ method: 'GET', url: '/api/conversations' }, 3).body, [{ id: 'c1' }]);
  assert.deepStrictEqual(r.answer({ method: 'GET', url: '/api/conversations' }, 1).body, []);
});

const polls = () => ({ captures: ['running', 'running', 'review'].map((s) => cap(2, 'GET', '/api/runs/r1', { status: s })) });
const poll = (r) => r.answer({ method: 'GET', url: '/api/runs/r1' }, 2).body.status;

test('polls replay in order then stick', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer(polls());
  assert.deepStrictEqual([poll(r), poll(r), poll(r), poll(r)], ['running', 'running', 'review', 'review']);
});

test('reset restarts cursors', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer(polls());
  poll(r); poll(r); poll(r);
  r.reset();
  assert.strictEqual(poll(r), 'running');
});

test('future action is a note', async () => {
  const { createReplayer, NOTES } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(4, 'POST', '/api/chat', [{ type: 'text' }], { type: 'ndjson', body: { message: 'A' } })] });
  const a = r.answer({ method: 'POST', url: '/api/chat', body: { message: 'A' } }, 2);
  assert.strictEqual(a.kind, 'note');
  assert.strictEqual(a.note, 'SUGGESTED_ONLY');
  assert.strictEqual(a.status, 409);
  assert.strictEqual(a.body.error, NOTES.SUGGESTED_ONLY);
});

test('other chat text is a note', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(1, 'POST', '/api/chat', [{ type: 'text' }], { type: 'ndjson', body: { message: 'A' } })] });
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/chat', body: JSON.stringify({ message: 'A' }) }, 1).kind, 'ndjson');
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/chat', body: { message: 'B' } }, 1).note, 'SUGGESTED_ONLY');
});

test('changed guided-task values', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(2, 'POST', '/api/chat', [], { type: 'ndjson', body: { message: 'A', recipeId: 'plan-health-check' } })] });
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/chat', body: { message: 'B', recipeId: 'plan-health-check' } }, 2).note, 'SUGGESTED_VALUES');
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/chat', body: { message: 'B' } }, 2).note, 'SUGGESTED_ONLY');
});

test('changed form values', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(3, 'PUT', '/api/schedules/s1', { ok: true }, { body: { every: 'week' } })] });
  assert.strictEqual(r.answer({ method: 'PUT', url: '/api/schedules/s1', body: { every: 'week' } }, 3).kind, 'json');
  assert.strictEqual(r.answer({ method: 'PUT', url: '/api/schedules/s1', body: { every: 'day' } }, 3).note, 'SUGGESTED_VALUES');
  assert.strictEqual(r.answer({ method: 'PUT', url: '/api/schedules/s2', body: { every: 'day' } }, 3).note, 'NOT_IN_DEMO');
});

test('uncaptured GET', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [] });
  assert.strictEqual(r.answer({ method: 'GET', url: '/api/folder/browse' }, 1).note, 'NOT_IN_DEMO');
});

test('GET with other query falls back to same path', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(0, 'GET', '/api/files', ['a'], { query: 'dir=x' })] });
  assert.deepStrictEqual(r.answer({ method: 'GET', url: '/api/files?dir=y' }, 1).body, ['a']);
});
