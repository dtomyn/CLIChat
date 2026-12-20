// Lumen front-end: Video briefings (plan 30). The player (#/briefing?workspace=…&file=…/briefing.json) draws the slides
// as HTML in a 16:9 frame with the deck's colours, plays each slide's narration in turn and shows the caption line
// below; Sources lists where the facts come from. A briefing deck's file card gets Play here and Make a video (MP4),
// which PowerPoint makes in the background (lib/server/routes/briefings.js).
import { $, $$, api, baseName, esc, toast } from './utils.js';
import { S } from './state.js';
import { go, setNav } from './router.js';
import { icon } from './icons.js';

const GAP = 0.8; // the pause after each slide's narration, as in the deck and its captions (tools/briefing/captions.js)
const POLL_MS = 3000;
const NO_NARRATION = 'This briefing has no narration.';
const MOVES_ON = 'The slides move on by themselves.';
// Why there is no narration: the warning saved with the briefing (no speech on this computer, no French voice, a voice
// that isn't installed), else the plain note.
const noNarrationNote = (b) => `${typeof b.warning === 'string' && b.warning.trim() ? b.warning.trim() : NO_NARRATION} ${MOVES_ON}`;
const AUDIENCE = { executive: 'For executives', team: 'For the team' };

// ---------------------------------------------------------------- player
// The briefing playing now, and where it is.
const P = { b: null, ws: '', dir: '', i: 0, playing: false, ended: false, audio: null, timer: null, at: 0, startedAt: 0, sources: false, bound: false };

const sentences = (text) => String(text ?? '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const words = (s) => Math.max(1, String(s).split(/\s+/).filter(Boolean).length);
// A slide's length: its `seconds`, else estimated from the spoken words at about 150 a minute (at least 2 s), as
// tools/briefing/captions.js slideSeconds does.
const seconds = (s) => {
  if (Number(s?.seconds) > 0) return Number(s.seconds);
  const n = String(s?.say ?? '').split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
  return Math.max(2, n / 2.5);
};
// The caption at `t` seconds into slide `s`: its written narration shared over the slide by word count, as the captions file does.
function captionAt(s, t) {
  const lines = sentences(s?.text).length ? sentences(s.text) : (s?.bullets || []).flatMap((b) => sentences(b.text));
  if (!lines.length) return '';
  const total = lines.reduce((n, l) => n + words(l), 0), len = seconds(s);
  let end = 0;
  for (const l of lines) { end += len * (words(l) / total); if (t < end) return l; }
  return lines[lines.length - 1];
}
const audioUrl = (s) => `/api/briefings/audio?workspace=${encodeURIComponent(P.ws)}&file=${encodeURIComponent(`${P.dir}/${s.audio}`)}`;

async function renderBriefing(params) {
  stop();
  S.view = 'briefing'; setNav('briefing');
  bindKeys();
  const ws = params.get('workspace') || S.settings?.workspace || '', file = params.get('file') || '';
  $('#view').innerHTML = '<div class="page"><div class="page-inner briefing-page"><div class="empty"><span class="spinner" style="width:18px;height:18px"></span> Opening the briefing…</div></div></div>';
  let r;
  try { r = await api(`/api/briefings?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent(file)}`); }
  catch (e) {
    if (S.view !== 'briefing') return;
    $('#view').innerHTML = `<div class="page"><div class="page-inner briefing-page"><div class="page-head"><div><h1>Briefing</h1><p>${esc(e.message)}</p></div></div></div></div>`;
    return;
  }
  if (S.view !== 'briefing') return;
  Object.assign(P, { b: r.briefing, ws: r.workspace, dir: r.file.replace(/[\\/][^\\/]*$/, ''), i: 0, playing: false, ended: false, at: 0, sources: false });
  draw();
}

function slideHTML(s) {
  const bullets = (s.bullets || []).filter((x) => x.text && x.text !== s.title);
  if (s.layout === 'title') return `<div class="briefing-slide is-title"><h2>${esc(s.title)}</h2>${bullets.map((x) => `<p>${esc(x.text)}</p>`).join('')}</div>`;
  return `<div class="briefing-slide"><h2>${esc(s.title)}</h2><ul>${bullets.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul></div>`;
}

function sourcesHTML() {
  const b = P.b;
  const files = (b.sources || []).map((src) => `<li><b>${esc(baseName(src.file || ''))}</b>${src.kind ? ` <span class="muted">${esc(src.kind)}</span>` : ''}</li>`).join('');
  const refs = (b.slides || []).map((s) => {
    const cited = (s.bullets || []).filter((x) => x.source?.ref);
    return cited.length ? `<h4>${esc(s.title)}</h4><ul>${cited.map((x) => `<li><span class="briefing-ref">${esc(x.source.ref)}</span> ${esc(x.text)}</li>`).join('')}</ul>` : '';
  }).join('');
  return `<h3>Sources</h3>${files ? `<ul class="briefing-files">${files}</ul>` : '<p class="muted">No source files are recorded.</p>'}${refs}`;
}

function draw() {
  const b = P.b;
  const onboarding = b.kind === 'onboarding'; // the ten-minute version (plan 31): its date is when it was made
  const sub = [onboarding ? `Ten-minute version${b.roleName ? ` for ${b.roleName}` : ''}` : AUDIENCE[b.audience] || (b.kind === 'decisions' ? 'Decisions' : ''),
    b.statusDate ? `${onboarding ? 'made' : 'status at'} ${b.statusDate}` : '', `${b.slides.length} slides`].filter(Boolean).join(' · ');
  $('#view').innerHTML = `<div class="page"><div class="page-inner briefing-page">
    <div class="page-head"><div><h1>${esc(b.project || 'Briefing')}</h1><p>${esc(sub)}</p></div>
      <div class="briefing-head-actions"><button class="btn soft sm" data-brief="sources" aria-expanded="${P.sources}">${icon('book')}Sources</button></div></div>
    ${b.narration ? '' : `<p class="briefing-note">${icon('alert')}<span>${esc(noNarrationNote(b))}</span></p>`}
    <div class="briefing-stage">
      <div class="briefing-frame" id="briefingFrame"></div>
      <aside class="briefing-sources" ${P.sources ? '' : 'hidden'}>${sourcesHTML()}</aside>
    </div>
    <p class="briefing-caption" aria-live="polite"></p>
    <div class="briefing-controls">
      <button class="btn soft sm" data-brief="prev" aria-label="Previous slide" title="Previous slide (Left arrow)">${icon('chevron')}</button>
      <button class="btn primary sm" data-brief="play" id="briefingPlay"></button>
      <button class="btn soft sm" data-brief="next" aria-label="Next slide" title="Next slide (Right arrow)">${icon('right')}</button>
      <span class="briefing-count muted" id="briefingCount"></span>
    </div>
  </div></div>`;
  $('#view').onclick = (e) => {
    const t = e.target.closest('[data-brief]');
    if (!t) return;
    const what = t.dataset.brief;
    if (what === 'play') toggle();
    else if (what === 'next') move(1);
    else if (what === 'prev') move(-1);
    else if (what === 'sources') { P.sources = !P.sources; $('.briefing-sources').hidden = !P.sources; t.setAttribute('aria-expanded', String(P.sources)); }
  };
  showSlide();
}

// The current slide, its caption at P.at, the count and the Play button.
function showSlide() {
  const s = P.b.slides[P.i];
  if (!s || !$('#briefingFrame')) return;
  $('#briefingFrame').innerHTML = slideHTML(s);
  $('#briefingCount').textContent = `Slide ${P.i + 1} of ${P.b.slides.length}`;
  showCaption();
  showPlay();
}
const showCaption = () => { const c = $('.briefing-caption'); if (c) c.textContent = captionAt(P.b.slides[P.i], P.at); };
const showPlay = () => { const btn = $('#briefingPlay'); if (btn) btn.innerHTML = P.playing ? `${icon('stop')}Pause` : `${icon('play')}${P.ended ? 'Play again' : 'Play'}`; };

// Stop whatever is playing (audio or the slide timer), keeping the place.
function halt() {
  if (P.audio) { P.audio.onended = P.audio.ontimeupdate = P.audio.onerror = null; P.audio.pause(); }
  clearInterval(P.timer); clearTimeout(P.timer);
  P.timer = null;
}
function stop() { halt(); P.audio = null; P.playing = false; }

function toggle() {
  if (P.playing) {
    if (!P.audio) P.at += (Date.now() - P.startedAt) / 1000;
    halt(); P.playing = false; showPlay(); return;
  }
  if (P.ended) { P.i = 0; P.at = 0; P.ended = false; P.audio = null; showSlide(); }
  P.playing = true; showPlay();
  play();
}

function move(step) {
  const i = Math.min(P.b.slides.length - 1, Math.max(0, P.i + step));
  if (i === P.i) return;
  halt(); P.audio = null;
  Object.assign(P, { i, at: 0, ended: false });
  showSlide();
  if (P.playing) play();
}

// Play the current slide from P.at: its narration when there is any, otherwise its timing; then the next slide.
function play() {
  const s = P.b?.slides?.[P.i];
  if (!s) { Object.assign(P, { playing: false }); showPlay(); return; }
  if (P.b.narration && s.audio) {
    if (P.audio?.ended) return advance();
    if (!P.audio) P.audio = new Audio(audioUrl(s));
    const a = P.audio;
    a.ontimeupdate = () => { P.at = a.currentTime; showCaption(); };
    a.onended = () => { P.timer = setTimeout(advance, GAP * 1000); };
    a.onerror = () => { if (P.audio === a) { P.audio = null; timed(); } }; // narration that can't be played: the slide keeps its timing
    a.play().catch((e) => { if (e?.name !== 'AbortError' && P.audio === a) { P.audio = null; timed(); } });
    return;
  }
  timed();
}
function timed() {
  const s = P.b.slides[P.i], from = P.at;
  P.startedAt = Date.now();
  P.timer = setInterval(() => {
    const t = from + (Date.now() - P.startedAt) / 1000;
    if (t >= seconds(s) + GAP) { clearInterval(P.timer); P.timer = null; P.at = from; advance(); return; }
    const c = $('.briefing-caption'); if (c) c.textContent = captionAt(s, t);
  }, 200);
}
function advance() {
  halt(); P.audio = null;
  if (P.i >= P.b.slides.length - 1) { Object.assign(P, { playing: false, ended: true }); showPlay(); return; }
  Object.assign(P, { i: P.i + 1, at: 0 });
  showSlide();
  if (P.playing) play();
}

// Arrow keys and Space on the player; leaving the page stops the narration. Bound once, on first use.
function bindKeys() {
  if (P.bound) return;
  P.bound = true;
  document.addEventListener('keydown', (e) => {
    if (S.view !== 'briefing' || !P.b || $('#modalRoot')?.children.length || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
    else if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); toggle(); }
  });
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/briefing')) stop(); });
}

// ---------------------------------------------------------------- file card
// What the server said about each .pptx file card: { info, pending }; info is GET /api/briefings/video's answer.
// Asked again when a card is drawn after FRESH_MS (a new message, another visit), so a video made or replaced since,
// or a deck made again, shows as it is now; drawings close together share one answer.
const FRESH_MS = 2000;
const cards = new Map();
const cardKey = (ws, f) => `${ws}\n${f}`;

/** Extra buttons under a .pptx file card when it is a briefing deck (worked out by the server: a briefing.json beside it). */
function briefingCardHTML(f, ws) {
  if (!/\.pptx$/i.test(f)) return '';
  const key = cardKey(ws, f);
  let c = cards.get(key);
  if (!c) { c = { info: null, pending: false, at: 0 }; cards.set(key, c); }
  const running = c.info?.state === 'running';
  if (!c.pending && (!c.info || running || Date.now() - c.at > FRESH_MS)) {
    c.pending = true;
    setTimeout(() => refresh(ws, f), running ? POLL_MS : 0);
  }
  return `<div class="briefing-card" data-briefing-ws="${esc(ws)}" data-briefing-file="${esc(f)}"${c.info?.briefing ? '' : ' hidden'}>${c.info?.briefing ? cardInner(c.info, f) : ''}</div>`;
}

function cardInner(info, f) {
  const play = `<button class="btn soft sm" data-briefing-play="${esc(info.briefing)}">${icon('play')}Play here</button>`;
  if (info.state === 'running') {
    return `${play}<div class="briefing-progress" role="progressbar" aria-label="Making the video"${typeof info.percent === 'number' ? ` aria-valuenow="${Math.round(info.percent)}" aria-valuemin="0" aria-valuemax="100"` : ''}><span${typeof info.percent === 'number' ? ` style="width:${Math.max(0, Math.min(100, info.percent))}%"` : ' class="indeterminate"'}></span></div><small class="muted">Making the video. This takes a few minutes.</small>`;
  }
  if (info.state === 'done' && info.mp4) {
    return `${play}<button class="file-card" data-open-file="${esc(info.mp4)}" title="Open ${esc(info.mp4)}"><span class="file-icon">mp4</span><span class="file-info"><b>${esc(baseName(info.mp4))}</b><small>Video of this briefing · Click to open</small></span></button>`;
  }
  const stale = info.stale ? '<small class="briefing-error">The video is from an earlier version of this briefing. Make a new one.</small>' : '';
  const make = info.powerpoint
    ? `<button class="btn soft sm" data-briefing-video="${esc(f)}" title="PowerPoint makes the MP4 in the background. It takes a few minutes.">${icon('play')}Make a video (MP4)</button>`
    : `<button class="btn soft sm" data-briefing-video="${esc(f)}" disabled title="Making an MP4 needs PowerPoint on this computer. The briefing deck still plays as a self-running slide show.">Needs PowerPoint for a video</button>`;
  return `${play}${make}${info.state === 'failed' && info.error ? `<small class="briefing-error">${esc(info.error)}</small>` : stale}`;
}

// Ask the server again, redraw the card wherever it is shown, and keep asking every 3 seconds while the MP4 is made.
// A failed ask keeps what was known and tries again at the next poll (or the next drawing of the card).
async function refresh(ws, f) {
  const c = cards.get(cardKey(ws, f));
  try { c.info = await api(`/api/briefings/video?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent(f)}`); c.at = Date.now(); }
  catch { /* keep c.info */ }
  c.pending = false;
  if (!c.info) return;
  const shown = $$('.briefing-card').filter((el) => el.dataset.briefingWs === ws && el.dataset.briefingFile === f);
  for (const el of shown) { el.hidden = !c.info.briefing; el.innerHTML = c.info.briefing ? cardInner(c.info, f) : ''; }
  if (c.info.state === 'running' && shown.length) { c.pending = true; setTimeout(() => refresh(ws, f), POLL_MS); }
}

/** A click on a briefing card's button (from chatClicks). */
async function briefingClick(t) {
  const card = t.closest('.briefing-card');
  const ws = card?.dataset.briefingWs || '';
  if (t.dataset.briefingPlay) return go(`briefing?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent(t.dataset.briefingPlay)}`);
  if (t.dataset.briefingVideo) {
    const f = t.dataset.briefingVideo;
    t.disabled = true;
    try {
      await api('/api/briefings/video', { method: 'POST', body: { workspace: ws, file: f } });
    } catch (e) { toast(e.message, 'alert'); }
    const c = cards.get(cardKey(ws, f));
    if (c && !c.pending) { c.pending = true; refresh(ws, f); }
  }
}

export { briefingCardHTML, briefingClick, renderBriefing };
