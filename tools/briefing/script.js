'use strict';
// The words of a video briefing (plan 30, D3/D4/D6). Code writes every factual line from the status model with the
// templates below; the AI may add one sentence of tone per slide (`narrative`), which is spoken only when every
// number, date and ID in it is one of that slide's facts (`checkSpoken`). Facts are the numbers, dates and IDs in the
// slide's on-screen bullets, so whatever is heard can be seen and traced to its source.

const ids = require('../ids');
const { DEFAULT_SAY, spoken } = require('./say');

const LIMITS = { slideWords: 55, totalWords: 330, slides: 7 }; // two minutes at about 150 words a minute
// The ten-minute version (plan 31) is longer: 8 slides and about four minutes.
const ONBOARDING_LIMITS = { slideWords: 90, totalWords: 600, slides: 8, tooLong: 'Too long to fit the four-minute briefing.' };
const TOP = { rag: 3, milestones: 5, changes: 5, risks: 3, decisions: 3, late: 5, actions: 5, next: 5, decided: 3 };
const DECISION_SLIDES = 3;

// ------------------------------------------------------------------ dates and facts
const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
};
const MONTH_NAMES = (() => {
  const out = {};
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    .forEach((m, i) => { out[m] = i; out[m.slice(0, 3)] = i; });
  out.Sept = 8;
  MONTHS.fr.forEach((m, i) => { out[m] = i; });
  Object.assign(out, { janv: 0, févr: 1, avr: 3, juil: 6, sept: 8, oct: 9, nov: 10, déc: 11 });
  return out;
})();
const MONTH_ALT = Object.keys(MONTH_NAMES).sort((a, b) => b.length - a.length).join('|');
const NB = '(?<![\\p{L}\\p{N}])', NA = '(?![\\p{L}\\p{N}])';
// A month named on its own ("Slipping into January") is a date claim: English names as written (so "may" is not May),
// French ones also with a capital at the start of a sentence. Abbreviations are left out ("Jan" is also a name).
const MONTH_WORD = new RegExp(`${NB}(${[
  ...['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ...MONTHS.fr.flatMap((m) => [m, m[0].toUpperCase() + m.slice(1)]),
].join('|')})${NA}`, 'gu');
const QUARTER = /\bQ ?([1-4])\b/g;
const ORDINAL = { first: 1, second: 2, third: 3, fourth: 4, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, premier: 1, deuxième: 2, troisième: 3, quatrième: 4, '1er': 1, '2e': 2, '3e': 3, '4e': 4 };
const QUARTER_WORDS = new RegExp(`${NB}(${Object.keys(ORDINAL).join('|')}) (quarter|trimestre)${NA}`, 'giu');
// Number words, English and French, read as the number they say ("twenty-five", "quatre-vingt-dix", "two hundred").
// "one", "un" and "une" count only inside a compound ("twenty-one", "vingt et un"): on their own they are pronouns and
// articles ("one concern"). "Ten-minute version" is the name of a Lumen document, not a claim.
const NUMBER_WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, dozen: 12,
  deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14,
  quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, 'quatre-vingt': 80,
  'quatre-vingts': 80, cent: 100, cents: 100, mille: 1000, douzaine: 12, douzaines: 12,
};
const IN_COMPOUND = { one: 1, un: 1, une: 1 };
const byLength = (o) => Object.keys(o).sort((a, b) => b.length - a.length).join('|');
const NUMBER_RUN = new RegExp(`${NB}(?:${byLength(NUMBER_WORDS)})(?:[- ](?:(?:and|et)[- ])?(?:${byLength({ ...NUMBER_WORDS, ...IN_COMPOUND })}))*${NA}`, 'giu');
const HALF_TWICE = new RegExp(`${NB}(half|twice|moitié)${NA}`, 'giu');
const NOT_CLAIMS = /\bten-minute version\b|\bversion en dix minutes\b|\b(?:per|pour) cent\b/gi;

/** The number a run of number words says: "two hundred and five" = 205, "quatre-vingt-dix-sept" = 97. */
function wordsValue(run) {
  let total = 0, cur = 0;
  for (const w of run.toLowerCase().replace(/quatre-vingts?/g, 'quatrevingt').split(/[- ]+/)) {
    if (w === 'and' || w === 'et' || !w) continue;
    const v = w === 'quatrevingt' ? 80 : NUMBER_WORDS[w] ?? IN_COMPOUND[w] ?? 0;
    if (v === 100) cur = (cur || 1) * 100;
    else if (v === 1000) { total += (cur || 1) * 1000; cur = 0; } else if (/^(dozen|douzaines?)$/.test(w)) cur = (cur || 1) * 12;
    else cur += v;
  }
  return total + cur;
}

/** The one date format of a briefing: "14 Dec" (en) or "14 décembre" (fr), with the year unless it is `refYear`. */
function fmtDate(isoDate, language = 'en', refYear = null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate ?? ''));
  if (!m) return String(isoDate ?? '');
  const day = `${+m[3]} ${(MONTHS[language] || MONTHS.en)[+m[2] - 1]}`;
  return refYear != null && +m[1] === +refYear ? day : `${day} ${m[1]}`;
}

const pad = (n) => String(n).padStart(2, '0');
const dateKeys = (mo, d, y) => [`d:${pad(mo + 1)}-${pad(d)}`, ...(y ? [`n:${y}`] : [])];
const idKey = (id) => {
  const m = /^([A-Z]+)-(.+)$/.exec(String(id).toUpperCase());
  return m ? `i:${m[1]}-${m[2].split('.').map((x) => (/^\d+$/.test(x) ? String(+x) : x)).join('.')}` : `i:${id}`;
};
const ID_FAMILIES = ['REQ', 'FD', 'TD', 'US', 'TC', 'ADR', 'RAID', 'TASK', 'ADO'];

/**
 * Number-like, date and ID tokens in `text`, in text order, each with its normalised keys: "1,200" = "1200",
 * "14 Dec" = "Dec 14" = "14 December" = "2026-12-14" (less the year), "R-02" = "R 2" (as spoken). `loose` is the plain
 * number of an ID read from compact or spoken form ("UAT10", "U A T 10"), accepted when that number is a fact.
 * Number words count as their number ("twelve" = 12, "half" = 50%, "twice" = 2); a month on its own ("January") or a
 * quarter ("Q4", "the third quarter") is a date claim that a date on the slide must fall in (see checkSpoken).
 */
function tokens(text) {
  let s = String(text ?? '').replace(NOT_CLAIMS, (m) => ' '.repeat(m.length));
  const out = [];
  const take = (re, fn) => {
    for (const m of [...s.matchAll(re)]) {
      const t = fn(m);
      if (!t) continue;
      out.push({ raw: m[0].replace(/\.$/, ''), index: m.index, ...t });
      s = s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length);
    }
  };
  take(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (m) => ({ keys: dateKeys(+m[2] - 1, +m[3], m[1]) }));
  take(new RegExp(`${NB}(\\d{1,2})(?:er)? (${MONTH_ALT})\\.?(?: (\\d{4}))?${NA}`, 'gu'), (m) => ({ keys: dateKeys(MONTH_NAMES[m[2]], +m[1], m[3]) }));
  take(new RegExp(`${NB}(${MONTH_ALT})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?${NA}`, 'gu'), (m) => ({ keys: dateKeys(MONTH_NAMES[m[1]], +m[2], m[3]) }));
  take(QUARTER, (m) => ({ keys: [`q:${m[1]}`] }));
  take(QUARTER_WORDS, (m) => ({ keys: [`q:${ORDINAL[m[1].toLowerCase()]}`] }));
  take(MONTH_WORD, (m) => ({ keys: [`m:${pad((MONTH_NAMES[m[1]] ?? MONTH_NAMES[m[1].toLowerCase()]) + 1)}`] }));
  for (const h of ids.idsIn(s, { families: ID_FAMILIES })) {
    out.push({ raw: h.raw, index: h.index, keys: [idKey(h.id)] });
    s = s.slice(0, h.index) + ' '.repeat(h.raw.length) + s.slice(h.index + h.raw.length);
  }
  take(/\b([A-Z]{1,6})-(\d+)\b/g, (m) => ({ keys: [idKey(`${m[1]}-${m[2]}`)] }));
  take(/\b([A-Z]{1,6})(\d+)\b/g, (m) => ({ keys: [idKey(`${m[1]}-${m[2]}`)], loose: `n:${m[2]}` }));
  take(/\b([A-Z](?: [A-Z]){0,5}) (\d+)\b/g, (m) => ({ keys: [idKey(`${m[1].replace(/ /g, '')}-${m[2]}`)], loose: `n:${m[2]}` }));
  take(NUMBER_RUN, (m) => ({ keys: [`n:${wordsValue(m[0])}`] }));
  take(HALF_TWICE, (m) => ({ keys: [/^twice$/i.test(m[1]) ? 'n:2' : 'n:50%'] }));
  for (const m of s.matchAll(/\d[\d,.:%/-]*/g)) {
    const raw = m[0].replace(/[.,:/-]+$/, '');
    out.push({ raw, index: m.index, keys: [`n:${raw.replace(/,(?=\d{3}(?!\d))/g, '')}`] });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Every number, date, percentage and ID in these bullets, as formatted. AI-written bullets (source type 'ai') never count. */
function factsOf(bullets) {
  return [...new Set(bullets.filter((b) => b.source?.type !== 'ai').flatMap((b) => tokens(b.text).map((t) => t.raw)))];
}

/**
 * Is every number, date and ID in `say` one of `facts`? `unknown` lists the ones that are not, as written. A month or
 * quarter named on its own passes only when a date in the facts falls in it.
 */
function checkSpoken(say, facts) {
  const known = new Set((facts || []).flatMap((f) => tokens(f).flatMap((t) => t.keys)));
  for (const k of [...known]) {
    const d = /^d:(\d{2})-/.exec(k);
    if (d) { known.add(`m:${d[1]}`); known.add(`q:${Math.ceil(+d[1] / 3)}`); }
  }
  const unknown = [];
  for (const t of tokens(say)) {
    if (t.keys.every((k) => known.has(k)) || (t.loose && known.has(t.loose))) continue;
    if (!unknown.includes(t.raw)) unknown.push(t.raw);
  }
  return { ok: !unknown.length, unknown };
}

const words = (s) => String(s ?? '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// ------------------------------------------------------------------ language
const sentence = (s) => { const t = String(s ?? '').trim().replace(/[\s;,:]+$/, ''); return !t || /[.!?]$/.test(t) ? t : `${t}.`; };
const noBrackets = (s) => String(s ?? '').replace(/\s*[([][^)\]]*[)\]]/g, '').trim();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (items, fn) => items.map((i) => noBrackets(fn(i))).join('; ');

const LANG = {
  en: {
    rating: { Red: 'Red', Amber: 'Amber', Green: 'Green' },
    severity: { High: 'High', Medium: 'Medium', Low: 'Low', Unrated: 'Unrated' },
    titles: {
      rag: 'Overall status', milestones: 'Milestones', changes: 'What changed', risks: 'Top risks and issues',
      decisions: 'Decisions', late: 'Late and behind', actions: 'Overdue actions', next: 'Next two weeks', decided: 'Decisions', close: 'More detail',
    },
    more: (n) => `And ${n} more in the report`,
    tail: (d) => (d.rest ? (d.more ? ' The rest are on screen and in the report.' : ' The rest are on screen.') : d.more ? ` And ${d.more} more in the report.` : ''),
    variance: (v, working) => (v == null ? 'no baseline' : v === 0 ? 'on baseline' : `${plural(Math.abs(v), working ? 'working day' : 'day', working ? 'working days' : 'days')} ${v > 0 ? 'late' : 'early'}`),
    change: (s) => s,
    reason: (s) => s,
    bullet: {
      status: (d) => `Status at ${d.date}`, rating: (d) => `Overall: ${d.rating}`,
      milestone: (i, L) => `${i.name}: ${i.date} (${L.variance(i.variance, true)})`,
      change: (i) => `${i.task}: ${i.change}`,
      risk: (i, L) => `${i.id} ${i.title} (${[i.owner, i.score != null ? `score ${i.score}` : L.severity[i.severity] || i.severity].filter(Boolean).join(', ')})`,
      late: (i) => `${i.task}: ${i.who || 'no one assigned'}, ${i.overdue != null ? `${plural(i.overdue, 'day', 'days')} overdue` : `${i.pct}% done, ${i.expected}% expected`}`,
      action: (i) => `${i.id} ${i.title} (${[i.owner, `due ${i.due}`].filter(Boolean).join(', ')})`,
      next: (i) => `${i.name}: ${i.date}`,
      decided: (i) => `${i.id} ${i.title} (${[i.date ? `decided ${i.date}` : '', i.by ? `by ${i.by}` : ''].filter(Boolean).join(', ') || 'no date'})`,
      count: (d) => (d.since ? `${plural(d.count, 'decision', 'decisions')} since ${d.since}` : plural(d.count, 'decision', 'decisions')),
      report: (f) => `Full report: ${f}`, records: (f) => `Decision records: ${f}`,
      noReport: 'Full figures: the report from the Weekly executive status prompt',
    },
  },
  fr: {
    rating: { Red: 'rouge', Amber: 'orange', Green: 'vert' },
    severity: { High: 'haute', Medium: 'moyenne', Low: 'faible', Unrated: 'non évaluée' },
    titles: {
      rag: 'Statut global', milestones: 'Jalons', changes: 'Ce qui a changé', risks: 'Principaux risques et problèmes',
      decisions: 'Décisions', late: 'En retard', actions: 'Actions en retard', next: 'Deux prochaines semaines', decided: 'Décisions', close: 'Pour aller plus loin',
    },
    more: (n) => `Et ${n} de plus dans le rapport`,
    tail: (d) => (d.rest ? (d.more ? ' Le reste est à l’écran et dans le rapport.' : ' Le reste est à l’écran.') : d.more ? ` Et ${d.more} de plus dans le rapport.` : ''),
    variance: (v, working) => (v == null ? 'sans référence' : v === 0 ? 'dans les temps' : `${Math.abs(v)} ${working ? (Math.abs(v) === 1 ? 'jour ouvré' : 'jours ouvrés') : Math.abs(v) === 1 ? 'jour' : 'jours'} ${v > 0 ? 'de retard' : 'd’avance'}`),
    // project.js writes changes in English: "finish 10 Nov → 24 Nov (+10 days)", "new task", "renamed from …".
    change: (s) => s.replace(/\bfinish\b/g, 'fin').replace(/\bstart\b/g, 'début').replace(/\bdays\b/g, 'jours').replace(/\bnew task\b/g, 'nouvelle tâche').replace(/\brenamed from\b/g, 'renommée, ancien nom'),
    // status.js writes RAG reasons in English; the known ones are said in French, any other is kept as written.
    reason: (s) => {
      const R = [
        [/^Forecast finish is (\d+) working days behind baseline( \(more than 10 = Red\))?\.$/, (m) => `La fin prévue a ${m[1]} jours ouvrés de retard sur la référence${m[2] ? ' (plus de 10 = rouge)' : ''}.`],
        [/^(\d+) tasks? (?:is|are) past finish and not complete( \(more than 3 = Red\))?\.$/, (m) => `Tâches non terminées après leur date de fin : ${m[1]}${m[2] ? ' (plus de 3 = rouge)' : ''}.`],
        [/^(\d+) (?:person is|people are) over-allocated in the next 6 weeks\.$/, (m) => `Personnes surchargées dans les 6 prochaines semaines : ${m[1]}.`],
        [/^(\d+) high-priority issues? open\.$/, (m) => `Problèmes de priorité haute ouverts : ${m[1]}.`],
        [/^(\d+) risks? at the highest score \(9\)\.$/, (m) => `Risques au score maximal (9) : ${m[1]}.`],
        [/^(\d+) critical-path tasks? (?:has|have) linked backlog items that haven't started (\(.*\))\.$/, (m) => `Tâches du chemin critique avec des éléments du backlog non commencés : ${m[1]} ${m[2]}.`],
        [/^On baseline, nothing late, no severe open risks or issues\.$/, () => 'Dans les temps, rien en retard, aucun risque ni problème grave ouvert.'],
      ];
      for (const [re, fn] of R) { const m = re.exec(s); if (m) return fn(m); }
      return s;
    },
    bullet: {
      status: (d) => `Point au ${d.date}`, rating: (d) => `Statut global : ${d.rating}`,
      milestone: (i, L) => `${i.name} : ${i.date} (${L.variance(i.variance, true)})`,
      change: (i) => `${i.task} : ${i.change}`,
      risk: (i, L) => `${i.id} ${i.title} (${[i.owner, i.score != null ? `score ${i.score}` : `gravité ${L.severity[i.severity] || i.severity}`].filter(Boolean).join(', ')})`,
      late: (i) => `${i.task} : ${i.who || 'personne d’assigné'}, ${i.overdue != null ? `${i.overdue} ${i.overdue === 1 ? 'jour' : 'jours'} de retard` : `${i.pct} % fait, ${i.expected} % prévu`}`,
      action: (i) => `${i.id} ${i.title} (${[i.owner, `échéance ${i.due}`].filter(Boolean).join(', ')})`,
      next: (i) => `${i.name} : ${i.date}`,
      decided: (i) => `${i.id} ${i.title} (${[i.date ? `décidé le ${i.date}` : '', i.by ? `par ${i.by}` : ''].filter(Boolean).join(', ') || 'sans date'})`,
      count: (d) => `${d.count} ${d.count === 1 ? 'décision' : 'décisions'}${d.since ? ` depuis le ${d.since}` : ''}`,
      report: (f) => `Rapport complet : ${f}`, records: (f) => `Fiches de décision : ${f}`,
      noReport: 'Chiffres complets : le rapport de la demande Weekly executive status',
    },
  },
};
const DRAFT_FR = 'Ébauche générée automatiquement';

// The ten-minute version's own words (plan 31): what is beyond the slide is in the ten-minute version, not a report.
const OB = {
  en: {
    titles: { purpose: 'Why the program exists', dates: 'Key dates', 'how-we-work': 'How we work', decisions: 'Decisions already made', people: "Who's who", path: 'Your reading path', close: 'More detail' },
    more: (n) => `And ${n} more in the ten-minute version`,
    or: ' or ',
    bullet: { for: (r) => `Ten-minute version for ${r}`, made: (d) => `Made ${d}`, full: (f) => `Full version: ${f}` },
    why: {
      purpose: 'No project initiation document or charter was found in this notebook.',
      dates: 'No project plan with milestones was found in this notebook.',
      'how-we-work': 'No Ways of Working document was found in this notebook.',
      decisions: 'No accepted decision records or RAID decisions were found in this notebook.',
      people: "No one is named in the program's own files.",
      path: "None of the reading path's documents are in this notebook yet.",
    },
  },
  fr: {
    titles: { purpose: 'Pourquoi le programme existe', dates: 'Dates clés', 'how-we-work': 'Notre façon de travailler', decisions: 'Décisions déjà prises', people: 'Qui fait quoi', path: 'Votre parcours de lecture', close: 'Pour aller plus loin' },
    more: (n) => `Et ${n} de plus dans la version en dix minutes`,
    or: ' ou ',
    bullet: { for: (r) => `Version en dix minutes pour ${r}`, made: (d) => `Faite le ${d}`, full: (f) => `Version complète : ${f}` },
  },
};
const obTail = {
  en: (d) => (d.rest ? (d.more ? ' The rest are on screen and in the ten-minute version.' : ' The rest are on screen.') : d.more ? ` And ${d.more} more in the ten-minute version.` : ''),
  fr: (d) => (d.rest ? (d.more ? ' Le reste est à l’écran et dans la version en dix minutes.' : ' Le reste est à l’écran.') : d.more ? ` Et ${d.more} de plus dans la version en dix minutes.` : ''),
};

/**
 * Spoken template sentences, by language and slide: each takes the slide draft ({ id, kind, project, date, rating,
 * items (the ones to say), rest (bullets not said), more (items beyond the bullets), … }) and returns the written
 * line, which `spoken` then turns into what the voice reads.
 */
const templates = {
  en: {
    title: (d) => (d.kind === 'decisions'
      ? `${d.project ? `${sentence(d.project)} ` : ''}${sentence(d.countText)}`
      : `${d.project}: status briefing for ${d.date}. Overall, the project is ${d.rating}.`),
    rag: (d) => `The rating is ${d.rating}. ${d.items.map((r) => sentence(noBrackets(r))).join(' ')}${LANG.en.tail(d)}`.trim(),
    milestones: (d) => `Next milestones, against baseline: ${list(d.items, (i) => `${i.name}, ${i.date}, ${LANG.en.variance(i.variance, true)}`)}.${LANG.en.tail(d)}`,
    changes: (d) => `Since the last version of the plan: ${list(d.items, (i) => `${i.task}, ${i.change.replace(/ → /g, ' to ')}`)}.${LANG.en.tail(d)}`,
    risks: (d) => `Top risks and issues: ${list(d.items, (i) => `${i.title}${i.owner ? `, owned by ${i.owner}` : ''}`)}.${LANG.en.tail(d)}`,
    decisions: (d) => (d.items.length
      ? `${d.needed ? 'Decisions needed' : 'Open decisions in the RAID log'}: ${list(d.items, (i) => sentence(i.title).replace(/\.$/, ''))}.${LANG.en.tail(d)}`
      : `The decisions needed are on screen.${LANG.en.tail({ ...d, rest: 0 })}`),
    late: (d) => `Late or behind: ${list(d.items, (i) => `${i.task}, ${i.who || 'no one assigned'}, ${i.overdue != null ? `${plural(i.overdue, 'day', 'days')} overdue` : `${i.pct}% done against ${i.expected}% expected`}`)}.${LANG.en.tail(d)}`,
    actions: (d) => `Overdue in the RAID log: ${list(d.items, (i) => `${i.title}, ${i.owner ? `${i.owner}, ` : ''}due ${i.due}`)}.${LANG.en.tail(d)}`,
    next: (d) => `Milestones coming up: ${list(d.items, (i) => `${i.name} on ${i.date}`)}.${LANG.en.tail(d)}`, // no "two weeks": a number word not on the slide
    decided: (d) => `${d.items.map((i) => `${sentence(`${noBrackets(i.title)}${i.date ? `, decided ${i.date}` : i.by ? ', decided' : ''}${i.by ? ` by ${i.by}` : ''}`)}`).join(' ')}${LANG.en.tail(d)}`,
    close: (d) => (d.kind === 'decisions' ? 'Each decision on screen names its record.'
      : d.report ? 'The full report has every figure and its source.' : 'The full figures are in the report from the Weekly executive status prompt.'),
    // The ten-minute version (plan 31). Items are { say } lines read from the pack's facts.
    'ob-title': (d) => `${d.project ? `${d.project}: ` : ''}the ten-minute version for the ${d.role} role.`,
    'ob-purpose': (d) => `Why the program exists: ${list(d.items, (i) => i.say)}.${obTail.en(d)}`,
    'ob-dates': (d) => `Key dates: ${list(d.items, (i) => i.say)}.${obTail.en(d)}`,
    'ob-how-we-work': (d) => `How we work: ${list(d.items, (i) => i.say)}.${obTail.en(d)}`,
    'ob-decisions': (d) => `Decisions already made: ${list(d.items, (i) => i.say)}.${obTail.en(d)}`,
    'ob-people': (d) => `Who's who: ${list(d.items, (i) => i.say)}.${obTail.en(d)}`,
    'ob-path': (d) => `Your reading path, in order: ${list(d.items, (i) => i.say)}.${d.notHere ? ' Steps not in this notebook yet are marked on screen.' : ''}${obTail.en(d)}`,
    'ob-close': () => 'The full ten-minute version, with where every fact was found, is in the Onboarding folder.',
  },
  fr: {
    title: (d) => (d.kind === 'decisions'
      ? `${d.project ? `${sentence(d.project)} ` : ''}${sentence(d.countText)}`
      : `${d.project} : point d’avancement du ${d.date}. Statut global : ${d.rating}.`),
    rag: (d) => `Le statut est ${d.rating}. ${d.items.map((r) => sentence(noBrackets(r))).join(' ')}${LANG.fr.tail(d)}`.trim(),
    milestones: (d) => `Prochains jalons, par rapport à la référence : ${list(d.items, (i) => `${i.name}, ${i.date}, ${LANG.fr.variance(i.variance, true)}`)}.${LANG.fr.tail(d)}`,
    changes: (d) => `Depuis la dernière version du plan : ${list(d.items, (i) => `${i.task}, ${i.change.replace(/ → /g, ' à ')}`)}.${LANG.fr.tail(d)}`,
    risks: (d) => `Principaux risques et problèmes : ${list(d.items, (i) => `${i.title}${i.owner ? `, responsable ${i.owner}` : ''}`)}.${LANG.fr.tail(d)}`,
    decisions: (d) => (d.items.length
      ? `${d.needed ? 'Décisions attendues' : 'Décisions ouvertes au registre RAID'} : ${list(d.items, (i) => sentence(i.title).replace(/\.$/, ''))}.${LANG.fr.tail(d)}`
      : `Les décisions attendues sont à l’écran.${LANG.fr.tail({ ...d, rest: 0 })}`),
    late: (d) => `En retard : ${list(d.items, (i) => `${i.task}, ${i.who || 'personne d’assigné'}, ${i.overdue != null ? `${i.overdue} ${i.overdue === 1 ? 'jour' : 'jours'} de retard` : `${i.pct} % fait pour ${i.expected} % prévu`}`)}.${LANG.fr.tail(d)}`,
    actions: (d) => `En retard au registre RAID : ${list(d.items, (i) => `${i.title}, ${i.owner ? `${i.owner}, ` : ''}échéance ${i.due}`)}.${LANG.fr.tail(d)}`,
    next: (d) => `Jalons à venir : ${list(d.items, (i) => `${i.name} le ${i.date}`)}.${LANG.fr.tail(d)}`,
    decided: (d) => `${d.items.map((i) => `${sentence(`${noBrackets(i.title)}${i.date ? `, décidé le ${i.date}` : i.by ? ', décidé' : ''}${i.by ? ` par ${i.by}` : ''}`)}`).join(' ')}${LANG.fr.tail(d)}`,
    close: (d) => `${d.kind === 'decisions' ? 'Chaque décision à l’écran renvoie à sa fiche.'
      : d.report ? 'Le rapport complet donne chaque chiffre et sa source.' : 'Les chiffres complets sont dans le rapport de la demande Weekly executive status.'} ${DRAFT_FR}.`,
    'ob-title': (d) => `${d.project ? `${d.project} : ` : ''}la version en dix minutes pour le rôle ${d.role}.`,
    'ob-purpose': (d) => `Pourquoi le programme existe : ${list(d.items, (i) => i.say)}.${obTail.fr(d)}`,
    'ob-dates': (d) => `Dates clés : ${list(d.items, (i) => i.say)}.${obTail.fr(d)}`,
    'ob-how-we-work': (d) => `Notre façon de travailler : ${list(d.items, (i) => i.say)}.${obTail.fr(d)}`,
    'ob-decisions': (d) => `Décisions déjà prises : ${list(d.items, (i) => i.say)}.${obTail.fr(d)}`,
    'ob-people': (d) => `Qui fait quoi : ${list(d.items, (i) => i.say)}.${obTail.fr(d)}`,
    'ob-path': (d) => `Votre parcours de lecture, dans l’ordre : ${list(d.items, (i) => i.say)}.${d.notHere ? ' Les étapes absentes de ce dossier sont signalées à l’écran.' : ''}${obTail.fr(d)}`,
    'ob-close': () => `La version en dix minutes complète, avec la source de chaque fait, est dans le dossier Onboarding. ${DRAFT_FR}.`,
  },
};

const LAYOUT = { title: 'title', rag: 'rag', milestones: 'milestones', next: 'milestones' };

// Email addresses, plain and spelled out ("dana [at] contoso [dot] com"): the same forms as tools/people.js EMAIL and
// OBFUSCATED, copied so the status and decisions kinds don't load the people module. Phone numbers are left to the
// onboarding kind's full scrub; anywhere else a phone number is a number that isn't a fact, so the line is rejected.
const EMAIL = /\S*@\S*(?:(?<=@)\s+\S+)?/g;
const OBFUSCATED = /[\w.+-]+\s*[[(]\s*at\s*[\])]\s*[\w-]+(?:(?:\s*[[(]\s*dot\s*[\])]\s*|\.)[\w-]+)+|\b[\w.+-]+\s+at\s+[\w-]+(?:\s+dot\s+[\w-]+)+\b|\b[\w.+-]+\s+at\s+[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi;
const noEmails = (s) => String(s ?? '').replace(OBFUSCATED, '').replace(EMAIL, '');

// ------------------------------------------------------------------ assembling
/**
 * Turn slide drafts into slides within the word limits. A draft is { id, template?, title, bullets, items?, more?, …
 * fields its template reads }. Spoken lists shrink (from the end) until each slide and the whole briefing fit; a
 * narrative line (AI-written) is stripped of email addresses and added in front of the template line only when its facts
 * check out and it still fits. Such a slide has `tone` ({ text, say }: the line as written and as said) and is listed in
 * `aiToneLines`, so the deck's speaker notes can label it.
 */
function assemble(drafts, { language, narrative, say, limits = LIMITS }) {
  const T = templates[language];
  const map = say || DEFAULT_SAY;
  const states = drafts.map((d) => ({ d, k: d.items ? d.items.length : 0, facts: factsOf(d.bullets) }));
  const render = (st) => {
    // `unsaid`: bullets shown but never spoken (AI-written lines whose numbers aren't facts).
    const view = st.d.items ? { ...st.d, items: st.d.items.slice(0, st.k), rest: st.d.items.length - st.k + (st.d.unsaid || 0) } : { ...st.d, rest: 0 };
    st.text = T[st.d.template || st.d.id](view).replace(/\s+/g, ' ').trim(); // as written: on screen and in captions
    st.say = spoken(st.text, map).replace(/\s+/g, ' ').trim();
    st.words = words(st.say);
  };
  for (const st of states) {
    render(st);
    while (st.k > 1 && st.words > limits.slideWords) { st.k--; render(st); }
  }
  const total = () => states.reduce((n, st) => n + st.words, 0);
  while (total() > limits.totalWords) {
    const st = states.filter((x) => x.k > 1).sort((a, b) => b.words - a.words)[0];
    if (!st) break;
    st.k--; render(st);
  }
  const rejected = [];
  for (const st of states) {
    st.from = 'template';
    const line = typeof narrative?.[st.d.id] === 'string' ? noEmails(narrative[st.d.id]).replace(/\s+/g, ' ').trim() : '';
    if (!line) continue;
    const check = checkSpoken(line, st.facts);
    if (!check.ok) { rejected.push({ slide: st.d.id, unknown: check.unknown }); continue; }
    const written = sentence(line);
    const said = spoken(written, map);
    if (st.words + words(said) > limits.slideWords || total() + words(said) > limits.totalWords) {
      rejected.push({ slide: st.d.id, unknown: [], reason: limits.tooLong || 'Too long to fit the two-minute briefing.' });
      continue;
    }
    st.say = `${said} ${st.say}`; st.text = `${written} ${st.text}`; st.words = words(st.say); st.from = 'narrative';
    st.tone = { text: written, say: said };
  }
  const slides = states.slice(0, limits.slides).map(({ d, say: s, text, from, facts, tone }) => ({
    id: d.id, title: d.title, layout: LAYOUT[d.id] || 'bullets', bullets: d.bullets, say: s, text, sayFrom: from, facts, ...(tone ? { tone } : {}),
  }));
  return { slides, rejected, aiToneLines: slides.filter((x) => x.tone).map((x) => ({ slide: x.id, text: x.tone.text })) };
}

const lang = (language) => (LANG[language] ? language : 'en');
const bulletsOf = (items, text, more, L) => [
  ...items.map((i) => ({ text: text(i), ...(i.source ? { source: i.source } : {}) })),
  ...(more > 0 ? [{ text: L.more(more) }] : []),
];
const top = (all, n) => ({ items: all.slice(0, n), more: Math.max(0, all.length - n) });
const SEV = { High: 6, Medium: 3, Low: 1 };
const DECIDED = /\b(decided|approved|accepted)\b/i; // a RAID decision taken, beside the statuses readRaid counts as closed
const bySeverity = (x, y) => (y.score ?? SEV[y.severity] ?? 0) - (x.score ?? SEV[x.severity] ?? 0);
const addDays = (isoDate, n) => { const d = new Date(`${isoDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** A draft for a list slide, or null (with the reason in `dropped`) when there is nothing to say. */
function listDraft(id, all, n, toBullet, extra, L, dropped, reason) {
  if (!all.length) { dropped.push({ slide: id, reason }); return null; }
  const { items, more } = top(all, n);
  return { id, title: L.titles[id], items, more, bullets: bulletsOf(items, (i) => toBullet(i, L), more, L), ...extra };
}

/**
 * The status briefing for one audience. `m` is status.buildModel's result; `narrative` is { slideId: one sentence of
 * tone }; `say` is DEFAULT_SAY merged with any settings.briefing.say. reportFile: the status report to name on the close
 * slide, only when it exists (the caller checks); without one the close slide points to the Weekly executive status prompt.
 */
function buildStatusBriefing(m, { audience = 'executive', language = 'en', narrative = {}, say = DEFAULT_SAY, voice = null, reportFile } = {}) {
  language = lang(language);
  audience = audience === 'team' ? 'team' : 'executive';
  const L = LANG[language];
  const year = String(m.statusDate || '').slice(0, 4);
  const date = (iso) => fmtDate(iso, language, year);
  const rating = L.rating[m.rag?.rating] || m.rag?.rating || '';
  const dropped = [];
  const head = { project: m.project, kind: 'status', date: fmtDate(m.statusDate, language), rating };
  const drafts = [{
    ...head, id: 'title', title: m.project,
    bullets: [{ text: m.project }, { text: L.bullet.status(head) }, { text: L.bullet.rating(head) }],
  }];
  const notDone = (m.milestones || []).filter((x) => x.state !== 'Complete')
    .sort((a, b) => String(a.forecast || '9999').localeCompare(String(b.forecast || '9999')));
  const changes = (m.changesSinceLast?.items || []).map((c) => ({
    task: c.task, change: L.change(String(c.change || '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => date(d))), source: c.source,
  }));
  const changesWhy = m.changesSinceLast ? 'No changes since the last saved version of the plan.' : 'No earlier saved version of the plan to compare with.';

  if (audience === 'executive') {
    const reasons = (m.rag?.reasons || []).map(L.reason);
    const shown = reasons.slice(0, TOP.rag), more = Math.max(0, reasons.length - TOP.rag);
    drafts.push({
      ...head, id: 'rag', title: L.titles.rag, items: shown, more,
      bullets: [{ text: L.bullet.rating(head) }, ...bulletsOf(shown.map((text) => ({ text })), (i) => i.text, more, L)],
    });
    drafts.push(listDraft('milestones', notDone.map((x) => ({ name: x.name, date: date(x.forecast), variance: x.varianceDays, source: x.source })),
      TOP.milestones, L.bullet.milestone, {}, L, dropped, 'No milestones still to come.'));
    drafts.push(listDraft('changes', changes, TOP.changes, L.bullet.change, {}, L, dropped, changesWhy));
    const open = [...(m.risks || []), ...(m.issues || [])].filter((x) => x.open !== false).sort(bySeverity)
      .map((x) => ({ id: x.id, title: x.title, owner: x.owner, score: x.score, severity: x.severity, source: x.source }));
    drafts.push(listDraft('risks', open, TOP.risks, L.bullet.risk, {}, L, dropped, 'No open risks or issues.'));
    // ai.decisionsNeeded is AI-written: shown, but never a fact, and spoken only when its numbers are computed facts.
    const needed = (m.ai?.decisionsNeeded || []).map((t) => ({ title: String(t), source: { type: 'ai', ref: 'ai.decisionsNeeded' } }));
    const decisions = needed.length ? needed
      : (m.decisions || []).filter((x) => x.open !== false && !DECIDED.test(x.status || '')).map((x) => ({ id: x.id, title: x.title, source: x.source }));
    const draft = listDraft('decisions', decisions, TOP.decisions, (i) => (i.id ? `${i.id} ${i.title}` : i.title), { needed: needed.length > 0 }, L, dropped, 'No open decisions.');
    if (draft && needed.length) {
      const facts = factsOf(draft.bullets);
      const said = draft.items.filter((i) => checkSpoken(i.title, facts).ok);
      Object.assign(draft, { items: said, unsaid: draft.items.length - said.length });
    }
    drafts.push(draft);
  } else {
    const late = [
      ...(m.attention?.late || []).slice().sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0))
        .map((t) => ({ task: t.task, who: t.resources, overdue: t.daysOverdue ?? 0, source: t.source })),
      ...(m.attention?.behind || []).map((t) => ({ task: t.task, who: t.resources, pct: t.percentComplete, expected: t.expectedPercent, source: t.source })),
    ];
    drafts.push(listDraft('late', late, TOP.late, L.bullet.late, {}, L, dropped, 'No late or behind tasks.'));
    const overdue = (m.attention?.overdueRaid || []).slice().sort((a, b) => String(a.due).localeCompare(String(b.due)))
      .map((x) => ({ id: x.id, title: x.title, owner: x.owner, due: date(x.due), source: x.source }));
    drafts.push(listDraft('actions', overdue, TOP.actions, L.bullet.action, {}, L, dropped, 'No overdue RAID items.'));
    const horizon = addDays(m.statusDate, 14);
    const soon = notDone.filter((x) => x.forecast && x.forecast >= m.statusDate && x.forecast <= horizon).map((x) => ({ name: x.name, date: date(x.forecast), source: x.source }));
    drafts.push(listDraft('next', soon, TOP.next, L.bullet.next, {}, L, dropped, 'No milestones in the next 14 days.'));
    drafts.push(listDraft('changes', changes, TOP.changes, L.bullet.change, {}, L, dropped, changesWhy));
  }
  drafts.push({
    ...head, id: 'close', title: L.titles.close, report: !!reportFile,
    bullets: [{ text: reportFile ? L.bullet.report(reportFile) : L.bullet.noReport }, ...(language === 'fr' ? [{ text: DRAFT_FR }] : [])],
  });
  const { slides, rejected, aiToneLines } = assemble(drafts.filter(Boolean), { language, narrative, say });
  return {
    schemaVersion: 1, kind: 'status', audience, language, project: m.project, statusDate: m.statusDate,
    generatedAt: new Date().toISOString(), voice, sources: m.provenance?.sources || [], slides, dropped, rejected, aiToneLines,
  };
}

/**
 * The decisions briefing: decided RAID decisions (readRaid items: closed, or status Decided/Approved/Accepted) with a
 * decided date (`date`, never a due date) on or after `since`, and Accepted ADRs
 * (governance.readAdrs result, or its index) dated on or after `since`. Up to 3 slides of up to 3 decisions, newest first.
 */
function buildDecisionBriefing({ raid = [], adrs = null, since = null, project = null, statusDate = null, audience = 'team', language = 'en', narrative = {}, say = DEFAULT_SAY, voice = null, sources = [] } = {}) {
  language = lang(language);
  const L = LANG[language];
  statusDate = statusDate || today();
  const year = statusDate.slice(0, 4);
  const index = Array.isArray(adrs) ? adrs : adrs?.index || [];
  const all = [
    ...(raid || []).filter((x) => x.kind === 'decision' && (x.open === false || DECIDED.test(x.status || ''))).map((x) => ({ id: x.id, title: x.title, date: x.date || null, by: x.owner || null, source: x.source })),
    ...index.filter((a) => a.status === 'Accepted').map((a) => ({ id: a.id, title: a.title, date: a.date || null, by: null, source: { type: 'adr', ref: a.file } })),
  ].filter((x) => !since || (x.date && x.date >= since))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const head = { kind: 'decisions', project, since: since ? fmtDate(since, language) : null, count: all.length };
  head.countText = L.bullet.count(head);
  const dropped = [];
  const drafts = [{
    ...head, id: 'title', title: project || L.titles.decided,
    bullets: [...(project ? [{ text: project }] : []), { text: head.countText }],
  }];
  const shown = all.slice(0, DECISION_SLIDES * TOP.decided).map((x) => ({ ...x, date: x.date ? fmtDate(x.date, language, year) : null }));
  if (!shown.length) dropped.push({ slide: 'decisions', reason: since ? `No decisions since ${since}.` : 'No decisions found.' });
  for (let i = 0; i < shown.length; i += TOP.decided) {
    const items = shown.slice(i, i + TOP.decided);
    const more = i + TOP.decided >= shown.length ? all.length - shown.length : 0;
    drafts.push({ ...head, id: `decisions-${i / TOP.decided + 1}`, template: 'decided', title: L.titles.decided, items, more, bullets: bulletsOf(items, (x) => L.bullet.decided(x), more, L) });
  }
  const folder = Array.isArray(adrs) ? null : adrs?.folder;
  drafts.push({
    ...head, id: 'close', title: L.titles.close,
    bullets: [...(folder ? [{ text: L.bullet.records(folder) }] : []), ...(language === 'fr' ? [{ text: DRAFT_FR }] : [])],
  });
  const { slides, rejected, aiToneLines } = assemble(drafts, { language, narrative, say });
  return {
    schemaVersion: 1, kind: 'decisions', audience, language, project, statusDate, generatedAt: new Date().toISOString(), voice,
    sources: [...(folder ? [{ kind: 'ADR folder', file: folder }] : []), ...sources], slides, dropped, rejected, aiToneLines,
  };
}

// ------------------------------------------------------------------ the ten-minute version (plan 31)
const ONBOARDING_SLIDES = ['purpose', 'dates', 'how-we-work', 'decisions', 'people', 'path'];
const ONBOARDING_TOP = { purpose: 6, dates: 7, 'how-we-work': 6, decisions: 5, people: 6, path: 8 };
const NOT_FOUND = 'Not found in this notebook'; // tools/onboarding.js's placeholder fact for a section with no source
const siteRef = (site) => [site.file, site.at, site.line ? `line ${site.line}` : ''].filter(Boolean).join(', ');
const firstColon = (s) => String(s).replace(/: /, ', ');
const noNumbering = (s) => String(s).replace(/^\d+(?:\.\d+)*\.?\s+/, '');

/** What the voice says for one fact of a section (before `list` drops brackets and `spoken` reads it out). */
function factSay(id, text) {
  const s = id === 'path' ? noNumbering(text).replace(/\s*\(\d+ min\).*$/, '')
    : id === 'purpose' || id === 'how-we-work' ? firstColon(noNumbering(text)) : firstColon(text);
  return s.replace(/[\s.;:,]+$/, ''); // the list adds its own separators
}

/**
 * The ten-minute version (tools/onboarding.js buildPack) as a narrated briefing: title, purpose, dates, how-we-work,
 * decisions, people, path and close. Every spoken line comes from the pack's facts with the templates; a section the
 * pack couldn't fill is dropped (`dropped` says why). A section's written summary ("Summary written by Lumen") is spoken
 * only when every number, date and ID in it is a fact on that slide (else it is listed in `rejected`). The people slide
 * says each person's name and the first thing the files have them owning; the pack is already free of contact details.
 * packFile: where the pack is saved, notebook-relative, named on the close slide and in `sources`.
 * A Pack object passed in directly must already be free of contact details (D2): deck.js loadPack scrubs every text of a
 * pack it reads; only the summaries and narrative lines are scrubbed again here.
 */
function buildOnboardingBriefing(pack, { language = 'en', narrative = {}, say = DEFAULT_SAY, voice = null, packFile = null } = {}) {
  language = lang(language);
  const O = OB[language], titles = { ...OB.en.titles, ...O.titles };
  const project = String(pack?.project || '');
  const roleName = String(pack?.roleName || pack?.role || '');
  const statusDate = /^\d{4}-\d{2}-\d{2}/.test(String(pack?.builtAt || '')) ? pack.builtAt.slice(0, 10) : today();
  const dated = (s) => String(s ?? '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fmtDate(d, language));
  const sections = new Map((pack?.sections || []).map((s) => [s.id, s]));
  const missing = new Set(pack?.missing || []);
  const head = { kind: 'onboarding', project, role: roleName.replace(/\s*\/\s*/g, O.or) };
  const dropped = [];
  const drafts = [{
    ...head, id: 'title', template: 'ob-title', title: project || titles.close,
    bullets: [...(project ? [{ text: project }] : []), { text: O.bullet.for(roleName) }, { text: O.bullet.made(fmtDate(statusDate, language)) }],
  }];
  for (const id of ONBOARDING_SLIDES) {
    const sec = sections.get(id);
    let facts = (sec?.facts || []).filter((f) => f && typeof f.text === 'string' && f.text.trim() && f.text !== NOT_FOUND);
    if (!sec || missing.has(id) || !facts.length) { dropped.push({ slide: id, reason: OB.en.why[id] }); continue; }
    if (id === 'people') { // one line a person: the name and the first thing the files have them owning
      const seen = new Set();
      facts = facts.filter((f) => { const k = f.text.split(': ')[0].toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    }
    const { items: shown, more } = top(facts.map((f) => ({ text: dated(f.text), site: f.site })), ONBOARDING_TOP[id]);
    const bullets = [
      ...shown.map((f) => ({ text: f.text, ...(f.site?.file ? { source: { type: 'file', ref: siteRef(f.site) } } : {}) })),
      ...(more > 0 ? [{ text: O.more(more) }] : []),
    ];
    let said = shown;
    // A document's own title heading is on screen but not read out; nor are reading-path steps with no document.
    if ((id === 'purpose' || id === 'how-we-work') && shown.length > 1 && shown[0].site?.line === 1) said = shown.slice(1);
    if (id === 'path') said = shown.filter((f) => f.site?.file);
    drafts.push({
      ...head, id, template: `ob-${id}`, title: titles[id], bullets, more, notHere: id === 'path' && said.length < shown.length,
      items: said.map((f) => ({ say: factSay(id, f.text) })),
    });
  }
  drafts.push({
    ...head, id: 'close', template: 'ob-close', title: titles.close,
    bullets: [...(packFile ? [{ text: O.bullet.full(packFile) }] : []), ...(language === 'fr' ? [{ text: DRAFT_FR }] : [])],
  });
  // The pack's written summaries, then any line given for this video, each checked against its slide's facts.
  // D2: checkSpoken ignores email addresses, so every line is stripped of contact details first (required here, not at
  // the top, to keep the status and decisions kinds free of the people module).
  const { scrub } = require('../people');
  const lines = {};
  for (const sec of pack?.sections || []) if (typeof sec.summary?.text === 'string') lines[sec.id] = scrub(sec.summary.text);
  if (narrative && typeof narrative === 'object') for (const [k, v] of Object.entries(narrative)) if (typeof v === 'string' && scrub(v)) lines[k] = scrub(v);
  const { slides, rejected, aiToneLines } = assemble(drafts, { language, narrative: lines, say, limits: ONBOARDING_LIMITS });
  const files = [...new Set(drafts.flatMap((d) => (d.items ? (sections.get(d.id)?.facts || []).map((f) => f.site?.file).filter(Boolean) : [])))];
  return {
    schemaVersion: 1, kind: 'onboarding', audience: 'newcomer', language, project, role: pack?.role || null, roleName, statusDate,
    generatedAt: new Date().toISOString(), voice,
    sources: [...(packFile ? [{ kind: 'Ten-minute version', file: packFile }] : []), ...files.map((file) => ({ file }))],
    slides, dropped, rejected, aiToneLines,
  };
}

module.exports = { buildStatusBriefing, buildDecisionBriefing, buildOnboardingBriefing, checkSpoken, templates, fmtDate, factsOf, words, assemble, LIMITS, ONBOARDING_LIMITS, DEFAULT_SAY };
