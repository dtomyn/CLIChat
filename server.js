// Lumen — a friendly local chat workspace on top of AI command-line tools.
// Zero-framework Node server: static UI + a small JSON API + NDJSON streaming chat.

// The JSON API lives in lib/server/routes/ (one file per area); the logic it calls lives in lib/server/.

// Node looks at the disk on a few background threads (4 unless told otherwise). A look at a folder on a network share
// that can't be reached holds one for about 20 seconds (lib/server/workspace.js, folderExists), so with Node's usual
// number a few such shares would make every other look wait and count as can't be found. Set before anything uses them.
process.env.UV_THREADPOOL_SIZE ||= '64';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream');
const store = require('./lib/store');
const registry = require('./providers');
const scheduler = require('./lib/scheduler');
const state = require('./lib/server/state');
const mapWatch = require('./lib/server/map-watch');
const { send } = require('./lib/server/http-util');
const { workspaceFile } = require('./lib/server/workspace');
const { runTurn, running, markInterrupted } = require('./lib/server/chat');
const { openPath } = require('./lib/server/folders');
const changes = require('./lib/server/changes');
const builtinUpdates = require('./lib/builtin-updates');
const retiredAgents = require('./lib/retired-agents');
const teamLibrary = require('./lib/team-library');

const PORT = process.env.PORT === undefined ? 4317 : Number(process.env.PORT);
const HOST = '127.0.0.1'; // local only
const PUBLIC = path.join(__dirname, 'public');
const VENDOR = {
  '/vendor/marked.js': path.join(__dirname, 'node_modules', 'marked', 'lib', 'marked.umd.js'),
  '/vendor/purify.js': path.join(__dirname, 'node_modules', 'dompurify', 'dist', 'purify.min.js'),
  '/vendor/hljs.js': path.join(__dirname, 'node_modules', '@highlightjs', 'cdn-assets', 'highlight.min.js'),
};
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

// ---------- router ----------
// Checked in this order; each returns without responding when the request isn't one of its routes.
const ROUTES = ['skills', 'core', 'pipelines', 'runs', 'files', 'connections', 'chat', 'schedules', 'library', 'backup', 'map', 'briefings', 'onboarding'].map((name) => require(`./lib/server/routes/${name}`));

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [resource, rid, action, sub] = parts;
  const ctx = { resource, rid, action, sub, m: req.method, parts };
  for (const route of ROUTES) {
    await route(req, res, url, ctx);
    if (res.headersSent || res.writableEnded) return;
  }
  return send(res, 404, { error: 'Not found' });
}

// The page's one inline script (theme before paint) is allowed by hash, so no other inline script can run.
const INLINE_HASHES = (() => {
  try {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    // The browser hashes the script as parsed, and HTML parsing turns CRLF and lone CR into LF; a Windows checkout
    // (git core.autocrlf) has CRLF, so hash the same normalised text or the script is blocked.
    return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => `'sha256-${require('crypto').createHash('sha256').update(x[1].replace(/\r\n?/g, '\n')).digest('base64')}'`).join(' ');
  } catch { return ''; }
})();
// External images are blocked: a reply could otherwise leak data by rendering an image from someone else's server.
const CSP = [
  "default-src 'self'", `script-src 'self' ${INLINE_HASHES}`.trim(), "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:", "img-src 'self' data: blob:", "connect-src 'self'",
  // The UI never submits forms; 'none' stops a form smuggled into a reply from POSTing to the API (e.g. /api/reset).
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': CSP };

/**
 * Cross-site request guard. The Host check stops DNS rebinding; the Origin / Sec-Fetch-Site checks stop other web pages
 * (including other localhost ports) from driving the API with "simple" requests that skip CORS preflight.
 * Requests without these headers (tests, curl) are not from a browser page and are allowed.
 * `url` is the parsed request URL: the check must look at the same path the router uses.
 */
function allowedRequest(req, url) {
  const host = req.headers.host || '';
  if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) return false;
  if (!url.pathname.startsWith('/api/')) return true; // static files: following a link to Lumen must still work
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}`) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) return false;
  return true;
}

// The request target as a URL. Only "/path" targets are accepted: "//other/api/…", "/\other/api/…" and
// "http://other/api/…" all parse to an /api/ path, so they are refused rather than routed. The base is fixed (the Host
// header is checked by allowedRequest, and a bad port in it would make the URL unparsable). null when unusable.
function requestUrl(req) {
  if (!/^\/(?![/\\])/.test(req.url || '')) return null;
  try { return new URL(req.url, 'http://localhost'); } catch { return null; }
}

// Stream a file. A read error (locked, or gone since it was checked) ends the response instead of crashing Lumen, and
// a connection that closes stops the read. (The headers go first, as soon as the file is known to be there.)
function sendFile(res, file, headers) {
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, headers);
  if (!res.destroyed) pipeline(fs.createReadStream(file), res, () => {});
}

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const url = requestUrl(req);
  if (!url) { res.writeHead(400); return res.end(); }
  if (!allowedRequest(req, url)) { res.writeHead(403); return res.end(); }
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (Object.hasOwn(VENDOR, url.pathname)) return sendFile(res, VENDOR[url.pathname], { 'Content-Type': MIME['.js'] });
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    sendFile(res, file, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  } catch (e) {
    // e.httpStatus: the request was at fault (bad JSON, too large; http-util.js). Anything else is a fault worth logging.
    if (!e.httpStatus) console.error(e);
    if (!res.headersSent) send(res, e.httpStatus || 500, { error: e.message }); else res.end();
  }
});

// Built-ins a newer Lumen improved arrive by themselves when the user never changed them (intent 81). Runs once, after the
// store has loaded and added new built-ins; the page shows the count once as a note (GET /api/status).
try {
  const { updated } = builtinUpdates.sync(store);
  if (updated) state.builtinsUpdated = { count: updated, at: Date.now() };
} catch (e) { console.error(`Lumen couldn't check its built-in agents and prompts for updates: ${e.message}`); }
// Built-in agents Lumen no longer ships (merged into another, or now prompts; intent 102): an unchanged copy goes, a
// changed one stays as the person's own agent and the Agents page says so once.
try { retiredAgents.retire(store); } catch (e) { console.error(`Lumen couldn't tidy up the agents it no longer ships: ${e.message}`); }

// A reply cut off when Lumen last closed without finishing it (it was saved along the way, marked partial) is marked
// interrupted, before any new reply can start (intent 83).
try { markInterrupted(); } catch (e) { console.error(`Lumen couldn't check for interrupted replies: ${e.message}`); }

// Chats deleted more than 30 days ago are removed for good: at start and once a day (intent 78).
let trashTimer = null;
const purgeTrash = () => { try { store.conversations.purgeOlderThan(); } catch (e) { console.error(`Lumen couldn't clear old deleted chats: ${e.message}`); } };
server.on('close', () => { clearInterval(trashTimer); teamLibrary.stop(); });
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error(`\n  Lumen is already running, or another program uses port ${PORT}. Open http://localhost:${PORT}, or set PORT to another number.\n`);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  registry.status().catch(() => {}); // look for the AI engines now, so the list is usually ready when a page opens
  purgeTrash(); trashTimer = setInterval(purgeTrash, 86400000); trashTimer.unref();
  // Copies kept for Undo (intent 85) and undone files older than 30 days are removed, in the background.
  changes.cleanUpAll().catch((e) => console.error(`Lumen couldn't clear old file copies: ${e.message}`));
  teamLibrary.start(); // the shared team library (intent 80): read in the background now and every few minutes, never waited for
  state.scheduleRunner = scheduler.start({ runTurn, store, workspaceFile });
  if (process.env.LUMEN_NO_MAP_WATCH !== '1') state.mapWatch = mapWatch.start({ store }); // program maps kept current (plan 29); e2e turns it off
  const link = `http://localhost:${server.address().port}`;
  console.log(`\n  ✨ Lumen is running at ${link}\n`);
  if (process.argv.includes('--open')) openPath(link);
});
server.on('close', () => { state.scheduleRunner?.stop(); state.mapWatch?.stop(); });

// Closing Lumen (Ctrl+C, closing the window): stop the replies in progress so each one is saved as far as it got
// (runTurn saves right after it leaves `running`), then exit. A second Ctrl+C, or 5 seconds, exits at once.
let closing = false;
function shutdown() {
  if (closing) process.exit(1);
  closing = true;
  console.log('\n  Lumen is closing…');
  state.scheduleRunner?.stop(); state.mapWatch?.stop(); clearInterval(trashTimer); teamLibrary.stop();
  for (const ac of running.values()) ac.abort();
  server.close();
  const since = Date.now();
  setInterval(() => { if (!running.size || Date.now() - since > 5000) process.exit(0); }, 50);
}
if (require.main === module) for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, shutdown);

module.exports = server;
