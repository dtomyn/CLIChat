// The HTTP shell: the cross-site guard sees the same path the router uses, a bad request is answered (never a crash),
// and request bodies get 400 / 413 / 415 answers instead of 500 or a dropped connection.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-request-guard-'));
const workspace = path.join(temp, 'project');
fs.mkdirSync(workspace);
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
const store = require('../lib/store');
let port;

// One raw HTTP/1.1 request, so the request line and headers are exactly what is written here. Answers the status code.
// (The socket is not half-closed: Lumen closes it after answering, as asked by Connection: close.)
function raw(target, { method = 'GET', headers = {}, body = '' } = {}) {
  const lines = [`${method} ${target} HTTP/1.1`, `Host: localhost:${port}`, 'Connection: close', ...Object.entries({ ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers }).map(([k, v]) => `${k}: ${v}`)];
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`${lines.join('\r\n')}\r\n\r\n${body}`));
    let out = '';
    socket.on('data', (d) => { out += d; });
    socket.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(out)?.[1] || 0)));
    socket.on('error', reject);
  });
}
const crossSite = { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'text/plain;charset=UTF-8' };

test.before(async () => {
  if (!server.listening) await once(server, 'listening');
  port = server.address().port;
  store.settings.set({ workspace });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('another site cannot reach the API through a path that only parses to /api/', async () => {
  store.assistants.upsert({ id: 'custom-agent', name: 'Mine' });
  store.assistants.upsert({ id: 'lumen', name: 'Changed Lumen' }); // Restore defaults keeps custom agents (intent 81) but not this
  assert.equal(await raw('/api/reset', { method: 'POST', headers: crossSite, body: '{}' }), 403);
  for (const target of ['//x/api/reset', '/\\x/api/reset', 'http://localhost/api/reset']) {
    assert.equal(await raw(target, { method: 'POST', headers: crossSite, body: '{}' }), 400, target);
  }
  assert.ok(store.assistants.get('custom-agent'), 'nothing was reset');
  assert.equal(store.assistants.get('lumen').name, 'Changed Lumen', 'nothing was reset');
  // The page itself still loads, and same-origin API calls still work.
  assert.equal(await raw('/'), 200);
  assert.equal(await raw('/api/skills', { headers: { Origin: `http://localhost:${port}`, 'Sec-Fetch-Site': 'same-origin' } }), 200);
});

// Intent 79: the backup download and the restore upload pass allowedRequest() like every other /api/ route.
test('another site cannot download a backup or send one to restore; Lumen itself can', async () => {
  const same = { Origin: `http://localhost:${port}`, 'Sec-Fetch-Site': 'same-origin' };
  assert.equal(await raw('/api/backup', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403);
  assert.equal(await raw('/api/backup', { headers: { Origin: 'https://evil.example' } }), 403);
  assert.equal(await raw('/api/backup', { headers: same }), 200);
  assert.equal(await raw('/api/backup', { headers: { 'Sec-Fetch-Site': 'none' } }), 200); // typed into the address bar
  for (const target of ['/api/backup/check', '/api/backup/restore']) {
    assert.equal(await raw(target, { method: 'POST', headers: { ...crossSite, 'Content-Type': 'application/zip' }, body: 'PK' }), 403, target);
  }
  // A form on another page can only send text/plain and the like: refused without the browser's say-so anyway.
  assert.equal(await raw('/api/backup/check', { method: 'POST', headers: { ...same, 'Content-Type': 'text/plain' }, body: 'PK' }), 415);
  assert.equal(await raw('/api/backup/check', { method: 'POST', headers: { ...same, 'Content-Type': 'application/zip' }, body: 'not a zip' }), 400);
});

test('a Host header with a port out of range is answered and Lumen keeps running', async () => {
  const status = await new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: localhost:99999\r\nConnection: close\r\n\r\n'));
    let out = '';
    socket.on('data', (d) => { out += d; });
    socket.on('close', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(out)?.[1] || 0)));
    socket.on('error', reject);
  });
  assert.ok(status > 0);
  assert.ok(server.listening);
  assert.equal(await raw('/api/skills'), 200);
});

test('request bodies: bad JSON is 400, not JSON is 415, too large is 413', async () => {
  const json = { 'Content-Type': 'application/json' };
  assert.equal(await raw('/api/settings', { method: 'PUT', headers: json, body: '{bad' }), 400);
  assert.equal(await raw('/api/demo/install', { method: 'POST', headers: json, body: 'null' }), 400);
  assert.equal(await raw('/api/settings', { method: 'PUT', headers: json, body: '[1]' }), 400);
  assert.equal(await raw('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: '{"theme":"dark"}' }), 415);
  assert.notEqual(store.settings.get().theme, 'dark');
  const res = await fetch(`http://127.0.0.1:${port}/api/upload?workspace=${encodeURIComponent(workspace)}&name=big.bin`, { method: 'POST', body: Buffer.alloc(26 * 1024 * 1024) });
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /too large/);
  assert.ok(!fs.existsSync(path.join(workspace, 'Attachments', 'big.bin')));
});

test('a chat id with nothing usable in it is refused, and no approvals folder is removed', async () => {
  const pending = path.join(process.env.LUMEN_DATA, 'foundry-pending', 'someone-else');
  fs.mkdirSync(pending, { recursive: true });
  assert.equal(await raw('/api/conversations/_', { method: 'DELETE' }), 404);
  require('../lib/foundry/approvals').removeConversation('_');
  assert.ok(fs.existsSync(pending));
});

test('the page\'s inline script is allowed by the hash a browser computes, whatever the checkout\'s line endings', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } });
  const csp = res.headers.get('content-security-policy');
  await res.text();
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length, 'index.html has its inline theme script');
  // HTML parsing turns CRLF and lone CR into LF before the browser hashes the script.
  for (const s of scripts) {
    const hash = require('node:crypto').createHash('sha256').update(s.replace(/\r\n?/g, '\n')).digest('base64');
    assert.ok(csp.includes(`'sha256-${hash}'`), `script-src allows the script as the browser hashes it (${hash})`);
  }
});
