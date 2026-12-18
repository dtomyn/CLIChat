// Builds the static GitHub Pages tour (site/): starts a throw-away Lumen that replays the film recordings, walks each
// chapter in tour/chapters/ in Edge, saves every /api/ response tagged with the step it happened at, then assembles the
// app's own files, the tour layer and the captured data into site/.
// Tags (tour/lib/replayer.js explains how they are read back), counting steps from 0: -0.5 while the app starts and the
// pages are visited before step 0; i from step i's action until its result shows and the page settles; i + 0.5 while
// the pages are visited after step i (the chapter's page keeps polling meanwhile, under the same tag).
// Usage: node scripts/build-tour.js [--chapter 03]
// Windows only: the recorded prompts contain Windows paths, and replay matches prompts exactly.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const { mergeRecordings } = require('./tour/recording');
const { sanitize, findLeaks, rewriteAppHtml } = require('./tour/sanitize');
const { performStep, openRoute, settle, track } = require('./tour/walker');

const REPO = path.join(__dirname, '..');
const SITE = path.join(REPO, 'site');
const PORT = 4393;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const WORK = path.join(os.tmpdir(), 'lumen-tour');
const ROOT = path.join(WORK, 'Lumen'); // the notebook folder; the demo installs into a folder inside it
const DATA = path.join(WORK, 'data');
const RECORDING = path.join(WORK, 'recording.json');
// The "What's new" film's answers come last: a prompt the earlier films also recorded keeps their answer the first time
// it is asked (providers/recorder.js replays a prompt's answers in order), and chapter 8's "Draft it" uses its own.
const RECORDINGS = ['film/recordings/howto-v2/recording.json', 'film/recordings/workflow-tour/recording.json', 'film/recordings/whats-new/recording.json'];
const PACING = { LUMEN_REPLAY_CPS: '1500', LUMEN_REPLAY_STEP_MS: '650', LUMEN_REPLAY_COMPLETE_MS: '1400' }; // as the films
// The same files server.js serves at /vendor/*.
const VENDOR = {
  'marked.js': path.join(REPO, 'node_modules', 'marked', 'lib', 'marked.umd.js'),
  'purify.js': path.join(REPO, 'node_modules', 'dompurify', 'dist', 'purify.min.js'),
  'hljs.js': path.join(REPO, 'node_modules', '@highlightjs', 'cdn-assets', 'highlight.min.js'),
};
// Chapters with setup.history (09's Insights, 10's Deleted chats) need chats and ratings: the chats these chapters
// sent, rated in this order.
const HISTORY = [
  { chapter: '02', feedback: { rating: 'up' } },
  { chapter: '03', feedback: { rating: 'up' } },
  { chapter: '05', feedback: { rating: 'down', reason: 'Too long' } },
];
const ADO = { orgUrl: 'https://dev.azure.com/contoso', project: 'Permit Renewal', team: 'Permit Renewal Team', wikis: ['Permit-Renewal.wiki'], auth: 'pat' };
const ADO_TEST_PAT = 'tourdemotoken0000000000000000000000000000000000'; // made up; the stand-in (ADO_MOCK) ignores it
// The checkout's own folder shows in some answers (the built-in skills' files); it reads as an installed Lumen instead.
const INSTALL_ROOT = 'C:\\Users\\Alex\\Lumen';

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class BuildError extends Error {}

// ---------- the build machine's paths, in every form they can appear in ----------
function shortPath(p) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:TOUR_P).ShortPath'],
    { env: { ...process.env, TOUR_P: p }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  return r.status === 0 ? r.stdout.trim() : '';
}
function pathForms(p) {
  const forms = new Set([p]);
  try { forms.add(fs.realpathSync.native(p)); } catch {}
  for (const f of [...forms]) { const s = shortPath(f); if (s) forms.add(s); }
  return [...forms].filter(Boolean);
}

// ---------- the throw-away Lumen ----------
const state = { server: null, browser: null, serverLog: '' };

async function api(method, p, body) {
  const r = await fetch(BASE_URL + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new BuildError(`${method} ${p} failed (${r.status}): ${text.slice(0, 300)}`);
  return text;
}
const apiJson = async (method, p, body) => { const t = await api(method, p, body); return t ? JSON.parse(t) : null; };

async function portInUse() {
  try { await fetch(`${BASE_URL}/api/status`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

async function startServer(onLog) {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(ROOT, { recursive: true });
  const env = { ...process.env, PORT: String(PORT), LUMEN_DATA: DATA, LUMEN_REPLAY: RECORDING, ADO_MOCK: path.join(REPO, 'film', 'ado-demo.js'), ...PACING };
  delete env.LUMEN_RECORD; delete env.LUMEN_RECORD_RESUME;
  const srv = spawn(process.execPath, ['server.js'], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  state.server = srv;
  state.serverLog = '';
  const feed = (d) => { const s = String(d); state.serverLog += s; onLog(s); };
  srv.stdout.on('data', feed);
  srv.stderr.on('data', feed);
  for (let i = 0; i < 120; i++) {
    if (srv.exitCode !== null) throw new BuildError(`The Lumen server stopped while starting:\n${state.serverLog}`);
    try { await api('GET', '/api/status'); return srv; } catch { await sleep(250); }
  }
  throw new BuildError(`The Lumen server didn't start on port ${PORT}:\n${state.serverLog}`);
}

async function stopServer() {
  const srv = state.server;
  state.server = null;
  if (!srv || srv.exitCode !== null) return;
  await new Promise((resolve) => { srv.once('exit', resolve); srv.kill(); setTimeout(resolve, 3000); });
}

// ---------- chapter setup, through the API the way the films do it ----------
function parseNdjson(text) {
  return String(text).split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return { type: 'unparsed', line: l }; } });
}

async function setup(ch, chatBodies) {
  const s = ch.setup;
  const userName = ch.id.startsWith('08') ? 'Dana' : 'Alex'; // chapter 08's recorded answers address Dana
  await api('PUT', '/api/settings', { onboarded: true, userName, workspace: ROOT, access: s.access, model: 'default', theme: 'light', providerId: 'copilot-cli' });
  const sample = (await apiJson('POST', '/api/demo/install', { pack: s.demo })).path;
  const now = Date.now() / 1000;
  for (const c of s.copy) {
    const to = path.join(sample, path.basename(c.from));
    fs.copyFileSync(path.join(REPO, c.from), to);
    fs.utimesSync(to, now - c.ageSeconds, now - c.ageSeconds);
  }
  await api('PUT', '/api/settings', { access: s.access, onboarded: s.onboarded, ...(s.onboarded ? {} : { userName: '' }) });
  if (s.ado) {
    await api('POST', '/api/connections/ado/pat', { pat: ADO_TEST_PAT });
    await api('PUT', '/api/connections/ado', ADO);
  }
  if (s.history) {
    for (const h of HISTORY) {
      const body = chatBodies.get(h.chapter);
      if (!body) throw new BuildError(`Chapter ${ch.id} needs the chat chapter ${h.chapter} sends, and it wasn't captured.`);
      const events = parseNdjson(await api('POST', '/api/chat', { ...body, conversationId: null }));
      const bad = events.find((e) => e.type === 'error');
      if (bad) throw new BuildError(missingMessage(ch.id, 'setup', body.message || '', bad.message));
      const conv = events.find((e) => e.type === 'conversation');
      if (!conv || !events.some((e) => e.type === 'done')) throw new BuildError(`Chapter ${ch.id} setup: the chat from chapter ${h.chapter} didn't finish.`);
      await api('PATCH', `/api/conversations/${conv.conversation.id}/messages/${conv.assistantMessageId}`, { feedback: h.feedback });
    }
  }
}

function missingMessage(id, where, prompt, detail) {
  const p = String(prompt).replace(/\s+/g, ' ').trim().slice(0, 160);
  const extra = detail && !/^No recording/.test(detail) ? ` (${detail})` : '';
  return `Chapter ${id}, ${where}: no recorded answer for "${p}"${extra}. Re-record it with LUMEN_RECORD (see film/make_howto.py).`;
}

// Where in the chapter a tag is, for messages: "setup", "the start", "step 3" or "after step 3" (counting from 1).
const SETUP = null;
function whereAt(tag) {
  if (tag === SETUP) return 'setup';
  if (tag < 0) return 'the start';
  return Number.isInteger(tag) ? `step ${tag + 1}` : `after step ${Math.floor(tag) + 1}`;
}

// ---------- capture ----------
// Passes a page's request on to Lumen. Playwright's request client keeps connections open and reuses them, while Node's
// server closes a connection after 5 s idle; a request sent on a connection the server is just closing fails with
// "read ECONNRESET" before Lumen sees it (the roam tab then showed "Lumen couldn't start: Failed to fetch"). So every
// request asks for its own connection ("Connection: close"), and a read that still fails is sent again. A change
// (POST, PUT, PATCH, DELETE) is never re-sent, and a request that keeps failing stops the build.
async function fetchWithRetry(route, rec, id) {
  const tries = rec.method === 'GET' ? 3 : 1;
  const headers = { ...route.request().headers(), connection: 'close' };
  for (let n = 1; ; n++) {
    try { return await route.fetch({ headers, timeout: 300000 }); } catch (e) {
      if (n >= tries) throw e;
      log(`  (${id}: ${rec.method} ${rec.path} failed, trying again: ${e.message.split('\n')[0]})`);
      await sleep(250 * n);
    }
  }
}

async function captureChapter(ch, browser, chatBodies) {
  const captures = [];
  const pending = new Set();
  let tag = SETUP; // while the chapter is set up through the API; then the tags described at the top of this file
  let failure = null;
  let rejectFailure;
  const failed = new Promise((_, reject) => { rejectFailure = reject; });
  failed.catch(() => {});
  const fail = (msg) => { if (!failure) { failure = new BuildError(msg); rejectFailure(failure); } };
  let closing = false; // set when the chapter's pages close, so requests cut off by that don't count as failures

  const onLog = (s) => {
    const m = /\[replay\] no recording for (\w+):\r?\n([\s\S]*)/.exec(s);
    if (m) fail(missingMessage(ch.id, whereAt(tag), m[2], ''));
  };
  await startServer(onLog);
  await setup(ch, chatBodies);
  if (failure) throw failure;
  tag = -0.5; // the app starting, before step 0's action

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const step = tag;
    const raw = req.postData();
    let body = null;
    if (raw) { try { body = JSON.parse(raw); } catch { body = '<binary>'; } }
    const rec = { step, method: req.method().toUpperCase(), path: url.pathname, query: url.search.replace(/^\?/, ''), body, status: 0, type: 'json', response: null };
    captures.push(rec);
    const work = (async () => {
      let res;
      try { res = await fetchWithRetry(route, rec, ch.id); } catch (e) {
        rec.failed = true;
        await route.abort().catch(() => {});
        const pageGone = (() => { try { return req.frame().page().isClosed(); } catch { return true; } })();
        if (!closing && !pageGone) fail(`Chapter ${ch.id}, ${whereAt(step)}: Lumen didn't answer ${rec.method} ${rec.path}: ${e.message.split('\n')[0]}`);
        return;
      }
      const buf = await res.body();
      rec.status = res.status();
      const ndjson = /application\/x-ndjson/i.test(res.headers()['content-type'] || '') || url.pathname === '/api/chat';
      const text = buf.toString('utf8');
      if (ndjson) {
        rec.type = 'ndjson';
        rec.response = parseNdjson(text);
        const err = rec.response.find((e) => e && e.type === 'error');
        if (err) fail(missingMessage(ch.id, whereAt(step), (body && body.message) || '', err.message));
        if (rec.method === 'POST' && url.pathname === '/api/chat' && rec.status === 200 && body && typeof body === 'object' && !chatBodies.has(ch.id.slice(0, 2))) {
          chatBodies.set(ch.id.slice(0, 2), body);
        }
      } else if (text) {
        try { rec.response = JSON.parse(text); } catch { rec.response = text; }
      }
      await route.fulfill({ response: res, body: buf }).catch(() => {});
    })();
    pending.add(work);
    work.finally(() => pending.delete(work));
  });

  const page = await context.newPage();
  track(page);
  page.on('pageerror', (e) => pageErrors.push(`${whereAt(tag)}: ${e.message}`));
  const race = (p) => Promise.race([p, failed]);

  // Roam in a second tab, so the chapter's own page keeps exactly the state the step left it in (open dialogs, a
  // half-typed message, a chosen tab). The welcome dialog can't be dismissed, so there is no roaming behind it.
  // `after`: the 0-based step just done, or -1 for the start. Returns how many pages were visited.
  async function roamAll(after) {
    if (await page.locator('#obBody').count()) return 0;
    const label = after < 0 ? 'before step 1' : `after step ${after + 1}`;
    let roamed = 0;
    const roam = await context.newPage();
    track(roam);
    roam.on('pageerror', (e) => pageErrors.push(`roam ${label}: ${e.message}`));
    let where = 'the start page';
    // The chapter page's own chat or run too: "Back to the tour" after roaming opens it again by its address, which
    // reads it from the server (the chapter page itself only ever had it in memory).
    const own = await page.evaluate(() => location.hash).catch(() => '');
    const routes = /^#\/(c|run)\/[\w-]+$/.test(own) && !ch.roam.includes(own) ? [...ch.roam, own] : ch.roam;
    try {
      await race(bootRoam(roam));
      for (const r of routes) { where = r; await race(openRoute(roam, r)); roamed++; }
    } catch (e) {
      if (failure) throw failure;
      const shot = path.join(WORK, `${ch.id}-roam-${after < 0 ? 'before-step1' : `after-step${after + 1}`}.png`);
      await roam.screenshot({ path: shot }).catch(() => {});
      throw new BuildError(`Chapter ${ch.id}, roaming to ${where} ${label}: ${e.message.split('\n')[0]}\nScreenshot: ${shot}`);
    } finally { await roam.close().catch(() => {}); }
    return roamed;
  }

  try {
    await race(page.goto(BASE_URL + '/' + ch.start));
    await race(settle(page));
    const roamedFirst = await roamAll(-1); // still -0.5: what roaming shows before step 1's action
    if (failure) throw failure;
    log(`  start            ok${roamedFirst ? `, roamed ${roamedFirst} pages` : ''}  (${captures.length} requests so far)`);
    for (const [i, step] of ch.steps.entries()) {
      // Until the action, the page is still as it was after the step before (tag (i - 1) + 0.5).
      const what = step.action ? Object.keys(step.action)[0] : 'explain';
      try { await race(performStep(page, step, { beforeAction: () => { tag = i; } })); }
      catch (e) {
        if (failure) throw failure;
        await page.screenshot({ path: path.join(WORK, `${ch.id}-step${i + 1}.png`) }).catch(() => {});
        throw new BuildError(`Chapter ${ch.id}, step ${i + 1} (${what} ${step.target}): ${e.message.split('\n')[0]}\nScreenshot: ${path.join(WORK, `${ch.id}-step${i + 1}.png`)}`);
      }
      tag = i; // an explanation step has no action, so this is where it starts
      // Searches ask the server 250 ms after the last key (Search chats, Find): give a typed value time to send its
      // request, so it is captured as this step's rather than as after it (which the step itself couldn't read).
      if (step.action && step.action.fill) await page.waitForTimeout(400);
      await race(settle(page));
      if (failure) throw failure;
      tag = i + 0.5;
      const roamed = await roamAll(i);
      if (failure) throw failure;
      log(`  step ${String(i + 1).padStart(2)}/${ch.steps.length} ${what.padEnd(7)} ok${roamed ? `, roamed ${roamed} pages` : ''}  (${captures.length} requests so far)`);
    }
    await race(settle(page));
  } finally {
    await Promise.race([Promise.allSettled([...pending]), sleep(20000)]);
    closing = true;
    await context.close().catch(() => {});
  }
  if (failure) throw failure;
  return { captures: captures.filter((c) => !c.failed && c.status), pageErrors };
}

// ---------- repeated reads ----------
// Every step's roam reads the same pages again, and most answers don't change between steps. A read is answered with the
// latest capture at or before the evaluator's step, so a step whose answers repeat the previous capture of the same
// request can be left out without changing any answer. Kept when it would matter: a step whose answers differ among
// themselves (polls replay in order), when another query of the same path was captured in between (the replayer
// falls back to any query of a path), and for paths the chapter also writes to (the replayer looks for a capture of
// that path at the evaluator's step to tell "change the values back" from "not in this demo").
function dropRepeats(captures, requestKey) {
  const written = new Set(captures.filter((c) => c.method !== 'GET').map((c) => c.path));
  const byKey = new Map();
  for (const c of captures) {
    if (c.method !== 'GET' || written.has(c.path)) continue;
    const k = requestKey(c.method, c.path, c.query, c.body);
    if (!byKey.has(k)) byKey.set(k, new Map());
    const steps = byKey.get(k);
    if (!steps.has(c.step)) steps.set(c.step, []);
    steps.get(c.step).push(c);
  }
  const otherBetween = (c, key, from, to) => captures.some((o) => o.method === c.method && o.path === c.path && o.step > from && o.step <= to
    && requestKey(o.method, o.path, o.query, o.body) !== key);
  const drop = new Set();
  for (const [key, steps] of byKey) {
    let keptSig = null, keptStep = -1;
    for (const st of [...steps.keys()].sort((a, b) => a - b)) {
      const list = steps.get(st);
      const sigs = list.map((c) => JSON.stringify([c.status, c.response]));
      const sig = sigs.every((x) => x === sigs[0]) ? sigs[0] : null;
      if (sig !== null && sig === keptSig && !otherBetween(list[0], key, keptStep, st)) { list.forEach((c) => drop.add(c)); continue; }
      keptSig = sig; keptStep = st;
    }
  }
  return captures.filter((c) => !drop.has(c));
}

// The roam tab starts the app from scratch. If the start fails ("Lumen couldn't start"), it gets one more try; a second
// failure is real and stops the build.
async function bootRoam(page) {
  for (let n = 1; ; n++) {
    if (n === 1) await page.goto(BASE_URL + '/#/'); else await page.reload();
    // home shows its greeting once the app has started; a failed start replaces the whole page with a message
    await page.waitForFunction(() => !!document.querySelector('.greeting') || !document.querySelector('#settingsBtn'), null, { timeout: 30000 }).catch(() => {});
    await settle(page);
    if (await page.locator('.greeting').count()) return;
    const shown = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (n >= 2) throw new Error(`the app didn't start in the roam tab: ${shown}`);
    log(`  (the roam tab didn't start: ${shown}; trying again)`);
  }
}

// ---------- files the evaluator can open or download ----------
function collectFiles(captures, roots, nn) {
  const lower = roots.map((r) => r.toLowerCase().replace(/[\\/]+$/, ''));
  const found = new Set();
  const visit = (v) => {
    if (typeof v === 'string') {
      const s = v.toLowerCase();
      if (/^[a-z]:[\\/]/i.test(v) && lower.some((r) => s.startsWith(r + '\\') || s.startsWith(r + '/'))) found.add(v);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  captures.forEach((c) => visit(c.response));
  const dir = path.join(SITE, 'files', nn);
  fs.rmSync(dir, { recursive: true, force: true });
  const map = {}; const copied = new Map(); const names = new Set();
  for (const file of [...found].sort()) {
    // Lumen's own bookkeeping (.lumen snapshots, .vscode kits) isn't something the evaluator opens.
    const root = lower.find((r) => file.toLowerCase().startsWith(r));
    if (file.slice(root.length).split(/[\\/]/).some((seg) => seg.startsWith('.'))) continue;
    let real; try { if (!fs.statSync(file).isFile()) continue; real = fs.realpathSync.native(file).toLowerCase(); } catch { continue; }
    if (!copied.has(real)) {
      const ext = path.extname(file), stem = path.basename(file, ext);
      let name = stem + ext;
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`;
      names.add(name.toLowerCase());
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(file, path.join(dir, name));
      copied.set(real, `files/${nn}/${name}`);
    }
    map[file] = copied.get(real); // keyed by the path exactly as the app shows it, so data-open-file values match
  }
  return map;
}

// ---------- sanitizing (parsed values only, never raw text) ----------
function sanitizePath(value, opts) {
  return value.split('/').map((seg) => {
    let dec; try { dec = decodeURIComponent(seg); } catch { return seg; }
    const clean = sanitize(dec, opts);
    return clean === dec ? seg : encodeURIComponent(clean);
  }).join('/');
}
function sanitizeQuery(query, opts) {
  if (!query) return '';
  const params = new URLSearchParams(query);
  let changed = false;
  const out = new URLSearchParams();
  for (const [k, v] of params) { const ck = sanitize(k, opts), cv = sanitize(v, opts); if (ck !== k || cv !== v) changed = true; out.append(ck, cv); }
  return changed ? out.toString() : query;
}
function sanitizeCapture(c, opts) {
  return {
    step: c.step, method: c.method, path: sanitizePath(c.path, opts), query: sanitizeQuery(c.query, opts),
    body: sanitize(c.body, opts), status: c.status, type: c.type, response: sanitize(c.response, opts),
  };
}

// ---------- site assembly ----------
function copyDir(from, to, skip = () => false) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    if (skip(src, e)) continue;
    const dest = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dest, skip);
    else { fs.mkdirSync(to, { recursive: true }); fs.copyFileSync(src, dest); }
  }
}

function assembleStatic() {
  const app = path.join(SITE, 'app');
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(app, { recursive: true });
  const pub = path.join(REPO, 'public');
  fs.writeFileSync(path.join(app, 'index.html'), rewriteAppHtml(fs.readFileSync(path.join(pub, 'index.html'), 'utf8')));
  for (const f of ['app.css', 'favicon.svg']) fs.copyFileSync(path.join(pub, f), path.join(app, f));
  copyDir(path.join(pub, 'js'), path.join(app, 'js'), (src, e) => e.isFile() && !src.endsWith('.js'));
  fs.mkdirSync(path.join(app, 'vendor'), { recursive: true });
  for (const [name, src] of Object.entries(VENDOR)) fs.copyFileSync(src, path.join(app, 'vendor', name));

  // The tour layer (tour/ minus its Node-only package.json, the capture fixtures and the landing page).
  const tour = path.join(REPO, 'tour');
  fs.rmSync(path.join(SITE, 'tour'), { recursive: true, force: true });
  const SKIP = ['package.json', 'fixtures', 'landing'].map((n) => path.join(tour, n));
  copyDir(tour, path.join(SITE, 'tour'), (src) => SKIP.includes(src));
  const missing = ['shim.js', 'guide.js', 'tour.css'].filter((f) => !fs.existsSync(path.join(tour, f)));
  if (missing.length) log(`Note: tour/${missing.join(', tour/')} not written yet; the site has no guide until they are.`);

  // The landing page sits at the site root.
  const landing = path.join(tour, 'landing');
  if (fs.existsSync(landing)) copyDir(landing, SITE);
  else log('Note: tour/landing/ not written yet; the site has no landing page until it is.');
}

// ---------- leak scan ----------
// findLeaks reads files as bytes, so it can't see inside zipped Office files (.xlsx, .docx, .dotx, .pptx, .zip). This scan
// opens them and checks each part as well.
async function zipLeaks(dir, needles) {
  const JSZip = require('jszip');
  const hits = [];
  const lower = needles.map((n) => n.toLowerCase()).filter(Boolean);
  const visit = async (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { await visit(full); continue; }
      if (!/\.(xlsx|xlsm|xltx|docx|dotx|pptx|potx|zip)$/i.test(e.name)) continue;
      let zip; try { zip = await JSZip.loadAsync(fs.readFileSync(full)); } catch { continue; }
      for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const text = Buffer.from(await entry.async('uint8array')).toString('utf8').toLowerCase();
        lower.forEach((n, i) => { if (text.includes(n)) hits.push(`${path.relative(dir, full).split(path.sep).join('/')} [${name}]: ${needles.filter(Boolean)[i]}`); });
      }
    }
  };
  await visit(dir);
  return hits;
}

function dirSize(d) {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size;
  return n;
}

// ---------- main ----------
async function main() {
  if (process.platform !== 'win32') {
    throw new BuildError('The tour build runs on Windows only: the recorded answers name Windows paths, and replay matches each prompt exactly.');
  }
  const ci = process.argv.indexOf('--chapter');
  const only = ci > 0 ? String(process.argv[ci + 1] || '').padStart(2, '0') : null;
  if (ci > 0 && !/^\d{2}/.test(only || '')) throw new BuildError('Usage: node scripts/build-tour.js [--chapter NN]');

  const { validateChapter } = await import(pathToFileURL(path.join(REPO, 'tour', 'lib', 'chapters.js')).href);
  const { requestKey } = await import(pathToFileURL(path.join(REPO, 'tour', 'lib', 'replayer.js')).href);
  const chDir = path.join(REPO, 'tour', 'chapters');
  const index = JSON.parse(fs.readFileSync(path.join(chDir, 'index.json'), 'utf8')).chapters;
  const chapters = index.map((e) => JSON.parse(fs.readFileSync(path.join(chDir, e.file), 'utf8')));
  for (const ch of chapters) {
    const errors = validateChapter(ch);
    if (errors.length) throw new BuildError(`tour/chapters/${ch.id}.json is not valid:\n  ${errors.join('\n  ')}`);
  }
  let selected = only ? chapters.filter((c) => c.id.startsWith(only)) : chapters;
  if (only && !selected.length) throw new BuildError(`No chapter ${only} in tour/chapters/index.json.`);
  if (selected.some((c) => c.setup.history)) {
    const need = HISTORY.map((h) => h.chapter).filter((nn) => !selected.some((c) => c.id.startsWith(nn)));
    if (need.length) {
      log(`Chapter ${only} needs the chats from chapters ${need.join(', ')}, so those are captured first.`);
      selected = chapters.filter((c) => selected.includes(c) || need.some((nn) => c.id.startsWith(nn)));
    }
  }

  if (await portInUse()) throw new BuildError(`Port ${PORT} is already in use. Stop whatever is running there and try again.`);
  fs.mkdirSync(WORK, { recursive: true });
  const merged = mergeRecordings({ sources: RECORDINGS.map((f) => path.join(REPO, f)), targetRoot: ROOT, outFile: RECORDING });
  log(`Merged film recordings: ${merged.runs} replies, ${merged.completes} titles.`);
  fs.mkdirSync(ROOT, { recursive: true });
  fs.mkdirSync(DATA, { recursive: true });
  const roots = [...pathForms(ROOT), ...pathForms(DATA)];
  const repoRoots = pathForms(path.resolve(REPO));
  const osUser = os.userInfo().username;
  const opts = { root: [...roots, ...repoRoots.map((p) => ({ path: p, to: INSTALL_ROOT }))], osUser };

  if (!only) fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(path.join(SITE, 'data'), { recursive: true });
  assembleStatic();

  const { chromium } = require('@playwright/test');
  state.browser = await chromium.launch({ channel: 'msedge', headless: true });
  const chatBodies = new Map();
  const summary = [];
  for (const ch of selected) {
    const nn = ch.id.slice(0, 2);
    log(`\nChapter ${ch.id}: ${ch.title}`);
    let result;
    try { result = await captureChapter(ch, state.browser, chatBodies); }
    finally { await stopServer(); }
    // The files are copied before the next chapter's fresh start removes them.
    const rawFiles = collectFiles(result.captures, roots, nn);
    const files = Object.fromEntries(Object.entries(rawFiles).map(([k, v]) => [sanitize(k, opts), v]));
    const data = { chapter: Number(nn), captures: dropRepeats(result.captures.map((c) => sanitizeCapture(c, opts)), requestKey), files };
    fs.writeFileSync(path.join(SITE, 'data', `chapter-${nn}.json`), JSON.stringify(data));
    summary.push({ nn, id: ch.id, captures: data.captures.length, requests: result.captures.length, files: Object.keys(files).length });
    for (const e of result.pageErrors) log(`  page error: ${e}`);
    log(`  saved site/data/chapter-${nn}.json: ${data.captures.length} captures (${result.captures.length - data.captures.length} repeated reads left out), ${Object.keys(files).length} files`);
  }
  await state.browser.close();
  state.browser = null;

  const needles = [...new Set([osUser, ...pathForms(os.tmpdir()), ...roots, ...repoRoots].flatMap((n) => [n, n.replace(/\\/g, '\\\\'), n.replace(/\\/g, '/')]))];
  // The landing page links to the public repository, whose address contains the owner's name.
  const leaks = [...findLeaks(SITE, needles, { allow: ['github.com/dtomyn', 'dtomyn.github.io'] }), ...(await zipLeaks(SITE, needles))];
  if (leaks.length) throw new BuildError(`The site still names this computer's user or folders:\n  ${[...new Set(leaks)].join('\n  ')}`);

  log('\nChapter                         requests  captures  files');
  for (const s of summary) log(`${s.id.padEnd(32)}${String(s.requests).padStart(8)}${String(s.captures).padStart(10)}${String(s.files).padStart(7)}`);
  log(`\nsite/ is ${(dirSize(SITE) / 1024 / 1024).toFixed(2)} MB. No leaks found (zipped Office files checked inside too).`);
}

async function cleanup() {
  await stopServer().catch(() => {});
  if (state.browser) await state.browser.close().catch(() => {});
}
process.on('SIGINT', () => { cleanup().finally(() => process.exit(130)); });
process.on('exit', () => { if (state.server && state.server.exitCode === null) state.server.kill(); });

main().then(cleanup, async (e) => {
  await cleanup();
  console.error(`\n${e instanceof BuildError ? e.message : e.stack || e}`);
  process.exit(1);
});
