// The page loads nothing from the internet: no outside host in the app's own sources, and none allowed by the
// Content-Security-Policy for styles or fonts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-no-outside-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');

const pub = path.join(__dirname, '..', 'public');
function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsFiles(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}
// What the page itself would fetch: src/href attributes, url(...) and @import with an http(s) address.
const LOADS = [/\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\/[^"'\s>]+/gi, /url\(\s*["']?\s*(?:https?:)?\/\/[^)"'\s]+/gi, /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\/[^"')\s;]+/gi];

test('the page, its styles and its scripts never ask an outside host for anything', () => {
  const files = [path.join(pub, 'index.html'), path.join(pub, 'app.css'), ...jsFiles(path.join(pub, 'js'))];
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const re of LOADS) for (const m of text.matchAll(re)) found.push(`${path.relative(pub, file)}: ${m[0]}`);
  }
  assert.deepEqual(found, []);
});

test('the Content-Security-Policy names no outside host for styles or fonts', async () => {
  if (!server.listening) await once(server, 'listening');
  const port = server.address().port;
  const csp = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: `localhost:${port}` } }, (res) => { res.resume(); resolve(res.headers['content-security-policy'] || ''); }).on('error', reject);
  });
  assert.ok(csp.includes("default-src 'self'"), csp);
  assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(csp), csp);
  assert.ok(!/https?:\/\//.test(csp), 'no outside address in the policy: ' + csp);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});
