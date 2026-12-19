'use strict';
// Spoken forms for briefing narration (plan 30, D6). The on-screen text stays as written; `spoken` turns it into
// what the voice should read: acronyms from the pronunciation list, IDs letter by letter, dates in full.
// Callers merge DEFAULT_SAY with any `settings.briefing.say` (which may be missing on older installs).

const DEFAULT_SAY = {
  RAID: 'raid', UAT: 'U A T', SIT: 'S I T', PRD: 'production', RAG: 'R A G', ADR: 'A D R', ADO: 'Azure DevOps',
  Q1: 'Q 1', Q2: 'Q 2', Q3: 'Q 3', Q4: 'Q 4',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Sept: 8, Oct: 9, Nov: 10, Dec: 11 };

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` as the voice should read it: `map` is { written: spoken }, whole-word and case-sensitive. */
function spoken(text, map = DEFAULT_SAY) {
  let s = String(text ?? '');
  // Dates in full: "2026-12-14" → "14 December 2026", "14 Dec" → "14 December".
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => (MONTHS[+mo - 1] ? `${+d} ${MONTHS[+mo - 1]} ${y}` : m));
  s = s.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\b/g, (m, d, mo) => `${d} ${MONTHS[SHORT[mo]]}`);
  // IDs letter by letter, then the number: "BR-12" → "B R 12", "R-02" → "R 2".
  s = s.replace(/\b([A-Z]{1,6})-0*(\d+)\b/g, (m, letters, n) => `${letters.split('').join(' ')} ${n}`);
  // The pronunciation list, in one pass so a replacement is never replaced again.
  const keys = Object.keys(map || {}).filter((k) => k && typeof map[k] === 'string').sort((a, b) => b.length - a.length);
  if (keys.length) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
    s = s.replace(re, (k) => map[k]);
  }
  return s;
}

module.exports = { DEFAULT_SAY, spoken };
