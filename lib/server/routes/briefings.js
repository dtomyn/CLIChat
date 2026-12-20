// Lumen server: Video briefings (plan 30). The player reads a briefing (briefing.json) and its narration (audio/NN.wav),
// confined to the project folder; the file card makes the MP4 with PowerPoint as a background job held in memory. One
// MP4 is made at a time across all decks (two would share one PowerPoint); the others wait and show as running. A
// finished MP4 next to the deck counts as done, unless the deck was made again after it.
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream');
const { resolveWorkspace, workspaceFile, writableFile } = require('../workspace');
const { json, send } = require('../http-util');
const video = require('../../../tools/briefing/video'); // called as video.x so tests can stand in for PowerPoint
const voiceTools = require('../../../tools/briefing/voice'); // called as voiceTools.x so tests can stand in for Windows speech
const { DEFAULT_SAY } = require('../../../tools/briefing/say');
const narrator = require('../../../tools/briefing/narrator'); // called as narrator.x so tests can stand in for the download
const store = require('../../store');

const NEEDS_POWERPOINT = 'Making a video needs PowerPoint on this computer. The briefing deck still plays as a self-running slide show.';
// PowerPoint's own error text (HRESULTs, PowerShell's CLIXML) is logged, never shown.
const VIDEO_FAILED = "PowerPoint couldn't make the video. Try again, or open the briefing deck and use File > Export.";

// MP4 jobs by deck: { state: 'running'|'done'|'failed', percent?, mp4?, error?, deckMtime? (the deck's when PowerPoint
// started on it) }. A job waiting its turn is 'running' too.
const jobs = new Map();
let queue = Promise.resolve(); // the MP4s still to make, one after another
const keyOf = (file) => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));
const mp4Of = (deck) => path.join(path.dirname(deck), `${path.basename(deck, path.extname(deck))}.mp4`);
// The briefing.json beside a deck, or null when the deck isn't a briefing.
const briefingOf = (deck, ws) => { const j = path.join(path.dirname(deck), 'briefing.json'); return workspaceFile(j, ws) ? j : null; };

// A deck the request names: a .pptx file in the project folder, as an absolute path; null otherwise.
function deckFile(file, ws) {
  if (!/\.pptx$/i.test(String(file || '')) || !workspaceFile(file, ws)) return null;
  return path.resolve(ws, file);
}

// Narration only: a .wav in an "audio" folder under a "Briefings" folder, inside the project folder (links followed).
function audioFile(file, ws) {
  if (!/\.wav$/i.test(String(file || '')) || !workspaceFile(file, ws)) return null;
  const real = fs.realpathSync(path.resolve(ws, file));
  const parts = path.relative(fs.realpathSync(ws), real).split(path.sep);
  const briefings = parts.findIndex((p) => p.toLowerCase() === 'briefings');
  return briefings >= 0 && briefings <= parts.length - 3 && parts[parts.length - 2].toLowerCase() === 'audio' ? real : null;
}

function videoState(deck, ws) {
  const job = jobs.get(keyOf(deck));
  if (job?.state === 'running') return { state: 'running', ...(typeof job.percent === 'number' ? { percent: job.percent } : {}) };
  if (job?.state === 'failed') return { state: 'failed', error: job.error };
  const mp4 = mp4Of(deck);
  if (!workspaceFile(mp4, ws)) return { state: 'none' };
  // The deck made again while (or after) PowerPoint worked on it: the video shows the earlier version.
  if (job?.state === 'done' && job.deckMtime != null && fs.statSync(deck).mtimeMs !== job.deckMtime) return { state: 'none', stale: true };
  // A video older than the deck shows an earlier version of the briefing (made again since, perhaps with corrected
  // figures): it isn't offered as this briefing's video.
  return fs.statSync(mp4).mtimeMs >= fs.statSync(deck).mtimeMs ? { state: 'done', mp4 } : { state: 'none', stale: true };
}

function startVideo(deck) {
  const job = { state: 'running' };
  jobs.set(keyOf(deck), job);
  queue = queue.then(() => makeOne(deck, job)); // makeOne never rejects, so the queue keeps going
}

function makeOne(deck, job) {
  return Promise.resolve()
    .then(() => {
      job.deckMtime = fs.statSync(deck).mtimeMs;
      return video.makeVideo(deck, { onProgress: (s) => { if (typeof s?.percent === 'number') job.percent = s.percent; } });
    })
    .then(({ mp4 }) => Object.assign(job, { state: 'done', mp4 }))
    .catch((e) => {
      console.error(`Lumen couldn't make a video of ${deck}: ${e?.message || e}`);
      Object.assign(job, { state: 'failed', error: VIDEO_FAILED });
    });
}

// The Lumen narrator's one download (Settings > Video briefings > Get the Lumen narrator), held in memory:
// { state: 'downloading'|'failed', percent?, error? }. Once the files are in place it reads as 'ready'.
let fetching = null;
const NARRATOR_FAILED = "Lumen couldn't download the narrator voice. Check the internet connection and try again.";

function narratorState() {
  const base = { name: narrator.NAME, size: narrator.TOTAL };
  if (fetching?.state === 'downloading') return { ...base, state: 'downloading', percent: fetching.percent || 0 };
  if (narrator.installed(store.DATA)) return { ...base, state: 'ready' };
  if (fetching?.state === 'failed') return { ...base, state: 'failed', error: fetching.error };
  return { ...base, state: 'none' };
}

function startNarratorDownload() {
  const job = { state: 'downloading', percent: 0 };
  fetching = job;
  Promise.resolve()
    .then(() => narrator.download(store.DATA, { onProgress: ({ bytes, total }) => { job.percent = Math.floor((bytes / total) * 100); } }))
    .then(() => { if (fetching === job) fetching = null; })
    .catch((e) => {
      console.error(`Lumen couldn't download the narrator voice: ${e?.message || e}`);
      Object.assign(job, { state: 'failed', error: NARRATOR_FAILED });
    });
}

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, m }) {
  if (resource !== 'briefings' || action) return;
  if (rid === 'video' && m === 'POST') {
    const body = await json(req);
    const ws = await resolveWorkspace(body.workspace);
    const deck = deckFile(body.file, ws);
    if (!deck || !briefingOf(deck, ws)) return send(res, 404, { error: 'That briefing deck isn\'t in your project folder.' });
    const job = jobs.get(keyOf(deck));
    if (job?.state === 'running') return send(res, 200, { state: 'running' }); // already made or waiting its turn
    if (!video.hasPowerPoint()) return send(res, 409, { state: 'none', error: NEEDS_POWERPOINT });
    if (!writableFile(mp4Of(deck), ws)) return send(res, 400, { error: 'Lumen can\'t save a video next to this deck.' });
    startVideo(deck);
    return send(res, 200, { state: 'running' });
  }
  if (rid === 'narrator' && m === 'POST') {
    if (fetching?.state !== 'downloading' && !narrator.installed(store.DATA)) startNarratorDownload();
    return send(res, 200, narratorState());
  }
  if (m !== 'GET') return;
  if (rid === 'narrator') return send(res, 200, narratorState());
  // For Settings > Video briefings: the voices installed in Windows ([] when speech isn't available), the Lumen narrator
  // (whether it is downloaded) and the words Lumen already knows how to say, which the person's own list adds to or changes.
  if (rid === 'voices') {
    const voices = (await voiceTools.listVoices()).filter((v) => v && typeof v.name === 'string' && v.name)
      .map((v) => ({ name: v.name, culture: String(v.culture || ''), gender: String(v.gender || '') }));
    return send(res, 200, { voices, narrator: narratorState(), builtIn: DEFAULT_SAY });
  }
  const ws = await resolveWorkspace(url.searchParams.get('workspace'));
  const file = url.searchParams.get('file');
  if (!rid) {
    if (path.basename(String(file || '')).toLowerCase() !== 'briefing.json' || !workspaceFile(file, ws)) return send(res, 404, { error: 'That briefing isn\'t in your project folder.' });
    const abs = path.resolve(ws, file);
    let b;
    try { b = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { b = null; }
    if (!b || b.schemaVersion !== 1 || !Array.isArray(b.slides)) return send(res, 400, { error: 'This file isn\'t a briefing Lumen can play.' });
    if (!b.slides.length) return send(res, 400, { error: 'This briefing has no slides to play.' });
    return send(res, 200, { workspace: ws, file: abs, briefing: { ...b, narration: b.narration !== false } }); // older files lack "narration"
  }
  if (rid === 'audio') {
    const audio = audioFile(file, ws);
    if (!audio) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': fs.statSync(audio).size, 'Cache-Control': 'no-cache' });
    if (!res.destroyed) pipeline(fs.createReadStream(audio), res, () => {});
    return;
  }
  if (rid === 'video') {
    const deck = deckFile(file, ws);
    if (!deck) return send(res, 404, { error: 'That deck isn\'t in your project folder.' });
    const briefing = briefingOf(deck, ws);
    if (!briefing) return send(res, 200, { state: 'none', briefing: null });
    return send(res, 200, { ...videoState(deck, ws), briefing, powerpoint: video.hasPowerPoint() });
  }
};
