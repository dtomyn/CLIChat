// The in-browser stand-in for Lumen's server. Loaded as a module just before js/main.js (scripts/tour/sanitize.js
// rewriteAppHtml), it wraps window.fetch so every /api/ request is answered from the responses captured for this
// chapter (site/data/chapter-NN.json, see scripts/build-tour.js), or with a gentle "not in this demo" note. Everything
// else (fonts, the chapter files) goes to the real network. It then starts the guide (guide.js).
//
// The page is app/?chapter=NN, NN being the chapter's two-digit position in tour/chapters/index.json.
import { createReplayer, NOTES } from './lib/replayer.js';
import { paceStream } from './lib/pace.js';
import { startGuide } from './guide.js';

const HOME = '../index.html';
const realFetch = window.fetch.bind(window);
const param = new URLSearchParams(location.search).get('chapter') || '';
const notes = [];
let guide = null;
let replayer = null;
let data = null;
let shownOnComputer = false;

// The guide counts steps from 1, the captures from 0, so the step being done is progress() - 1. Until its action has
// happened, reads are answered as the app was before it: half a step back (tour/lib/replayer.js explains the tags).
const stepBeingDone = () => (guide ? guide.progress() - 1 : 0);
const captureStep = () => (guide ? stepBeingDone() - (guide.actionSeen() ? 0 : 0.5) : -0.5);

const lumenTour = {
  chapter: param,
  id: null,
  notes, // every note shown: { note, path }, so tests can check that following the guide never shows NOT_IN_DEMO
  progress: () => (guide ? guide.progress() : 1),
  ready: null,
  guide: () => guide,
};
window.lumenTour = lumenTour;

function leave() {
  location.replace(HOME);
  return new Promise(() => {}); // the page is going away; nothing should answer meanwhile
}

// A reload, or coming back with the browser's Back button, starts the chapter again from step 1.
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

async function getJson(url) {
  const res = await realFetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

const ready = /^\d\d$/.test(param) ? (async () => {
  const index = await getJson('../tour/chapters/index.json');
  const position = Number(param);
  const entry = index.chapters[position - 1];
  if (!entry) return leave();
  const [chapter, captured] = await Promise.all([
    getJson(`../tour/chapters/${encodeURIComponent(entry.file)}`),
    getJson(`../data/chapter-${param}.json`),
  ]);
  data = captured;
  replayer = createReplayer(data);
  replayer.reset();
  lumenTour.id = chapter.id;
  // Every chapter starts at home ("#/", which validateChapter in tour/lib/chapters.js requires): the app has already
  // routed by now, so another start page couldn't be set from here.
  const next = index.chapters[position];
  guide = startGuide(chapter, {
    position,
    total: index.chapters.length,
    nextHref: next ? `?chapter=${String(position + 1).padStart(2, '0')}` : null,
  });
  return { chapter, data };
})() : leave();
ready.catch((e) => console.warn('Lumen tour could not load this chapter:', e));
lumenTour.ready = ready;

// ---------- answers ----------
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function jsonResponse(body, status = 200) {
  const empty = status === 204 || status === 205 || status === 304;
  const text = empty || body === null || body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers: JSON_HEADERS });
}

function noteResponse(name, path) {
  notes.push({ note: name, path });
  guide?.showNote(name);
  return jsonResponse({ error: NOTES[name], tourNote: name }, 409);
}

// Wraps a paced reply so the guide knows when it ends, and so the app's Stop (an aborted request) ends it.
function trackedStream(events, signal) {
  const reader = paceStream(events).getReader();
  let ended = false;
  const end = () => { if (!ended) { ended = true; guide?.replyEnded(); } };
  guide?.replyServed();
  return new ReadableStream({
    start(controller) {
      if (!signal) return;
      const abort = () => {
        end();
        reader.cancel().catch(() => {});
        try { controller.error(new DOMException('The reply was stopped.', 'AbortError')); } catch { /* already closed */ }
      };
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) { end(); controller.close(); } else controller.enqueue(value);
      } catch (e) {
        end();
        try { controller.error(e); } catch { /* already errored */ }
      }
    },
    cancel(reason) { end(); return reader.cancel(reason); },
  });
}

function download(rel) {
  const a = document.createElement('a');
  a.href = '../' + rel.split('/').map(encodeURIComponent).join('/');
  a.download = rel.split('/').pop();
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

async function answer({ method, path, search, body, signal }) {
  await ready;
  // A file upload can't be replayed: the note answers it without looking at the captures.
  if (body !== null && typeof body !== 'string') return noteResponse('NOT_IN_DEMO', path);
  if (method === 'POST' && path === '/api/upload') return noteResponse('NOT_IN_DEMO', path);
  if (method === 'POST' && path === '/api/folder/open') {
    const target = parseJson(body)?.path;
    const file = target && data.files ? data.files[target] : null;
    if (!file) return noteResponse('NOT_IN_DEMO', path);
    download(file);
    if (!shownOnComputer) {
      shownOnComputer = true;
      notes.push({ note: 'ON_YOUR_COMPUTER', path });
      guide?.showNote('ON_YOUR_COMPUTER');
    }
    return jsonResponse({ ok: true });
  }
  if (method === 'POST' && /^\/api\/chat\/[^/]+\/stop$/.test(path)) return jsonResponse({ ok: true });
  // One reply at a time, as in the app: a second send while a reply streams never uses up a capture.
  if (method === 'POST' && path === '/api/chat' && guide && guide.repliesOpen() > 0) return noteResponse('SUGGESTED_ONLY', path);

  const at = captureStep();
  const a = replayer.answer({ method, url: path + search, body }, at);
  if (a.kind === 'note') return noteResponse(a.note, path);
  // A change answered from the step's own captures is that step's action, however it was done (Enter instead of a
  // click on Send): from now on reads show the app after it.
  if (method !== 'GET' && a.step === Math.ceil(at)) guide?.changeAnswered();
  if (a.kind === 'ndjson') {
    return new Response(trackedStream(a.events || [], signal), { status: a.status, headers: { 'Content-Type': 'application/x-ndjson' } });
  }
  return jsonResponse(a.body, a.status);
}

function bodyOf(b) {
  if (b === null || b === undefined) return null;
  if (typeof b === 'string') return b;
  if (b instanceof URLSearchParams) return b.toString();
  return b; // a Blob, FormData or buffer: an upload
}

window.fetch = async function tourFetch(input, init) {
  const req = input instanceof Request ? input : null;
  let url;
  try { url = new URL(req ? req.url : String(input), location.href); } catch { return realFetch(input, init); }
  const at = url.origin === location.origin ? url.pathname.indexOf('/api/') : -1;
  if (at < 0) return realFetch(input, init); // fonts, the chapter files, other sites
  const method = String(init?.method || req?.method || 'GET').toUpperCase();
  let body = init && 'body' in init ? bodyOf(init.body) : null;
  if (body === null && req && req.body && method !== 'GET' && method !== 'HEAD') body = await req.clone().text();
  return answer({ method, path: url.pathname.slice(at), search: url.search, body, signal: init?.signal || req?.signal || null });
};
