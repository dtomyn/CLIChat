'use strict';
// One table of ID families for the program map. Text scans take the families allowed for the file, because some
// IDs overlap: AC-2 is a control, A-2 a RAID action. CTRL is only scanned when asked for; RAID single letters
// only when RAID is asked for (DEC-/ACT- are unambiguous and always scanned).
const { ADR_RE, adrId } = require('./governance');
const { normId, ID_IN_TEXT } = require('./controls');

const upper = (m) => m[0].toUpperCase().replace(/\s+/g, ' ');
const num = (m) => String(+m[1]);

/** @type {{family:string, kind:string, res:RegExp[], canon:(m:RegExpExecArray)=>string, external?:boolean, optIn?:boolean}[]} */
const FAMILIES = [
  { family: 'REQ', kind: 'Requirement', res: [/\b(?:BR|RR|REQ)-\d+(?:\.\d+)*\b/gi], canon: upper },
  { family: 'FD', kind: 'Functional design', res: [/\bFD-\d+(?:\.\d+)*\b/gi], canon: upper },
  { family: 'TD', kind: 'Technical design', res: [/\bTD-\d+(?:\.\d+)*\b/gi], canon: upper },
  { family: 'US', kind: 'Story', res: [/\bUS-\d+\b/gi], canon: upper },
  { family: 'TC', kind: 'Test case', res: [/\bTC-\d+\b/gi], canon: upper },
  { family: 'ADR', kind: 'Decision record', res: [new RegExp(ADR_RE.source, 'gi')], canon: (m) => adrId(m[1]) },
  { family: 'CTRL', kind: 'Security control', res: [new RegExp(ID_IN_TEXT.source, 'g')], canon: (m) => normId(m[0]), optIn: true },
  { family: 'RAID', kind: 'Risk / issue / action / decision', res: [/\b(?:ACT|DEC)-\d+\b/g], single: /\b[RIDA]-\d+\b/g, canon: upper },
  {
    family: 'TASK', kind: 'Plan task',
    res: [/\bTASK-(\d+)\b/gi, /\bMPP[-_ ]?(\d+)\b/gi, /\btask #(\d+)\b/gi], canon: (m) => `TASK-${num(m)}`,
  },
  { family: 'ADO', kind: 'Work item', res: [/\bAB#(\d+)\b/gi, /\bADO-(\d+)\b/gi], canon: (m) => `ADO-${num(m)}`, external: true },
  { family: 'API', kind: 'API operation', res: [], canon: (m) => m[0] },
];

const byName = Object.fromEntries(FAMILIES.map((f) => [f.family, f]));
const anchored = (re) => new RegExp(`^(?:${re.source})$`, re.flags.replace('g', ''));

/** Every ID in `text` as { id, family, index, raw }, in text order. `families` limits the scan (default: all but CTRL, RAID single letters). */
function idsIn(text, { families } = {}) {
  const allow = families ? new Set(families) : null;
  const hits = [];
  for (const f of FAMILIES) {
    if (allow ? !allow.has(f.family) : f.optIn) continue;
    const res = [...f.res];
    if (allow && f.single) res.push(f.single);
    res.forEach((re) => {
      for (const m of String(text ?? '').matchAll(new RegExp(re.source, re.flags))) {
        hits.push({ id: f.canon(m), family: f.family, index: m.index, raw: m[0], len: m[0].length, opt: !!f.optIn });
      }
    });
  }
  // Overlaps (CTRL's 2-3 letters also fit FD-012): the more specific family wins, else the earlier / longer match.
  hits.sort((a, b) => a.index - b.index || a.opt - b.opt || b.len - a.len);
  const out = [];
  let end = -1;
  for (const h of hits) {
    if (h.index < end) continue;
    end = h.index + h.len;
    out.push({ id: h.id, family: h.family, index: h.index, raw: h.raw });
  }
  return out;
}

/** The family a whole ID string belongs to, or null. */
function familyOf(id) {
  const s = String(id ?? '').trim();
  if (/^API:\S+/.test(s)) return 'API';
  for (const f of FAMILIES) {
    if (f.family === 'CTRL') continue;
    for (const re of [...f.res, ...(f.single ? [f.single] : [])]) if (anchored(re).test(s)) return f.family;
  }
  return anchored(ID_IN_TEXT).test(s) ? 'CTRL' : null;
}

/** "fd-12" → "FD-12", "MPP 42" → "TASK-42". Null when `raw` is not an ID (of `family`, when given). */
function canon(raw, family) {
  const s = String(raw ?? '').trim();
  const fam = family || familyOf(s);
  if (!fam || !byName[fam]) return null;
  if (fam === 'API') return /^API:\S+/.test(s) ? s : null;
  const f = byName[fam];
  for (const re of [...f.res, ...(f.single ? [f.single] : []), ...(fam === 'CTRL' ? [ID_IN_TEXT] : [])]) {
    const m = anchored(re).exec(s);
    if (m) return f.canon(m);
  }
  return null;
}

module.exports = { FAMILIES, idsIn, canon, familyOf };
