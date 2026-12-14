// The shared stdio JSON-RPC loop used by Lumen's tool servers (tools/mcp-stdio.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-mcp-stdio-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const server = path.join(temp, 'server.js');
fs.writeFileSync(server, `require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'mcp-stdio.js'))}).serve({ name: 't', tools: [
  { name: 'echo', description: 'echo', inputSchema: { type: 'object' }, run: (a) => String(a.text) },
  { name: 'nothing', description: 'returns nothing', inputSchema: { type: 'object' }, run: () => undefined },
  { name: 'keys', description: 'lists argument names', inputSchema: { type: 'object' }, run: (a) => ({ keys: Object.keys(a) }) },
] });\n`);

/** Sends `chunks` (Buffers) to the server with a pause between them, closes stdin and returns the parsed replies. */
async function talk(chunks) {
  const child = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  const ready = new Promise((r) => child.stdout.once('data', r));
  child.stdout.on('data', (c) => { out += c; });
  child.stdin.write(line({ jsonrpc: '2.0', id: 0, method: 'ping' }));
  await ready; // the server is reading now, so each chunk below arrives as a read of its own
  for (const c of chunks) { child.stdin.write(c); await new Promise((r) => setTimeout(r, 60)); }
  child.stdin.end();
  await new Promise((r) => child.on('close', r));
  return out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.id !== 0);
}
const line = (msg) => `${JSON.stringify(msg)}\n`;

test('a character split between two reads arrives whole', async () => {
  const buf = Buffer.from(line({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'Révision – 日本' } } }));
  const cut = buf.indexOf(Buffer.from('é')) + 1; // inside the two bytes of "é"
  const [reply] = await talk([buf.subarray(0, cut), buf.subarray(cut)]);
  assert.equal(reply.result.content[0].text, 'Révision – 日本');
});

test('notifications get no reply; bad JSON, bad arguments and unknown methods get JSON-RPC errors', async () => {
  const replies = await talk([Buffer.from([
    line({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    line({ jsonrpc: '2.0', method: 'ping' }),
    'this is not json\n',
    line({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: [1, 2] } }),
    line({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'keys', arguments: null } }),
    line({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nothing', arguments: {} } }),
    line({ jsonrpc: '2.0', id: 5, method: 'resources/list' }),
    'null\n',
  ].join(''))]);
  const byId = new Map(replies.filter((r) => r.id != null).map((r) => [r.id, r]));
  const anonymous = replies.filter((r) => r.id === null);
  assert.equal(replies.length, 6, JSON.stringify(replies)); // nothing for the two notifications
  assert.deepEqual(anonymous.map((r) => r.error.code).sort((a, b) => a - b), [-32700, -32600]);
  assert.equal(byId.get(2).error.code, -32602);
  assert.deepEqual(JSON.parse(byId.get(3).result.content[0].text), { keys: [] });
  assert.equal(byId.get(4).result.content[0].text, 'null');
  assert.equal(byId.get(5).error.code, -32601);
});
