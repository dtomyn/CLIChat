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

// The build tags reads made after step i is done with i + 0.5; the shim asks with (step - 0.5) until the step's action
// has happened. So a read before an action shows the app as it was before it, and after it as it was after it.
const halfSteps = () => ({ captures: [
  cap(-0.5, 'GET', '/api/runs', []), // the app starting
  cap(1, 'POST', '/api/chat', [{ type: 'text' }], { type: 'ndjson', body: { message: 'Start a run' } }),
  cap(1.5, 'GET', '/api/runs', []), // visited after the chat, before Apply
  cap(2, 'POST', '/api/chat/c1/approvals/a1', { ok: true }), // Apply
  cap(2, 'GET', '/api/runs', [{ id: 'r1', status: 'new' }]), // read while Apply's result shows
  cap(2.5, 'GET', '/api/runs', [{ id: 'r1', status: 'running' }]), // visited after Apply
] });
const runs = (r, at) => r.answer({ method: 'GET', url: '/api/runs' }, at).body;

test('half steps: reads before an action show the state before it', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer(halfSteps());
  assert.deepStrictEqual(runs(r, -0.5), [], 'before step 0 the app as it started');
  assert.deepStrictEqual(runs(r, 1.5), [], 'step 2 (index 2) before Apply: no run yet');
  assert.deepStrictEqual(runs(r, 2), [{ id: 'r1', status: 'new' }], 'step 2 once Apply happened');
  assert.deepStrictEqual(runs(r, 2.5), [{ id: 'r1', status: 'running' }], 'step 3 before its action: after Apply');
  assert.deepStrictEqual(runs(r, 9), [{ id: 'r1', status: 'running' }], 'the latest capture sticks');
  assert.strictEqual(r.answer({ method: 'GET', url: '/api/runs' }, -1).note, 'NOT_IN_DEMO', 'nothing before the start');
});

test('half steps: a change uses the step being done even before its action is seen', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer(halfSteps());
  // Asked at 1.5 (step 2 before its action): the approval is step 2's own change, so it is answered, with its step.
  const apply = r.answer({ method: 'POST', url: '/api/chat/c1/approvals/a1' }, 1.5);
  assert.strictEqual(apply.kind, 'json');
  assert.strictEqual(apply.step, 2);
  // A later step's change is still a note before its time.
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/chat/c1/approvals/a1' }, 0.5).kind, 'note');
  const chat = r.answer({ method: 'POST', url: '/api/chat', body: { message: 'Start a run' } }, 0.5);
  assert.strictEqual(chat.kind, 'ndjson');
  assert.strictEqual(chat.step, 1);
  // Reads never look ahead: at 0.5 there is only the start.
  assert.deepStrictEqual(runs(r, 0.5), []);
});

test('half steps: changed form values still get the suggested-values note', async () => {
  const { createReplayer } = await import('../tour/lib/replayer.js');
  const r = createReplayer({ captures: [cap(7, 'POST', '/api/schedules', { id: 's1' }, { body: { every: 'week' } }), cap(7.5, 'GET', '/api/schedules', [{ id: 's1' }])] });
  for (const at of [6.5, 7]) {
    assert.strictEqual(r.answer({ method: 'POST', url: '/api/schedules', body: { every: 'week' } }, at).kind, 'json', `at ${at}`);
    assert.strictEqual(r.answer({ method: 'POST', url: '/api/schedules', body: { every: 'day' } }, at).note, 'SUGGESTED_VALUES', `at ${at}`);
  }
  assert.strictEqual(r.answer({ method: 'POST', url: '/api/schedules', body: { every: 'day' } }, 5.5).note, 'NOT_IN_DEMO');
  assert.strictEqual(r.answer({ method: 'GET', url: '/api/schedules' }, 6.5).note, 'NOT_IN_DEMO', 'no schedule before Save');
  assert.deepStrictEqual(r.answer({ method: 'GET', url: '/api/schedules' }, 7.5).body, [{ id: 's1' }]);
});
