const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { replay } = require('../providers/recorder');

test('replay logs a missing quick request (titles, agent drafts) the same way as a missing chat request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-replay-'));
  const file = path.join(dir, 'recording.json');
  fs.writeFileSync(file, JSON.stringify({ runs: {}, completes: {} }));
  process.env.LUMEN_REPLAY_COMPLETE_MS = '1';
  const provider = {};
  replay(provider, file);
  const lines = [];
  const log = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try {
    assert.strictEqual(await provider.complete({ prompt: 'Draft an agent from this sentence' }), '');
  } finally {
    console.log = log;
  }
  assert.ok(lines.some((l) => l.includes('[replay] no recording') && l.includes('Draft an agent from this sentence')), lines.join('\n'));
});
