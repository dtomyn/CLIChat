const test = require('node:test');
const assert = require('node:assert');

const EVENTS = [
  { type: 'conversation', id: 'c1' },
  { type: 'text', text: 'Hello' },
  { type: 'text', text: ' world' },
  { type: 'tool', name: 'read_file' },
  { type: 'text', text: 'Done.' },
  { type: 'done' },
];

test('schedule delays', async () => {
  const { paceSchedule } = await import('../tour/lib/pace.js');
  const s = paceSchedule(EVENTS);
  assert.deepStrictEqual(s.map(x => x.delayMs), [0, 600, 33, 33, 650, 0]);
  assert.deepStrictEqual(s.map(x => x.event), EVENTS);
});

test('stream yields NDJSON lines in order', async () => {
  const { paceStream } = await import('../tour/lib/pace.js');
  const reader = paceStream(EVENTS, { startMs: 0, textMs: 0, toolMs: 0 }).getReader();
  const dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += dec.decode(value, { stream: true });
  }
  const lines = out.split('\n');
  assert.strictEqual(lines.pop(), '');
  assert.deepStrictEqual(lines.map(l => JSON.parse(l)), EVENTS);
});

test('cancel stops the stream without further output', async () => {
  const { paceStream } = await import('../tour/lib/pace.js');
  const reader = paceStream(EVENTS, { startMs: 5, textMs: 5, toolMs: 5 }).getReader();
  const first = await reader.read();
  assert.ok(!first.done);
  await reader.cancel();
  const after = await reader.read();
  assert.strictEqual(after.done, true);
});
