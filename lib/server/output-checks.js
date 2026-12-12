// Lumen server: output checks for lifecycle stages (plan 24, phase B). A workflow stage can say what its output must
// have: `requires: { headings: ['Scope', 'Open questions'], ids: 'FD-\\d+', minWords: 300 }`. Lumen checks the output in
// code when it counts the stage's facts (stage-facts.js); each check that fails blocks approval, the same way as a gate
// check (conditions.js gateBlockers), until the output is fixed or a person approves anyway with a reason.
// Free of the store. Headings are found with the linear heading parser in stage-facts.js; no pattern here runs a
// super-linear search over document text.
const { documentLines, headingOf, idPatternError, wordsIn } = require('./stage-facts');

const HEADINGS_MAX = 20, HEADING_MAX = 120, MIN_WORDS_MAX = 100000;

// Trim the characters in `chars` from the end of a text, without a pattern (a trailing `[…]+$` is slow on long runs).
function trimEnd(text, chars) {
  let end = text.length;
  while (end && chars.includes(text[end - 1])) end--;
  return text.slice(0, end);
}

// A heading as it is compared: Markdown marks removed, a leading number ("2.", "2.1", "3)") dropped, a trailing colon or
// full stop dropped, white space collapsed, without case. "## 2. **Scope:**" → "scope".
function headingKey(text) {
  let t = String(text).replace(/[*_`]/g, '').trim();
  let i = 0;
  while (i < t.length && ((t[i] >= '0' && t[i] <= '9') || (i > 0 && t[i] === '.'))) i++;
  // A number counts as numbering only with a dot in it or a ")" after it, so "2026 roadmap" keeps its year.
  if (i > 0 && (t.slice(0, i).includes('.') || t[i] === ')')) {
    let j = i;
    if (t[j] === ')') j++;
    if (t[j] === ' ' || t[j] === '\t') t = t.slice(j).trim();
  }
  return trimEnd(t, ' \t:.').replace(/\s+/g, ' ').toLowerCase();
}

// A plain line as it would read as a heading: list markers and bold marks removed ("- **Scope**" → "scope").
function lineKey(text) {
  let t = String(text).trim();
  if (t.startsWith('- ') || t.startsWith('* ') || t.startsWith('+ ')) t = t.slice(2);
  return headingKey(t);
}

/**
 * Check a stage's `requires` as the editor or the API sent it.
 * @returns {{ requires: object|null } | { error: string }} the cleaned checks (null when there are none), or why the
 *   workflow can't be saved
 */
function validateRequires(value, stageName) {
  if (value === undefined || value === null) return { requires: null };
  const label = `"${stageName}"`;
  if (typeof value !== 'object' || Array.isArray(value)) return { error: `Set what the output of ${label} must have.` };
  const out = {};
  if (value.headings !== undefined && value.headings !== null) {
    if (!Array.isArray(value.headings) || value.headings.length > HEADINGS_MAX) return { error: `List up to ${HEADINGS_MAX} headings that the output of ${label} must have.` };
    const list = [];
    for (const h of value.headings) {
      const text = typeof h === 'string' ? h.replace(/\s+/g, ' ').trim() : '';
      if (!text || text.length > HEADING_MAX || /[\x00-\x1f]/.test(text) || !headingKey(text)) return { error: `Each heading that the output of ${label} must have needs 1 to ${HEADING_MAX} characters.` };
      if (!list.some((x) => headingKey(x) === headingKey(text))) list.push(text);
    }
    if (list.length) out.headings = list;
  }
  if (value.ids !== undefined && value.ids !== null && value.ids !== '') {
    if (typeof value.ids !== 'string') return { error: `Enter the IDs that the output of ${label} must have as a pattern.` };
    const pattern = value.ids.trim();
    const bad = pattern && idPatternError(pattern);
    if (bad) return { error: `${bad.replace(/^The ID pattern/, `The ID pattern for ${label}`).replace(/^Keep the ID pattern/, `Keep the ID pattern for ${label}`)}` };
    if (pattern) out.ids = pattern;
  }
  if (value.minWords !== undefined && value.minWords !== null && value.minWords !== '') {
    if (!Number.isInteger(value.minWords) || value.minWords < 0 || value.minWords > MIN_WORDS_MAX) return { error: `Enter a whole number of words from 0 to 100,000 for ${label}.` };
    if (value.minWords > 0) out.minWords = value.minWords;
  }
  return { requires: Object.keys(out).length ? out : null };
}

/**
 * The checks an output fails. Pure: `text` is the output as saved (Lumen's approval stamp and "unapproved inputs" label
 * are left out, line numbers stay the file's own), `name` its path for refs ("Lifecycle/Run/02-design.md").
 * @returns {{ check: 'heading'|'ids'|'minWords', text: string, heading?: string, at?: string, actual?: number }[]}
 *   one entry per failed check ([] when all pass). `text` completes "the output has …", e.g. 'no "Scope" heading'.
 *   A missing heading written as a plain line gets that line as `at`.
 */
function outputChecks(text, requires, name = '') {
  if (!requires) return [];
  const lines = documentLines(text);
  const failures = [];
  if (requires.headings?.length) {
    const headings = new Set(), plain = new Map();
    for (const line of lines) {
      if (line.code) continue;
      const h = headingOf(line);
      if (h) headings.add(headingKey(h.text));
      else if (line.text.trim()) { const k = lineKey(line.text); if (k && !plain.has(k)) plain.set(k, line.n); }
    }
    for (const heading of requires.headings) {
      const key = headingKey(heading);
      if (headings.has(key)) continue;
      const n = plain.get(key);
      failures.push({ check: 'heading', heading, text: `no "${heading}" heading${n ? ` (line ${n} has it as plain text)` : ''}`, ...(n && name ? { at: `${name}:${n}` } : {}) });
    }
  }
  if (requires.ids) {
    let re = null;
    try { re = new RegExp(requires.ids); } catch { /* validated on save; an odd stored pattern fails the check */ }
    if (!re || !lines.some((l) => !l.code && re.test(l.text))) failures.push({ check: 'ids', text: `no IDs matching ${requires.ids}` });
  }
  if (requires.minWords) {
    const words = wordsIn(lines);
    if (words < requires.minWords) failures.push({ check: 'minWords', actual: words, text: `fewer than ${requires.minWords} words (now ${words})` });
  }
  return failures;
}

// What the stage's agent is told, so failures should be rare: '' when the stage has no checks.
function requiresPrompt(requires) {
  if (!requires) return '';
  const parts = [];
  if (requires.headings?.length) parts.push(`these headings, written exactly like this: ${requires.headings.map((h) => JSON.stringify(h)).join(', ')}`);
  if (requires.ids) parts.push(`at least one ID matching the regular expression ${requires.ids}`);
  if (requires.minWords) parts.push(`at least ${requires.minWords} words`);
  return parts.length ? `\n\nThe output must have ${parts.join('; and ')}. Lumen checks this before the output can be approved.` : '';
}

// What a stage's output must have, in plain words, e.g. 'headings "Scope", "Open questions"; at least 300 words'.
function describeRequires(requires) {
  if (!requires) return '';
  return [requires.headings?.length && `${requires.headings.length === 1 ? 'the heading' : 'headings'} ${requires.headings.map((h) => `"${h}"`).join(', ')}`,
    requires.ids && `IDs matching ${requires.ids}`, requires.minWords && `at least ${requires.minWords} words`].filter(Boolean).join('; ');
}

module.exports = { HEADINGS_MAX, HEADING_MAX, MIN_WORDS_MAX, describeRequires, headingKey, outputChecks, requiresPrompt, validateRequires };
