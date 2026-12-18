// Tour chapter definitions: the shape of tour/chapters/NN-<slug>.json, and a validator for it. Pure (no DOM, no Node
// APIs), so the capture build (scripts/build-tour.js), the browser guide (tour/guide.js) and node --test share it.
// The capture build and the guide implement exactly the shapes documented here; validateChapter rejects anything else.
//
// CHAPTER  { id, title, blurb, minutes, setup, start, roam, steps }
//   id        "NN-<slug>": the file name without .json. NN (01, 02, ...) is the chapter's position in index.json,
//             used in URLs and data files.
//   title     the chapter's name on its landing card and in the tour bar. blurb: one line for the card.
//   minutes   about how long it takes (a whole number).
//   setup     the starting state the capture build creates before step 1:
//     demo        "crm" (Contoso CRM Migration demo) or "aidlc" (Online Permit Renewal sample), installed as the notebook.
//     onboarded   false: the first-run welcome opens.
//     access      "chat" | "read" | "edit": the default for what Lumen may do with files.
//     ado         true: the Azure DevOps connection (the offline stand-in, ADO_MOCK) is set up first, with no steps for it.
//     copy        [{ from, ageSeconds }]: repo files copied into the notebook folder under the same file name, with their
//                 modified time set ageSeconds ago (file lists sort newest first, and prompts name files in that order).
//     history     true: chats, prompt runs and 👍/👎 are built first, so Insights has something to show
//                 and there are chats to delete and restore.
//   start     always "#/" (home). The tour page (tour/shim.js) loads before the app routes and can't move it elsewhere,
//             so a chapter that should begin on another page gets there with its first steps.
//   roam      pages captured before step 1 and after every step, so roaming shows the app as it is at the current step
//             (before the step's action, as it was before it): app hashes, or the pseudo-routes "#settings" (opened by
//             clicking #settingsBtn) and "#notebook" (clicking #filesNavBtn).
//   steps     [STEP, ...], in order.
//
// STEP  { target, text, why, action, until?, suggested? }
//   target    the element the guide bubble points at (a selector).
//   text      what to do, in one or two short sentences. why: why it matters to the evaluator, one or two sentences.
//   action    what the evaluator does (the guide waits for it; Skip and the capture walker perform it):
//     null                        an explanation: the step completes when the evaluator clicks Next. No `until`.
//     { click: sel }              click sel.
//     { fill: sel, value }        put value in the field sel. The guide puts it there when the step shows, as if typed
//                                 (an input event follows, so the app reacts), the evaluator may change it, and the
//                                 step completes on Next. The walker fills it in.
//     { press: key, on: sel }     press key (a Playwright key name, e.g. "Enter") with the focus in sel.
//     { select: sel, value }      choose the option of sel whose value or visible text is value (as Playwright's
//                                 selectOption does).
//     { upload: sel, file }       give the file input sel the repo file `file` (a path relative to the repo root).
//   until     required when action is not null: what the walker waits for after the action, and what the guide waits
//             for before it moves on. Exactly one of:
//     { visible: sel }            an element matching sel is visible.
//     { hidden: sel }             no element matching sel is visible (or none exists).
//     { replyDone: true }         the chat reply has finished streaming.
//     { hash: prefix }            location.hash starts with prefix.
//     { text: { selector, contains } }   the element's text includes contains.
//   suggested what the demo can answer at this step:
//     "<prompt>"                  the question this step sends; the "suggested questions" note offers it.
//     { "<field selector>": "<value>", ... }   form values; "Use the suggested values" puts them back (checkboxes take
//                                 "true" or "false"). A fill outside the message box (#input) needs one, and it must
//                                 hold the fill's own field and value.
//
// Selectors are plain CSS (document.querySelector), never Playwright-only syntax (:has-text, text=, >>, ...), because
// the guide in the browser resolves them too. Text the evaluator reads never says "CLI", "session" or "token".

const CHAPTER_KEYS = ['id', 'title', 'blurb', 'minutes', 'setup', 'start', 'roam', 'steps'];
const SETUP_KEYS = ['demo', 'onboarded', 'access', 'ado', 'copy', 'history'];
const STEP_KEYS = ['target', 'text', 'why', 'action', 'until', 'suggested'];
const DEMOS = ['crm', 'aidlc'];
const ACCESS = ['chat', 'read', 'edit'];
const PSEUDO_ROUTES = ['#settings', '#notebook'];
// Each action: its verb and the other fields it takes (with a check for each).
const ACTIONS = {
  click: {},
  fill: { value: (v) => typeof v === 'string' },
  press: { on: (v) => isSelector(v) },
  select: { value: (v) => typeof v === 'string' && v !== '' },
  upload: { file: (v) => nonEmpty(v) && !/^([a-z]:|[\\/])/i.test(v) && !v.split(/[\\/]/).includes('..') },
};
const UNTIL = ['visible', 'hidden', 'replyDone', 'hash', 'text'];
export const FORBIDDEN_WORDS = /\b(CLI|session|token)s?\b/i;
const PLAYWRIGHT_ONLY = /:has-text\(|:text(-is|-matches)?\(|:visible\b|:nth-match\(|>>|^\s*(text|css|xpath|id|data-testid)=|^\s*\/\//;

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const nonEmpty = (x) => typeof x === 'string' && x.trim() !== '';
const isSelector = (x) => nonEmpty(x) && !PLAYWRIGHT_ONLY.test(x);
const isAppRoute = (x) => typeof x === 'string' && /^#\/[\w/-]*$/.test(x);
const unknown = (o, allowed) => Object.keys(o).filter((k) => !allowed.includes(k));

function checkText(err, where, value) {
  if (!nonEmpty(value)) return err(`${where} is missing`);
  if (FORBIDDEN_WORDS.test(value)) err(`${where} says "${FORBIDDEN_WORDS.exec(value)[0]}": use plain language`);
}

function checkSetup(err, s) {
  if (!isObject(s)) return err('setup is missing');
  for (const k of unknown(s, SETUP_KEYS)) err(`setup has an unknown field "${k}"`);
  if (!DEMOS.includes(s.demo)) err(`setup.demo must be one of ${DEMOS.join(', ')}`);
  if (typeof s.onboarded !== 'boolean') err('setup.onboarded must be true or false');
  if (!ACCESS.includes(s.access)) err(`setup.access must be one of ${ACCESS.join(', ')}`);
  if (typeof s.ado !== 'boolean') err('setup.ado must be true or false');
  if (typeof s.history !== 'boolean') err('setup.history must be true or false');
  if (!Array.isArray(s.copy)) return err('setup.copy must be a list');
  s.copy.forEach((c, i) => {
    if (!isObject(c) || unknown(c, ['from', 'ageSeconds']).length) return err(`setup.copy[${i}] must be { from, ageSeconds }`);
    if (!nonEmpty(c.from) || /^([a-z]:|[\\/])/i.test(c.from) || c.from.split(/[\\/]/).includes('..')) err(`setup.copy[${i}].from must be a path inside the repo`);
    if (!Number.isFinite(c.ageSeconds) || c.ageSeconds < 0) err(`setup.copy[${i}].ageSeconds must be a number of seconds (0 or more)`);
  });
}

function checkAction(err, where, a) {
  if (a === null) return null;
  if (!isObject(a)) { err(`${where}.action must be an object or null`); return null; }
  const verbs = Object.keys(a).filter((k) => k in ACTIONS);
  if (verbs.length !== 1) { err(`${where}.action must have exactly one of ${Object.keys(ACTIONS).join(', ')}`); return null; }
  const verb = verbs[0];
  if (!isSelector(a[verb]) && verb !== 'press') err(`${where}.action.${verb} must be a plain CSS selector`);
  if (verb === 'press' && !nonEmpty(a.press)) err(`${where}.action.press must name a key`);
  for (const k of unknown(a, [verb, ...Object.keys(ACTIONS[verb])])) err(`${where}.action has an unknown field "${k}" for ${verb}`);
  for (const [k, ok] of Object.entries(ACTIONS[verb])) if (!ok(a[k])) err(`${where}.action.${k} is missing or not valid for ${verb}`);
  return verb;
}

function checkUntil(err, where, u) {
  if (!isObject(u)) return err(`${where}.until is required when the step has an action`);
  const keys = Object.keys(u);
  if (keys.length !== 1 || !UNTIL.includes(keys[0])) return err(`${where}.until must have exactly one of ${UNTIL.join(', ')}`);
  const [k] = keys;
  if ((k === 'visible' || k === 'hidden') && !isSelector(u[k])) err(`${where}.until.${k} must be a plain CSS selector`);
  if (k === 'replyDone' && u.replyDone !== true) err(`${where}.until.replyDone must be true`);
  if (k === 'hash' && !(typeof u.hash === 'string' && u.hash.startsWith('#'))) err(`${where}.until.hash must start with #`);
  if (k === 'text' && !(isObject(u.text) && !unknown(u.text, ['selector', 'contains']).length && isSelector(u.text.selector) && nonEmpty(u.text.contains))) {
    err(`${where}.until.text must be { selector, contains }`);
  }
}

function checkSuggested(err, where, step, verb) {
  const s = step.suggested;
  const formFill = verb === 'fill' && step.action.fill !== '#input';
  if (s === undefined) { if (formFill) err(`${where} fills a form field, so it needs suggested values`); return; }
  if (typeof s === 'string') {
    if (!nonEmpty(s)) err(`${where}.suggested must not be empty`);
    if (formFill) err(`${where} fills a form field, so its suggested must be form values`);
    return;
  }
  if (!isObject(s) || !Object.keys(s).length) return err(`${where}.suggested must be a prompt or form values`);
  for (const [sel, v] of Object.entries(s)) {
    if (!isSelector(sel)) err(`${where}.suggested field "${sel}" must be a plain CSS selector`);
    if (typeof v !== 'string') err(`${where}.suggested value for "${sel}" must be text`);
  }
  if (formFill && s[step.action.fill] !== step.action.value) err(`${where}.suggested must hold the filled field with the same value`);
}

function checkStep(err, step, i) {
  const where = `step ${i + 1}`;
  if (!isObject(step)) return err(`${where} must be an object`);
  for (const k of unknown(step, STEP_KEYS)) err(`${where} has an unknown field "${k}"`);
  if (!isSelector(step.target)) err(`${where}.target must be a plain CSS selector`);
  checkText(err, `${where}.text`, step.text);
  checkText(err, `${where}.why`, step.why);
  if (!('action' in step)) return err(`${where}.action is missing (use null for an explanation step)`);
  const verb = checkAction(err, where, step.action);
  if (step.action === null) { if ('until' in step) err(`${where}.until is only for steps with an action (an explanation completes on Next)`); }
  else checkUntil(err, where, step.until);
  checkSuggested(err, where, step, verb);
}

// Returns error messages; empty when the chapter is valid.
export function validateChapter(ch) {
  const errors = [];
  const err = (m) => { errors.push(m); };
  if (!isObject(ch)) return ['the chapter must be an object'];
  for (const k of unknown(ch, CHAPTER_KEYS)) err(`the chapter has an unknown field "${k}"`);
  if (!(typeof ch.id === 'string' && /^\d\d-[a-z0-9]+(-[a-z0-9]+)*$/.test(ch.id))) err('id must look like "03-plan-questions"');
  checkText(err, 'title', ch.title);
  checkText(err, 'blurb', ch.blurb);
  if (!(Number.isInteger(ch.minutes) && ch.minutes > 0)) err('minutes must be a whole number above 0');
  checkSetup(err, ch.setup);
  if (ch.start !== '#/') err('start must be "#/" (home): chapters always open at home');
  if (!Array.isArray(ch.roam)) err('roam must be a list');
  else ch.roam.forEach((r, i) => { if (!isAppRoute(r) && !PSEUDO_ROUTES.includes(r)) err(`roam[${i}] must be an app hash such as "#/assistants", "#settings" or "#notebook"`); });
  if (!Array.isArray(ch.steps) || !ch.steps.length) err('steps must be a non-empty list');
  else ch.steps.forEach((s, i) => checkStep(err, s, i));
  return errors;
}
