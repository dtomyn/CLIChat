'use strict';
// Captions for a briefing (plan 30): one cue per sentence of what the slide shows (its bullets' `text`, never `say`).
// A slide's `seconds` is shared across its sentences by word count; cues run back to back, with a gap after each slide
// that matches the pause the narrated deck leaves before it moves on.

const GAP = 0.8;

const wordCount = (s) => Math.max(1, String(s).split(/\s+/).filter(Boolean).length);
const sentences = (text) => String(text ?? '').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

/** [{ start, end, text }] in seconds for the whole briefing. */
function cues(briefing) {
  const out = [];
  let t = 0;
  for (const slide of briefing.slides || []) {
    const lines = (slide.bullets || []).flatMap((b) => sentences(b.text));
    const seconds = Number(slide.seconds) || 0;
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

function toVtt(briefing) {
  const body = cues(briefing).map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}`).join('\n\n');
  return `WEBVTT\n\n${body}${body ? '\n' : ''}`;
}

function toSrt(briefing) {
  const body = cues(briefing).map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}`).join('\n\n');
  return body ? `${body}\n` : '';
}

module.exports = { toVtt, toSrt, cues, GAP };
