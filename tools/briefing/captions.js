'use strict';
// Captions for a briefing (plan 30): one cue per sentence of the slide's written narration (`text`, never the spoken `say`; bullets only if a slide has no `text`).
// A slide's `seconds` is shared across its sentences by word count; cues run back to back, with a gap after each slide
// that matches the pause the narrated deck leaves before it moves on.

const GAP = 0.8;

const WORDS_PER_SECOND = 150 / 60;
const MIN_SECONDS = 2;

/** A slide's length: its `seconds` when set, otherwise estimated from the spoken words at about 150 words a minute (at least 2 s). */
function slideSeconds(slide) {
  const n = Number(slide?.seconds);
  if (n > 0) return n;
  const w = String(slide?.say ?? '').split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
  return Math.max(MIN_SECONDS, w / WORDS_PER_SECOND);
}

const wordCount = (s) => Math.max(1, String(s).split(/\s+/).filter(Boolean).length);
const sentences = (text) => String(text ?? '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

/** [{ start, end, text }] in seconds for the whole briefing. */
function cues(briefing) {
  const out = [];
  let t = 0;
  for (const slide of briefing.slides || []) {
    // The written narration (`text`); bullets only for a slide that has none.
    const lines = typeof slide.text === 'string' && slide.text.trim() ? sentences(slide.text) : (slide.bullets || []).flatMap((b) => sentences(b.text));
    const seconds = slideSeconds(slide);
    const total = lines.reduce((n, l) => n + wordCount(l), 0);
    let at = t;
    for (const text of lines) {
      const end = at + seconds * (wordCount(text) / total);
      out.push({ start: at, end, text });
      at = end;
    }
    t += seconds + GAP;
  }
  return out;
}

const stamp = (sec, sep) => {
  const ms = Math.round(sec * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};

// WebVTT cue text is markup: "&", "<" and ">" are escaped, and "-->" (which would end the cue) becomes an arrow.
const vttText = (s) => String(s).replace(/-->/g, '→').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function toVtt(briefing) {
  const body = cues(briefing).map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${vttText(c.text)}`).join('\n\n');
  return `WEBVTT\n\n${body}${body ? '\n' : ''}`;
}

function toSrt(briefing) {
  const body = cues(briefing).map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}`).join('\n\n');
  return body ? `${body}\n` : '';
}

module.exports = { toVtt, toSrt, cues, slideSeconds, GAP };
