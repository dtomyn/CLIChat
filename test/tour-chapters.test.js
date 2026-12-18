// The GitHub Pages tour's chapter definitions (tour/chapters/*.json) and their validator (tour/lib/chapters.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { keyOf } = require('../providers/recorder.js');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'tour', 'chapters');
const IDS = ['01-find-your-way', '02-chat-and-stream', '03-plan-questions', '04-update-and-tracker', '05-guided-tasks',
  '06-agents', '07-azure-devops', '08-lifecycle-run', '09-insights-and-scheduling', '10-safety-nets'];
const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const index = () => readJSON(path.join(DIR, 'index.json'));
const chapters = () => index().chapters.map((e) => readJSON(path.join(DIR, e.file)));
const chapter = (id) => chapters().find((c) => c.id === id);

// A small valid chapter to break in the validator tests.
const sample = () => ({
  id: '01-sample', title: 'Sample', blurb: 'A sample chapter.', minutes: 3,
  setup: { demo: 'crm', onboarded: true, access: 'read', ado: false, copy: [], history: false },
  start: '#/', roam: ['#/assistants', '#settings'],
  steps: [
    { target: '#newChatBtn', text: 'Click New chat.', why: 'Every chat starts here.', action: { click: '#newChatBtn' }, until: { hash: '#/' } },
    { target: '.greeting', text: 'This is home.', why: 'You start here.', action: null },
  ],
});

test('every chapter in index.json validates', async () => {
  const { validateChapter } = await import('../tour/lib/chapters.js');
  for (const ch of chapters()) assert.deepStrictEqual(validateChapter(ch), [], ch.id);
});

test('the chapters in order', () => {
  const entries = index().chapters;
  assert.deepStrictEqual(entries.map((e) => e.id), IDS);
  for (const e of entries) {
    assert.strictEqual(e.file, `${e.id}.json`);
    const ch = readJSON(path.join(DIR, e.file));
    // The landing card and the chapter agree.
    assert.deepStrictEqual({ id: ch.id, title: ch.title, blurb: ch.blurb, minutes: ch.minutes }, { id: e.id, title: e.title, blurb: e.blurb, minutes: e.minutes }, e.id);
  }
});

test('validator rejects a step without why', async () => {
  const { validateChapter } = await import('../tour/lib/chapters.js');
  const ch = sample();
  assert.deepStrictEqual(validateChapter(ch), []);
  delete ch.steps[0].why;
  const errors = validateChapter(ch);
  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => /why/.test(e)), errors.join('\n'));
});

test('validator rejects shapes the walker and the guide do not know', async () => {
  const { validateChapter } = await import('../tour/lib/chapters.js');
  const broken = (mutate) => { const ch = sample(); mutate(ch); return validateChapter(ch); };
  assert.notDeepStrictEqual(broken((c) => { c.setup.demo = 'data'; }), []);
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].action = { hover: '#newChatBtn' }; }), []);
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].action = { click: '#a', fill: '#b', value: 'x' }; }), []);
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].action = { press: 'Enter' }; }), [], 'press needs "on"');
  assert.notDeepStrictEqual(broken((c) => { delete c.steps[0].until; }), [], 'an action needs until');
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].until = { visible: '#a', hidden: '#b' }; }), []);
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].until = { replyDone: false }; }), []);
  assert.notDeepStrictEqual(broken((c) => { c.steps[1].until = { visible: '#a' }; }), [], 'an explanation step completes on Next');
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].action = { click: 'button:has-text("Start")' }; }), [], 'Playwright-only selector');
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].action = { fill: '.modal [data-field="status"]', value: 'x' }; }), [], 'a form fill needs suggested values');
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].text = 'Your session starts here.'; }), [], 'forbidden word');
  assert.notDeepStrictEqual(broken((c) => { c.roam.push('settings'); }), []);
  // The tour page can't move the app off home once it has routed, so every chapter starts there.
  assert.notDeepStrictEqual(broken((c) => { c.start = '#/assistants'; }), [], 'a start other than home');
  assert.notDeepStrictEqual(broken((c) => { delete c.start; }), [], 'no start');
  assert.notDeepStrictEqual(broken((c) => { c.steps[0].nxt = 1; }), [], 'unknown step field');
  assert.deepStrictEqual(broken((c) => {
    c.steps[0] = { target: '.modal [data-field="status"]', text: 'Filled in.', why: 'Saves typing.', action: { fill: '.modal [data-field="status"]', value: '2026-10-30' }, until: { visible: '.modal' }, suggested: { '.modal [data-field="status"]': '2026-10-30' } };
  }), []);
  assert.deepStrictEqual(broken((c) => { c.steps[0].action = { press: 'Enter', on: '#input' }; c.steps[0].until = { replyDone: true }; c.steps[0].suggested = 'Hello'; }), []);
  assert.deepStrictEqual(broken((c) => { c.steps[0].until = { text: { selector: '#accessPill', contains: 'Can edit files' } }; }), []);
});

test('no forbidden words', () => {
  const texts = [
    ...index().chapters.flatMap((e) => [e.title, e.blurb]),
    ...chapters().flatMap((ch) => [ch.title, ch.blurb, ...ch.steps.flatMap((s) => [s.text, s.why])]),
  ];
  for (const t of texts) assert.doesNotMatch(t, /\b(CLI|session|token)s?\b/i, t);
});

test('insights step says ratings are sample feedback', () => {
  const ch = chapter('09-insights-and-scheduling');
  assert.ok(ch.steps.some((s) => `${s.text} ${s.why}`.includes('The 👍/👎 ratings here are sample feedback.')));
});

test('starting state follows the plan', () => {
  for (const ch of chapters()) {
    const n = Number(ch.id.slice(0, 2));
    assert.strictEqual(ch.setup.onboarded, n !== 1, ch.id);
    assert.strictEqual(ch.setup.access, n === 4 || n === 8 ? 'edit' : 'read', ch.id);
    assert.strictEqual(ch.setup.demo, n === 7 || n === 8 ? 'aidlc' : 'crm', ch.id);
    assert.strictEqual(ch.setup.ado, n === 7, ch.id);
    assert.strictEqual(ch.setup.history, n === 9 || n === 10, ch.id); // Insights, and chats to delete
    for (const c of ch.setup.copy) assert.ok(fs.existsSync(path.join(ROOT, c.from)), `${ch.id}: ${c.from}`);
  }
  assert.deepStrictEqual(chapter('08-lifecycle-run').setup.copy, [
    { from: 'samples/workflows/change-triage/Change request CR-0142.md', ageSeconds: 60 },
    { from: 'tour/fixtures/Requirements - Text message reminders.md', ageSeconds: 120 },
  ]);
});

// ---- the prompts each chapter sends, as the server hashes them (keyOf in providers/recorder.js)
const RECORDINGS = ['film/recordings/howto-v2/recording.json', 'film/recordings/workflow-tour/recording.json', 'film/recordings/whats-new/recording.json']; // as scripts/build-tour.js
const recorded = () => new Set(RECORDINGS.flatMap((f) => Object.keys(readJSON(path.join(ROOT, f)).runs)));
// Files picked from the "/" list in the message box. The browser sends them as attachments, and the server appends
// `[Attached files: "<path relative to the notebook>"]` to the message before the engine sees it (lib/server/chat.js).
const ATTACHED = { '03-plan-questions': ['Contoso CRM Migration.xml'] };
const attachSuffix = (names) => (names?.length ? `\n\n[Attached files: ${names.map((n) => `"${n}"`).join(', ')}]` : '');
// Picking a file from the "/" list removes the "/query" typed at the end of the message (fileMention in public/js/composer.js).
const MENTION = /(^|\s)\/([^\s/\\]*)$/;
const typedMessage = (value) => (MENTION.test(value) ? value.replace(MENTION, '$1') : value).trim();
// A guided task (recipe) sends its template with the form's answers: a file as "<name>", a blank field as
// "(not specified)", and every chosen file as an attachment (openRecipeRunner in public/js/prompts.js).
const RECIPES = readJSON(path.join(ROOT, 'defaults', 'recipes.json'));
const recipeList = Array.isArray(RECIPES) ? RECIPES : RECIPES.recipes || Object.values(RECIPES);
function recipePrompt(recipeId, values) {
  const r = recipeList.find((x) => x.id === recipeId);
  assert.ok(r, `recipe ${recipeId}`);
  const answer = (k) => Object.entries(values).find(([sel]) => sel.includes(`[data-field="${k}"]`) || sel.includes(`[data-file-select="${k}"]`))?.[1] || '';
  const files = (r.fields || []).filter((f) => f.type === 'file' && answer(f.key)).map((f) => answer(f.key));
  const text = r.template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    const f = r.fields.find((x) => x.key === k);
    const v = answer(k);
    return v ? (f.type === 'file' ? `"${v}"` : v) : '(not specified)';
  });
  return text + attachSuffix(files);
}
// Every prompt a chapter sends, in order.
function promptsOf(ch) {
  const out = [];
  let recipe = null;
  for (const s of ch.steps) {
    const m = /\[data-recipe="([^"]+)"\]/.exec(s.action?.click || '');
    if (m) recipe = m[1];
    if (s.action?.fill === '#input') out.push(typedMessage(s.action.value) + attachSuffix(ATTACHED[ch.id]));
    if (typeof s.suggested === 'string') out.push(s.suggested + attachSuffix(ATTACHED[ch.id]));
    if (s.suggested && typeof s.suggested === 'object' && s.until?.replyDone) out.push(recipePrompt(recipe, s.suggested));
  }
  return out;
}

test('typed prompts have recorded answers', () => {
  const keys = recorded();
  for (const ch of chapters()) {
    for (const p of promptsOf(ch)) assert.ok(keys.has(keyOf(p)), `${ch.id}: no recording for ${JSON.stringify(p.slice(0, 160))} (${keyOf(p)})`);
  }
});

test('chapters send the recorded questions the plan names', () => {
  const sent = Object.fromEntries(chapters().map((ch) => [ch.id, [...new Set(promptsOf(ch).map(keyOf))]]));
  assert.deepStrictEqual(sent, {
    '01-find-your-way': [],
    '02-chat-and-stream': [keyOf('Write user stories for a self-service password reset')],
    '03-plan-questions': [keyOf('Which tasks are running late, and who owns them? Keep it short.\n\n[Attached files: "Contoso CRM Migration.xml"]')],
    '04-update-and-tracker': ['e38d0af80c7c31fa', keyOf('Now turn the project plan into an Excel tracker with a Gantt chart.')],
    '05-guided-tasks': ['54b3831d58111760'],
    '06-agents': [],
    '07-azure-devops': [keyOf('How is the current sprint going?'), '6f7da49c809511a7'],
    '08-lifecycle-run': [keyOf('Start a run of "Change request triage" named "CR-0142 text reminders" on "Change request CR-0142.md", and let it run automatically until a gate.')],
    '09-insights-and-scheduling': [],
    '10-safety-nets': [],
  });
});

// Catches typos: every id, class and data attribute a selector names appears in the app's page or scripts.
test('selectors name ids, classes and attributes the app uses', () => {
  const app = [path.join(ROOT, 'public', 'index.html'), ...fs.readdirSync(path.join(ROOT, 'public', 'js')).map((f) => path.join(ROOT, 'public', 'js', f))]
    .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const selectors = (ch) => ch.steps.flatMap((s) => [
    s.target, s.action?.click, s.action?.fill, s.action?.on, s.action?.select, s.action?.upload,
    s.until?.visible, s.until?.hidden, s.until?.text?.selector,
    ...(s.suggested && typeof s.suggested === 'object' ? Object.keys(s.suggested) : []),
  ]).filter(Boolean);
  for (const ch of chapters()) {
    for (const sel of selectors(ch)) {
      const names = [...sel.replace(/"[^"]*"/g, '').matchAll(/[#.]([A-Za-z][\w-]*)|\[([\w-]+)/g)].map((m) => m[1] || m[2]);
      for (const n of names) {
        // Status classes such as st-running are built as `st-${status}`.
        const inApp = n.startsWith('data-') ? app.includes(n) || app.includes(`dataset.${n.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())}`) : app.includes(n) || app.includes(n.replace(/-[^-]+$/, '-${'));
        assert.ok(inApp || ['value', 'type'].includes(n), `${ch.id}: "${n}" in ${sel} is not in public/`);
      }
    }
  }
});
