// Lumen server: New here? (plan 31). A person's reading path through the notebook's own documents, with their progress
// (data/onboarding.json, per person and notebook folder), quizzes taken one question at a time (answers are checked here
// and never sent before the person answers), the program's terms and who to ask. Everything shown is read by code from
// the folder (tools/onboarding.js, tools/terms.js, tools/people.js); names and terms carry where they were found, and no
// email address or phone number is ever returned.
const fs = require('fs');
const path = require('path');
const { resolveWorkspace, workspaceFile, samePath } = require('../workspace');
const { json, send } = require('../http-util');
const store = require('../../store');
const onboarding = require('../../../tools/onboarding');
const governance = require('../../../tools/governance');
const snapshot = require('../../../tools/snapshot');
const peopleTools = require('../../../tools/people');
const termTools = require('../../../tools/terms');
const mapStore = require('../../../tools/program-map/store');

const { scrub } = peopleTools;
const ID_IN_QUERY = /\b[A-Za-z]{1,6}-\d+\b/;
const MAX_QUERY = 200;
const person = () => String(store.settings.get().userName || '').trim();
const pathList = () => onboarding.storedPaths().map((p) => ({ id: p.id, name: p.name, emoji: p.emoji || '' }));
const isFolderStep = (s) => /-folder$/.test((s.find && s.find.kind) || '');

// This person's record for the folder; created on first use. Older records may lack steps or quizzes.
function recordFor(ws) {
  const who = person();
  const found = store.onboarding.all().find((r) => r && r.workspace && samePath(r.workspace, ws) && String(r.person || '') === who);
  return tidy(found || store.onboarding.upsert({ workspace: ws, person: who, role: null, steps: {}, quizzes: {} }));
}
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const tidy = (rec) => ({ ...rec, steps: isObj(rec.steps) ? rec.steps : {}, quizzes: isObj(rec.quizzes) ? rec.quizzes : {} });
const shownRecord = (r) => ({ id: r.id, workspace: r.workspace, person: r.person, role: r.role || null, steps: r.steps, quizzes: r.quizzes });

// The patterns a step looked for, as words: "\\bPID\\b" PID, "risk (log|register)" risk log or register, "\\.mpp$" ending .mpp,
// "dev(eloper)?[ -]?pack" developer pack, "\\bTDD\\b.*security" TDD and security. A pattern that matches the start of a
// word ("traceab") is shown as the whole word.
const WHOLE = { traceab: 'traceability' };
function plainPattern(p) {
  let s = String(p || '');
  const end = /\$$/.test(s);
  s = s.replace(/\\b/g, '').replace(/^\^|\$$/g, '').replace(/\\\./g, '.').replace(/\.\*/g, ' and ').replace(/\[ -\]\?/g, ' ')
    .replace(/\(([^()|]*)\)\?/g, '$1').replace(/\(([^()]*)\)/g, (m, a) => a.split('|').join(' or '))
    .replace(/(\w)\?/g, '$1').replace(/[?\\]/g, '').replace(/\s+/g, ' ').trim();
  s = s.split(' ').map((w) => WHOLE[w.toLowerCase()] || w).join(' ');
  return end && s.startsWith('.') ? `ending ${s}` : s;
}

// A document's fingerprint for "Updated since you read it": its hash, or null for a folder or a file that isn't there.
async function hashOf(ws, rel) {
  if (!rel) return null;
  const fp = await snapshot.fingerprint(path.resolve(ws, rel)).catch(() => null);
  return fp ? fp.hash : null;
}

// The role's path with the files found, merged with the person's progress and the quizzes saved for each file.
async function pathView(ws, rolePath, rec) {
  const { steps } = await onboarding.resolvePath(ws, rolePath);
  const out = [];
  for (const s of steps) {
    const folder = isFolderStep(s);
    const done = rec.steps[s.id];
    let updatedSinceDone = false;
    if (done && s.file) {
      if (done.file && done.file !== s.file) updatedSinceDone = true; // another document is now the one to read
      else if (done.hashAtDone) { const now = await hashOf(ws, s.file); updatedSinceDone = !!now && now !== done.hashAtDone; }
    }
    const found = s.file && !folder ? onboarding.findQuiz(ws, s.file) : null;
    const quiz = goodQuiz(found) ? found : null;
    const taken = quiz ? rec.quizzes[quiz.source] : null;
    out.push({
      id: s.id, title: s.title, why: s.why, minutes: Number(s.minutes) || 0, status: s.status, folder,
      ...(s.file ? { file: s.file } : { tried: ((s.find && s.find.patterns) || []).map(plainPattern).filter(Boolean) }),
      done: !!done, ...(done ? { doneAt: done.doneAt } : {}), updatedSinceDone,
      quiz: quiz && Array.isArray(quiz.questions) && quiz.questions.length ? { questions: quiz.questions.length, ...(taken && taken.takenAt ? { score: taken.score, total: taken.total, takenAt: taken.takenAt } : {}) } : null,
    });
  }
  return out;
}

// A quiz file Lumen can ask from: every question has its text, four choices and the right one (a hand-edited file
// may not).
const goodQuestion = (q) => isObj(q) && typeof q.q === 'string' && Array.isArray(q.choices) && q.choices.length === 4
  && q.choices.every((c) => typeof c === 'string') && isIndex(q.answer, 0, 3);
const goodQuiz = (quiz) => !!quiz && typeof quiz.source === 'string' && Array.isArray(quiz.questions) && quiz.questions.length > 0 && quiz.questions.every(goodQuestion);
const NO_QUIZ = 'There is no quiz for that document in your project folder.';
const BAD_QUIZ = "This document's quiz file can't be read. Make the quiz again.";
// The saved quiz for a file in the folder: { quiz } or { status, error }.
function quizFor(ws, file) {
  if (!workspaceFile(file, ws)) return { status: 404, error: NO_QUIZ };
  const quiz = onboarding.findQuiz(ws, file);
  if (!quiz) return { status: 404, error: NO_QUIZ };
  return goodQuiz(quiz) ? { quiz } : { status: 400, error: BAD_QUIZ };
}
const askable = (q) => ({ q: scrub(q && q.q), choices: (Array.isArray(q && q.choices) ? q.choices : []).map(scrub) });

// The ten-minute version saved for a role, with only the fields the page shows (texts cleared of contact details again,
// since anyone may have edited the file).
function packFor(ws, rolePath) {
  const { json: rel, md } = onboarding.packPath(rolePath.name || rolePath.id);
  if (!workspaceFile(rel, ws)) return { file: rel, md, pack: null };
  let p;
  try { p = JSON.parse(fs.readFileSync(path.resolve(ws, rel), 'utf8')); } catch { p = null; }
  if (!p || p.schemaVersion !== 1 || !Array.isArray(p.sections)) return { file: rel, md, pack: null };
  const site = (s) => (s && typeof s === 'object' && typeof s.file === 'string' ? { file: s.file, ...(s.at ? { at: String(s.at) } : {}), ...(s.heading ? { heading: scrub(s.heading) } : {}), ...(Number.isInteger(s.line) ? { line: s.line } : {}) } : null);
  return {
    file: rel, md,
    pack: {
      project: scrub(p.project), roleName: scrub(p.roleName || p.role), builtAt: String(p.builtAt || ''),
      missing: Array.isArray(p.missing) ? p.missing.map(String) : [],
      sections: p.sections.filter((s) => s && typeof s === 'object').map((s) => ({
        id: String(s.id || ''), title: scrub(s.title),
        facts: (Array.isArray(s.facts) ? s.facts : []).map((f) => ({ text: scrub(f && f.text), site: site(f && f.site) })),
        ...(s.summary && s.summary.text ? { summary: { text: scrub(s.summary.text), label: 'Summary written by Lumen' } } : {}),
      })),
    },
  };
}

// Whether Home offers the page: the folder has a Knowledge folder at the top or a Knowledge Inventory workbook.
function hasKnowledge(ws) {
  try {
    if (fs.readdirSync(ws, { withFileTypes: true }).some((e) => e.isDirectory() && e.name.toLowerCase() === 'knowledge')) return true;
    return governance.listFiles(ws, /\.xlsx$/i).some((f) => onboarding.INVENTORY_NAME.test(path.basename(f)));
  } catch { return false; }
}

const isIndex = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, m }) {
  if (resource !== 'onboarding') return;

  if (!rid && m === 'PATCH') {
    const body = await json(req);
    const ws = await resolveWorkspace(body.workspace);
    const rec = recordFor(ws);
    if (body.role !== undefined) {
      const rolePath = onboarding.findPath(body.role);
      if (!rolePath) return send(res, 400, { error: 'Choose one of the roles in the list.' });
      rec.role = rolePath.id;
    }
    if (body.step !== undefined) {
      const st = body.step;
      if (!st || typeof st !== 'object' || typeof st.id !== 'string' || typeof st.done !== 'boolean') return send(res, 400, { error: 'Say which step and whether it is done.' });
      const rolePath = rec.role && onboarding.findPath(rec.role);
      if (!rolePath) return send(res, 400, { error: 'Choose your role first.' });
      const found = rolePath.steps.find((s) => s.id === st.id);
      if (!found) return send(res, 400, { error: 'That step isn\'t on your reading path.' });
      let entry = null;
      if (st.done) {
        // The file is the one found now, never one the page names; its fingerprint shows later changes.
        const resolved = (await onboarding.resolvePath(ws, { ...rolePath, steps: [found] })).steps[0];
        entry = { doneAt: new Date().toISOString(), file: resolved.file || null, hashAtDone: isFolderStep(found) ? null : await hashOf(ws, resolved.file) };
      }
      // Another tick may have been saved while the file was looked at: read the record again and change only this step.
      const fresh = tidy(store.onboarding.get(rec.id) || rec);
      const steps = { ...fresh.steps };
      if (entry) steps[st.id] = entry; else delete steps[st.id];
      rec.steps = steps;
    }
    return send(res, 200, { record: shownRecord(tidy(store.onboarding.upsert({ id: rec.id, role: rec.role, ...(body.step !== undefined ? { steps: rec.steps } : {}) }))) });
  }

  if (rid === 'quiz' && action === 'answer' && m === 'POST') {
    const body = await json(req);
    const ws = await resolveWorkspace(body.workspace);
    const { quiz, status, error } = quizFor(ws, body.file);
    if (!quiz) return send(res, status, { error });
    const total = quiz.questions.length;
    if (!isIndex(body.n, 1, total)) return send(res, 400, { error: `Say which question, from 1 to ${total}.` });
    if (!isIndex(body.choice, 0, 3)) return send(res, 400, { error: 'Choose one of the four answers.' });
    const q = quiz.questions[body.n - 1];
    const rec = recordFor(ws);
    const entry = isObj(rec.quizzes[quiz.source]) ? { ...rec.quizzes[quiz.source] } : {};
    const answers = isObj(entry.answers) ? { ...entry.answers } : {};
    // The first answer to each question in a round stands (a round starts when the quiz is opened): sending it again
    // gives the same result and changes nothing. The score is stored when the last question is first answered.
    const repeat = typeof answers[body.n] === 'boolean';
    const correct = repeat ? answers[body.n] : q.answer === body.choice;
    if (!repeat) {
      answers[body.n] = correct;
      entry.answers = answers;
      if (body.n === total) Object.assign(entry, { score: Object.values(answers).filter((v) => v === true).length, total, takenAt: new Date().toISOString() });
      store.onboarding.upsert({ id: rec.id, quizzes: { ...rec.quizzes, [quiz.source]: entry } });
    }
    const finished = body.n === total && entry.takenAt ? { score: entry.score, total: entry.total, takenAt: entry.takenAt } : null;
    const site = q.site && typeof q.site === 'object' ? { file: String(q.site.file || quiz.source), ...(q.site.heading ? { heading: scrub(q.site.heading) } : {}), ...(Number.isInteger(q.site.line) ? { line: q.site.line } : {}) } : { file: quiz.source };
    return send(res, 200, { correct, right: q.answer, quote: scrub(q.quote), site, ...(finished ? { finished } : {}) });
  }

  if (m !== 'GET') return;
  const ws = await resolveWorkspace(url.searchParams.get('workspace'));
  const q = String(url.searchParams.get('q') || '').trim().slice(0, MAX_QUERY);

  if (!rid) return send(res, 200, { workspace: ws, record: shownRecord(recordFor(ws)), paths: pathList() });
  if (rid === 'offer') return send(res, 200, { show: hasKnowledge(ws) });
  if (rid === 'path' || rid === 'pack') {
    const rec = recordFor(ws);
    const rolePath = onboarding.findPath(url.searchParams.get('role') || rec.role || '');
    if (!rolePath) return send(res, 400, { error: 'Choose one of the roles in the list.' });
    if (rid === 'pack') return send(res, 200, { workspace: ws, role: rolePath.id, ...packFor(ws, rolePath) });
    return send(res, 200, { workspace: ws, role: rolePath.id, name: rolePath.name, steps: await pathView(ws, rolePath, rec) });
  }
  if (rid === 'terms') {
    const { terms, conflicts } = await termTools.readTerms(ws);
    if (q) return send(res, 200, { query: q, terms: termTools.lookupTerm(terms, q).slice(0, 50), conflicts: conflicts.filter((c) => termTools.lookupTerm([c], q).length) });
    return send(res, 200, { count: terms.length, terms: terms.slice(0, 100), conflicts });
  }
  if (rid === 'people') {
    if (!q) return send(res, 200, { query: '', results: [], roles: [] });
    const { people, roleOwners } = await peopleTools.readPeople(ws);
    const map = ID_IN_QUERY.test(q) ? mapStore.load(ws) : null;
    return send(res, 200, { query: q, results: peopleTools.whoToAsk(people, q, map ? { map } : {}), roles: peopleTools.rolesToAsk(roleOwners, q) });
  }
  if (rid === 'quiz' && !action) {
    const { quiz, status, error } = quizFor(ws, url.searchParams.get('file'));
    if (!quiz) return send(res, status, { error });
    // Opening the quiz starts a new round; the last score stays until the new round's last answer.
    const rec = recordFor(ws);
    const prev = isObj(rec.quizzes[quiz.source]) ? rec.quizzes[quiz.source] : {};
    const { answers, ...kept } = prev;
    store.onboarding.upsert({ id: rec.id, quizzes: { ...rec.quizzes, [quiz.source]: kept } });
    return send(res, 200, { file: quiz.source, path: quiz.path, questions: quiz.questions.map(askable) });
  }
};
