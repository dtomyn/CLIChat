// Lumen front-end: New here? (plan 31, #/onboarding). A reading path for the person's role through the notebook's own
// documents, with Done ticks that last and "Updated since you read it"; quizzes taken one question at a time (the server
// checks each answer, lib/server/routes/onboarding.js); the ten-minute version; the program's terms; who to ask.
// Every person and term is shown with where it was found. Everything read from the documents goes in escaped.
// (The first-run welcome is onboarding.js; this page is a different thing.)
import { $, api, baseName, esc, toast } from './utils.js';
import { S } from './state.js';
import { go, setNav } from './router.js';
import { icon } from './icons.js';
import { sendMessage } from './streaming.js';
import { saveSettings } from './main.js';

const GUIDE = 'program-guide';
const TABS = [['path', 'Reading path'], ['pack', 'Ten-minute version'], ['terms', 'Terms'], ['people', 'Who to ask']];
const HOW = {
  'owner-line': 'named as owner, author or approver', approved: 'approved it', published: 'approved it for publishing',
  'raid-owner': 'owns the RAID item', 'plan-resource': 'works on it in the plan', capacity: 'role on the team',
  control: 'responsible for the control', backlog: 'assigned the work', map: 'owns an item that refers to it', role: 'named with this role',
};

// What the page shows, kept while it is drawn again (refreshView in main.js); started over for another folder.
const blank = () => ({ ws: null, paths: [], record: null, role: '', steps: null, tab: 'path', pack: undefined, termQ: '', terms: null, peopleQ: '', people: null, quiz: null, loading: false });
const O = blank();
const qs = (extra = '') => `?workspace=${encodeURIComponent(O.ws || '')}${extra}`;
const guide = () => (S.assistants.some((a) => a.id === GUIDE) ? GUIDE : 'lumen');
const fullPath = (file) => (/^([a-z]:|[\\/])/i.test(file) ? file : `${O.ws}/${file}`);
const roleName = () => O.paths.find((p) => p.id === O.role)?.name || '';

// "Ways of Working.md › Definition of Ready (line 19)", "Glossary.xlsx › Terms!A4".
function where(site) {
  if (!site || !site.file) return '';
  const at = site.at || site.heading || '';
  return `${baseName(site.file)}${at ? ` › ${at}` : ''}${site.line ? ` (line ${site.line})` : ''}`;
}
const siteHTML = (site) => { const w = where(site); return w ? `<span class="ob-site" title="${esc(site.file)}">${esc(w)}</span>` : ''; };
const openBtn = (file, label = 'Open') => `<button class="btn ghost sm" data-ob-open="${esc(file)}" title="Open ${esc(file)}">${icon('external')}${esc(label)}</button>`;

async function renderOnboardingPage() {
  const opening = S.view !== 'onboarding';
  S.view = 'onboarding'; setNav('onboarding');
  const ws = S.settings?.workspace || '';
  if (O.ws !== ws) Object.assign(O, blank(), { ws });
  draw();
  if (opening || !O.record) await load();
}

async function load() {
  const ws = O.ws;
  O.loading = true;
  try {
    const r = await api(`/api/onboarding${qs()}`);
    if (O.ws !== ws) return;
    O.paths = r.paths; O.record = r.record; O.role = r.record.role || '';
    if (O.role) await loadPath();
    if (O.tab === 'pack' && O.role) await loadPack();
  } catch (e) { toast(e.message, 'alert'); }
  finally { if (O.ws === ws) { O.loading = false; if (S.view === 'onboarding') draw(); } }
}
async function loadPath() {
  const r = await api(`/api/onboarding/path${qs(`&role=${encodeURIComponent(O.role)}`)}`);
  if (r.workspace && r.role === O.role) O.steps = r.steps;
}
async function loadPack() {
  O.pack = await api(`/api/onboarding/pack${qs(`&role=${encodeURIComponent(O.role)}`)}`);
}

function draw() {
  const folder = baseName(O.ws || '') || 'your notebook';
  $('#view').innerHTML = `<div class="page"><div class="page-inner ob-page">
    <div class="page-head"><div><h1>New here?</h1><p>A reading path for your role through the documents in <b>${esc(folder)}</b>, the ten-minute version of the program, its terms, who to ask, and short quizzes to check what you've read.</p>
      ${cardHidden(O.ws) ? `<p class="ob-card-note">The “Start here” card is hidden on Home for this folder. <button class="link ob-link-btn" data-ob-show-card>Show on Home</button></p>` : ''}</div>
      <label class="ob-role"><span>Your role</span><select class="select" id="obRole" aria-label="Your role">
        <option value="">Choose your role…</option>
        ${O.paths.map((p) => `<option value="${esc(p.id)}"${p.id === O.role ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label></div>
    <div class="tabs">${TABS.map(([id, label]) => `<button class="tab${O.tab === id ? ' active' : ''}" data-ob-tab="${id}">${label}</button>`).join('')}</div>
    <div id="obBody">${O.tab === 'pack' ? packHTML() : O.tab === 'terms' ? termsHTML() : O.tab === 'people' ? peopleHTML() : pathHTML()}</div>
  </div></div>`;
  bind();
}
const spinner = () => '<div class="conv-empty"><span class="spinner" style="width:18px;height:18px"></span></div>';

// ---------- Reading path ----------
function pathHTML() {
  if (!O.record) return spinner();
  if (!O.role) return '<p class="muted ob-none">Choose your role above to see your reading path.</p>';
  if (!O.steps) return spinner();
  const total = O.steps.reduce((n, s) => n + s.minutes, 0);
  const done = O.steps.filter((s) => s.done).reduce((n, s) => n + s.minutes, 0);
  const pct = total ? Math.round((done / total) * 100) : 0;
  return `<div class="ob-progress"><div class="ob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-label="Reading done"><span style="width:${pct}%"></span></div><span>${done} of ${total} min read</span></div>
    <ol class="ob-steps">${O.steps.map(stepHTML).join('')}</ol>`;
}

function stepHTML(s, i) {
  const quizOpen = O.quiz && O.quiz.step === s.id;
  const file = s.file ? `<span class="ob-file">${icon(s.folder ? 'folder' : 'file')}${esc(s.file)}</span>`
    : `<span class="ob-missing">Not in this notebook yet.${s.tried?.length ? ` Lumen looked for file names with: ${esc(s.tried.join(', '))}.` : ''}</span>`;
  const quizBtn = !s.file || s.folder ? ''
    : s.quiz ? `<button class="btn soft sm" data-ob-quiz="${esc(s.id)}">${icon('check')}Quiz me</button>${s.quiz.takenAt ? `<span class="muted ob-score">Last quiz: ${s.quiz.score} of ${s.quiz.total}</span>` : ''}`
      : `<button class="btn ghost sm" data-ob-make-quiz="${esc(s.id)}" title="Start a chat with the Program guide that writes a quiz on this document">${icon('pen')}Make a quiz</button>`;
  return `<li class="ob-step${s.done ? ' done' : ''}${s.file ? '' : ' missing'}" data-step="${esc(s.id)}">
    <label class="ob-done" title="${s.file ? 'Mark as read' : 'Nothing to read yet'}"><input type="checkbox" data-ob-done="${esc(s.id)}"${s.done ? ' checked' : ''}${s.file || s.done ? '' : ' disabled'}><span>Done</span></label>
    <div class="ob-step-main">
      <div class="ob-step-top"><span class="ob-num">${i + 1}</span><b>${esc(s.title)}</b><span class="badge">${s.minutes} min</span>${s.updatedSinceDone ? '<span class="badge warn" title="The document changed after you marked it as done">Updated since you read it</span>' : ''}</div>
      <p class="ob-why">${esc(s.why || '')}</p>
      <div class="ob-step-file">${file}</div>
      ${s.file ? `<div class="ob-step-actions">${openBtn(s.file)}<button class="btn ghost sm" data-ob-ask="${esc(s.id)}">${icon('chat')}Ask about this</button>${quizBtn}</div>` : ''}
      ${quizOpen ? quizHTML() : ''}
    </div>
  </li>`;
}

// ---------- Quiz: one question at a time; the server says whether an answer is right ----------
function quizHTML() {
  const z = O.quiz;
  if (!z.questions) return `<div class="ob-quiz">${spinner()}</div>`;
  const close = '<button class="btn ghost sm" data-ob-quiz-close>Close</button>';
  if (z.lost) {
    return `<div class="ob-quiz" aria-live="polite"><p class="ob-wrong">Lumen couldn't work out your score this time. Take the quiz again to get it.</p>
      <div class="ob-quiz-actions"><button class="btn soft sm" data-ob-quiz="${esc(z.step)}">${icon('retry')}Take it again</button>${close}</div></div>`;
  }
  if (z.finished) {
    return `<div class="ob-quiz" aria-live="polite"><p class="ob-quiz-score">You got <b>${z.finished.score} of ${z.finished.total}</b> right.</p>
      <div class="ob-quiz-actions"><button class="btn soft sm" data-ob-quiz="${esc(z.step)}">${icon('retry')}Take it again</button>${close}</div></div>`;
  }
  const q = z.questions[z.i], r = z.result, last = z.i === z.questions.length - 1;
  return `<div class="ob-quiz" aria-live="polite">
    <div class="ob-quiz-head"><span class="muted">Question ${z.i + 1} of ${z.questions.length}</span>${close}</div>
    <p class="ob-q">${esc(q.q)}</p>
    <div class="ob-choices">${q.choices.map((c, k) => {
      const cls = r ? (k === r.right ? ' right' : k === z.picked ? ' wrong' : '') : '';
      return `<button class="ob-choice${cls}" data-ob-choice="${k}"${r || z.busy ? ' disabled' : ''}>${esc(c)}</button>`;
    }).join('')}</div>
    ${z.error ? `<p class="ob-wrong" role="alert">${esc(z.error)}</p>` : ''}
    ${r ? `<div class="ob-feedback">${r.correct ? '<p class="ob-right">Right.</p>'
      : `<p class="ob-wrong">Not quite. The document says:</p><blockquote class="ob-quote">${esc(r.quote)}</blockquote>
        <div class="ob-quote-site">${siteHTML(r.site)}<button class="btn ghost sm" data-ob-open-at title="Open ${esc(where(r.site))}">${icon('external')}Open at this place</button></div>`}
      <button class="btn primary sm" data-ob-next>${last ? 'See your score' : 'Next question'}</button></div>` : ''}
  </div>`;
}

async function startQuiz(stepId) {
  const s = O.steps?.find((x) => x.id === stepId); if (!s?.file) return;
  O.quiz = { step: stepId, file: s.file, questions: null, i: 0, result: null, picked: null, finished: null };
  draw();
  try {
    const r = await api(`/api/onboarding/quiz${qs(`&file=${encodeURIComponent(s.file)}`)}`);
    if (O.quiz?.step === stepId) O.quiz.questions = r.questions;
  } catch (e) { toast(e.message, 'alert'); O.quiz = null; }
  if (S.view === 'onboarding') draw();
}

async function answer(choice) {
  const z = O.quiz; if (!z?.questions || z.result || z.busy) return;
  z.busy = true; z.picked = choice; z.error = '';
  try {
    const r = await api('/api/onboarding/quiz/answer', { method: 'POST', body: { workspace: O.ws, file: z.file, n: z.i + 1, choice } });
    if (O.quiz !== z) return;
    z.result = r;
    if (r.finished) z.done = r.finished;
  } catch (e) { if (O.quiz === z) { z.picked = null; z.error = `Lumen couldn't check that answer (${e.message}). Choose again to try once more.`; } }
  finally { z.busy = false; if (S.view === 'onboarding') draw(); }
}

async function next() {
  const z = O.quiz; if (!z?.result) return;
  if (z.i < z.questions.length - 1) { Object.assign(z, { i: z.i + 1, result: null, picked: null }); return draw(); }
  if (z.done) z.finished = z.done; else z.lost = true; // never a made-up score
  try { await loadPath(); } catch { /* the score shows on the next load */ }
  if (S.view === 'onboarding') draw();
}

// ---------- Ten-minute version ----------
function packHTML() {
  if (!O.role) return '<p class="muted ob-none">Choose your role above to see the ten-minute version for it.</p>';
  if (O.pack === undefined) return spinner();
  const make = (label) => `<button class="btn primary sm" data-ob-make-pack title="Start a chat with the Program guide that writes it into the Onboarding folder">${icon('wand')}${label}</button>`;
  const p = O.pack?.pack;
  if (!p) return `<div class="ob-empty"><p>There is no ten-minute version for ${esc(roleName())} in this notebook yet. The Program guide can write one from the program's own files, with where each fact was found.</p>${make('Make it')}</div>`;
  const built = Date.parse(p.builtAt);
  return `<div class="ob-pack">
    <div class="ob-pack-head"><div><h2>${esc(p.project)}</h2><span class="muted">For ${esc(p.roleName || roleName())}${built ? ` · made ${esc(new Date(built).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }))}` : ''}</span></div>
      <div class="ob-step-actions">${openBtn(O.pack.md, 'Open')}${make('Make it again')}<button class="btn soft sm" data-ob-make-video title="Start a chat with the Program guide that turns this into a narrated slide show with captions, saved in the Briefings folder">${icon('play')}Make a video</button></div></div>
    ${p.sections.map((s) => `<section class="ob-sec"><h3>${esc(s.title)}</h3>
      ${s.summary ? `<p class="ob-summary"><span class="badge accent">${esc(s.summary.label)}</span> ${esc(s.summary.text)}</p>` : ''}
      <ul>${s.facts.map((f) => `<li>${esc(f.text)} ${siteHTML(f.site)}</li>`).join('')}</ul></section>`).join('')}
  </div>`;
}

// ---------- Terms ----------
function termsHTML() {
  const t = O.terms;
  const conflicts = t?.conflicts || [];
  return `<div class="map-search"><input class="input" id="obTermQ" placeholder="A term or acronym, such as HIP" value="${esc(O.termQ)}" aria-label="Look up a term">
      <button class="btn primary sm" data-ob-term-find>${icon('search')}Look up</button></div>
    ${!t ? spinner() : `${conflicts.length ? `<div class="ob-conflicts"><h3>Terms with more than one meaning here</h3>
      ${conflicts.map((c) => `<div class="ob-term ob-conflict"><b>${esc(c.term)}</b><ul>${meaningsOf(c).map((m) => `<li>${esc(m.text)} <span class="ob-kind">(${m.kind === 'definition' ? 'definition' : 'spelled out'})</span> ${(m.sources || []).map(siteHTML).join(' ')}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
    ${t.terms.length ? `<div class="ob-terms">${t.terms.map((x) => `<div class="ob-term"><b>${esc(x.term)}</b>
        <span>${x.conflict ? '<i>Has more than one meaning in this notebook (see above).</i>' : esc(x.expansion || x.definition || '')}</span>
        ${x.fr?.length ? `<span class="muted">French: ${esc(x.fr.join(', '))}</span>` : ''}
        <div class="ob-sites">${(x.sources || []).slice(0, 3).map(siteHTML).join(' ')}${(x.sources || []).length > 3 ? ` <span class="muted">and ${x.sources.length - 3} more</span>` : ''}</div></div>`).join('')}</div>`
      : `<p class="muted ob-none">${O.termQ ? `No term like “${esc(O.termQ)}” in this notebook's documents.` : "No terms found in this notebook's documents yet."}</p>`}`}`;
}
// Every meaning of a term with more than one, each with where it was found (an older reply has only `expansions`).
const meaningsOf = (c) => (Array.isArray(c.meanings) ? c.meanings : (c.expansions || []).map((x) => ({ text: x.expansion, kind: 'expansion', sources: x.sources })));
async function findTerms(q) {
  O.termQ = String(q || '').trim(); O.terms = null; drawBody();
  try { O.terms = await api(`/api/onboarding/terms${qs(O.termQ ? `&q=${encodeURIComponent(O.termQ)}` : '')}`); } catch (e) { toast(e.message, 'alert'); O.terms = { terms: [], conflicts: [] }; }
  drawBody();
}

// ---------- Who to ask ----------
function peopleHTML() {
  const p = O.people;
  const why = (w) => `<li>${w.topic ? `${esc(w.topic)} · ` : ''}<span class="muted">${esc(HOW[w.how] || 'named')}</span> ${siteHTML(w.site)}</li>`;
  return `<p class="ob-note">${icon('users')}Names come from the program's own files. Lumen doesn't contact anyone.</p>
    <div class="map-search"><input class="input" id="obPeopleQ" placeholder="A topic or an ID, such as fee rules or FD-012" value="${esc(O.peopleQ)}" aria-label="Who to ask about">
      <button class="btn primary sm" data-ob-people-find>${icon('search')}Find</button></div>
    ${p === 'loading' ? spinner() : !p ? '' : !p.results.length && !p.roles.length ? `<p class="muted ob-none">No one is named for “${esc(p.query)}” in the program's own files.</p>`
      : `${p.results.map((r) => `<div class="ob-person"><b>${esc(r.name)}</b>${r.roles.length ? ` <span class="muted">${esc(r.roles.join(', '))}</span>` : ''}<ul>${r.why.map(why).join('')}</ul></div>`).join('')}
        ${p.roles.map((r) => `<div class="ob-person"><b>The ${esc(r.role)}</b> <span class="muted">named only by role</span><ul>${why(r.why)}</ul></div>`).join('')}`}`;
}
async function findPeople(q) {
  O.peopleQ = String(q || '').trim();
  if (!O.peopleQ) { O.people = null; return drawBody(); }
  O.people = 'loading'; drawBody();
  try { O.people = await api(`/api/onboarding/people${qs(`&q=${encodeURIComponent(O.peopleQ)}`)}`); } catch (e) { toast(e.message, 'alert'); O.people = null; }
  drawBody();
}

const drawBody = () => { if (S.view === 'onboarding') draw(); };

// ---------- actions ----------
async function chooseRole(role) {
  O.role = role; O.steps = null; O.pack = undefined; O.quiz = null; draw();
  if (!role) return;
  try {
    O.record = (await api('/api/onboarding', { method: 'PATCH', body: { workspace: O.ws, role } })).record;
    await loadPath();
    if (O.tab === 'pack') await loadPack();
  } catch (e) { toast(e.message, 'alert'); }
  drawBody();
}

async function markDone(id, done) {
  const s = O.steps?.find((x) => x.id === id); if (!s) return;
  s.done = done; draw(); // at once; the server's answer follows
  try {
    O.record = (await api('/api/onboarding', { method: 'PATCH', body: { workspace: O.ws, step: { id, done } } })).record;
    await loadPath();
  } catch (e) { toast(e.message, 'alert'); s.done = !done; }
  drawBody();
}

// A new chat with the Program guide and the step's document attached, a question ready to send or change.
function ask(id) {
  const s = O.steps?.find((x) => x.id === id); if (!s?.file) return;
  const agent = guide();
  S.draft = { text: `What should a ${roleName() || 'newcomer'} take away from ${baseName(s.file)}?`, attachments: s.folder ? [] : [{ name: baseName(s.file), path: fullPath(s.file) }], assistantId: agent, access: S.assistants.find((a) => a.id === agent)?.access || null };
  S.current = null;
  go('');
}

// A new chat with the Program guide that writes and saves a quiz (or the ten-minute version), sent straight away.
function startChat(text, attachments = []) {
  const agent = guide();
  S.draft = { text: '', attachments: [], assistantId: agent, access: 'edit' };
  S.current = null; S.view = 'home';
  sendMessage({ text, attachments, assistantId: agent, access: 'edit', skills: ['onboarding'] });
}
function makeQuiz(id) {
  const s = O.steps?.find((x) => x.id === id); if (!s?.file) return;
  startChat(`Write a quiz on "${baseName(s.file)}" for me: 5 questions, each with four choices, one right answer and a sentence copied word for word from the document that supports it. Then save it as a quiz on this document, and tell me how many questions were kept.`, [{ name: baseName(s.file), path: fullPath(s.file) }]);
}
function makePack() {
  if (!O.role) return;
  startChat(`Make the ten-minute version of this program for a ${roleName()} and save it in the notebook. Add a short "In short" paragraph for each section, written only from its facts, and tell me which sections were not found.`);
}
// Only offered when the ten-minute version is saved: the video narrates that saved version.
function makeVideo() {
  if (!O.role || !O.pack?.pack) return;
  startChat(`Make a narrated video of the ten-minute version of this program for a ${roleName()}, from the version saved in the notebook. Tell me which slides were left out and why, and whether I can save it as a video file.`);
}

const open = (file) => api('/api/folder/open', { method: 'POST', body: { path: file, workspace: O.ws } }).catch((e) => toast(e.message, 'alert'));

function bind() {
  const view = $('#view');
  view.onchange = (e) => {
    if (e.target.id === 'obRole') return chooseRole(e.target.value);
    if (e.target.dataset.obDone) return markDone(e.target.dataset.obDone, e.target.checked);
  };
  view.onclick = async (e) => {
    const t = e.target.closest('[data-ob-tab],[data-ob-open],[data-ob-ask],[data-ob-quiz],[data-ob-make-quiz],[data-ob-quiz-close],[data-ob-choice],[data-ob-next],[data-ob-open-at],[data-ob-make-pack],[data-ob-make-video],[data-ob-term-find],[data-ob-people-find],[data-ob-show-card]');
    if (!t || t.disabled) return;
    if (t.dataset.obTab) {
      O.tab = t.dataset.obTab; draw();
      if (O.tab === 'pack' && O.role && O.pack === undefined) { try { await loadPack(); } catch (err) { toast(err.message, 'alert'); O.pack = null; } drawBody(); }
      if (O.tab === 'terms' && !O.terms) await findTerms(O.termQ);
      return;
    }
    if (t.dataset.obOpen) return open(t.dataset.obOpen);
    if (t.dataset.obAsk) return ask(t.dataset.obAsk);
    if (t.dataset.obQuiz) return startQuiz(t.dataset.obQuiz);
    if (t.dataset.obMakeQuiz) return makeQuiz(t.dataset.obMakeQuiz);
    if (t.matches('[data-ob-quiz-close]')) { O.quiz = null; return draw(); }
    if (t.dataset.obChoice !== undefined) return answer(Number(t.dataset.obChoice));
    if (t.matches('[data-ob-next]')) return next();
    if (t.matches('[data-ob-open-at]')) return O.quiz?.result?.site?.file && open(O.quiz.result.site.file);
    if (t.matches('[data-ob-make-pack]')) return makePack();
    if (t.matches('[data-ob-make-video]')) return makeVideo();
    if (t.matches('[data-ob-term-find]')) return findTerms($('#obTermQ')?.value);
    if (t.matches('[data-ob-people-find]')) return findPeople($('#obPeopleQ')?.value);
    if (t.matches('[data-ob-show-card]')) return showCard();
  };
  view.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'obTermQ') { e.preventDefault(); findTerms(e.target.value); }
    if (e.target.id === 'obPeopleQ') { e.preventDefault(); findPeople(e.target.value); }
  };
}

// ---------- the Home card ----------
// "New to this program? Start here" when the notebook has a Knowledge folder or a Knowledge Inventory, until hidden for that
// folder. Home also has a permanent "New here?" link (home.js), so the page can always be found.
// The hidden state is per folder: settings.onboardingCardHiddenFor, a list of folders. Older settings have one flag for every
// folder (onboardingCardHidden): it still hides the card everywhere, and the next Show on Home clears it.
const folderKey = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const hiddenFolders = () => (Array.isArray(S.settings?.onboardingCardHiddenFor) ? S.settings.onboardingCardHiddenFor.filter((x) => typeof x === 'string' && x) : []);
/** Whether the card is hidden on Home for a folder (the current one when none is given). */
function cardHidden(ws = S.settings?.workspace || '') {
  return !!S.settings?.onboardingCardHidden || hiddenFolders().some((x) => folderKey(x) === folderKey(ws));
}
/** The settings change that hides the card for one folder. */
const hideCardPatch = (ws) => ({ onboardingCardHidden: false, onboardingCardHiddenFor: [...hiddenFolders().filter((x) => folderKey(x) !== folderKey(ws)), ws] });
/** The settings change that shows the card again for one folder (and clears the older flag for every folder). */
const showCardPatch = (ws) => ({ onboardingCardHidden: false, onboardingCardHiddenFor: hiddenFolders().filter((x) => folderKey(x) !== folderKey(ws)) });

async function showCard() {
  try { await saveSettings(showCardPatch(O.ws)); toast('The “Start here” card is back on Home for this folder.', 'check'); } catch (e) { toast(e.message, 'alert'); }
  if (S.view === 'onboarding') draw();
}

const offers = new Map(); // folder -> true | false | Promise
function homeCardHTML() {
  if (cardHidden()) return '<div id="obHomeCard"></div>';
  const ws = S.settings?.workspace || '';
  const known = offers.get(ws);
  if (known === undefined) {
    offers.set(ws, api(`/api/onboarding/offer?workspace=${encodeURIComponent(ws)}`).then((r) => !!r.show, () => false).then((show) => {
      offers.set(ws, show);
      const box = $('#obHomeCard');
      if (show && box && S.view === 'home' && (S.settings?.workspace || '') === ws && !cardHidden(ws)) box.innerHTML = cardInner();
    }));
  }
  return `<div id="obHomeCard">${known === true ? cardInner() : ''}</div>`;
}
const cardInner = () => `<div class="ob-home-card"><span class="ob-home-icon" aria-hidden="true">🧭</span>
  <div class="ob-home-text"><b>New to this program? Start here</b><span>A reading path for your role through the program's own documents, the ten-minute version, its terms and who to ask.</span></div>
  <button class="btn primary sm" data-go="onboarding">Start here</button>
  <button class="icon-btn" data-ob-hide-card title="Hide for this folder (New here? stays on Home)" aria-label="Hide for this folder">${icon('x')}</button></div>`;

export { cardHidden, hideCardPatch, homeCardHTML, renderOnboardingPage, showCardPatch };
