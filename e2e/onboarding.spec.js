// Plan 31, task 6. The "New here?" page on the AIDLC sample: the Home card, a role's reading path with Done ticks that
// last, a quiz taken inline (answers never sent before the person answers), terms, who to ask, and "Updated since you
// read it" after a done step's file changes. Everything is read by the real server code from the sample's files.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const onboarding = require('../tools/onboarding');

const BANNED = /\b(index|session|token|cli)\b/i;
const WOW = 'Knowledge/Ways of Working - Delivery.md';
let root;

test.beforeAll(async ({ request }) => {
  // Installing the sample makes it the notebook folder.
  const res = await request.post('/api/demo/install', { data: { pack: 'aidlc' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  root = (await res.json()).path;
  // A quiz on the Ways of Working, checked by the real code against the document (each quote is a line of it).
  const { kept } = await onboarding.checkQuiz(WOW, [
    { q: 'How big can a story be and still be Ready?', choices: ['8 points', '13 points', '20 points', '40 points'], answer: 0, quote: 'Small enough to finish in one sprint (≤ 8 points).' },
    { q: 'How soon are linked design elements reviewed after a requirement changes?', choices: ['Within 5 business days', 'Within 10 business days', 'Within 1 business day', 'Within 20 business days'], answer: 0, quote: 'All linked design elements and stories are reviewed within 5 business days.' },
    { q: 'How is AI-generated content marked until someone signs it off?', choices: ['Draft (AI)', 'Final', 'Approved', 'Published'], answer: 0, quote: 'AI-generated content is marked "Draft (AI)" until a named approver signs it off.' },
  ], { root });
  expect(kept).toHaveLength(3);
  onboarding.saveQuiz(root, WOW, kept);
});

async function openPage(page) {
  await page.goto('/#/onboarding');
  await expect(page.locator('.page-head h1')).toHaveText('New here?', { timeout: 15_000 });
}
async function chooseRole(page, name) {
  await page.locator('#obRole').selectOption({ label: name });
  await expect(page.locator('.ob-step').first()).toBeVisible({ timeout: 15_000 });
}
const step = (page, id) => page.locator(`.ob-step[data-step="${id}"]`);

test('Home offers the page, and a role lists its reading path with the files found', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.ob-home-card');
  await expect(card).toContainText('New to this program? Start here', { timeout: 15_000 });
  await card.locator('[data-go="onboarding"]').click();
  await expect(page).toHaveURL(/#\/onboarding$/);
  await expect(page.locator('.page-head h1')).toHaveText('New here?');

  await chooseRole(page, 'Business analyst');
  await expect(step(page, 'pid')).toContainText('PID - Online Permit Renewal v1.2.docx');
  // A step with no document says so in plain words, with what was looked for.
  await expect(step(page, 'fdd')).toContainText('Not in this notebook yet');
  await expect(page.locator('.ob-progress')).toContainText('min');
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
});

test('Done lasts after a reload', async ({ page }) => {
  await openPage(page);
  await chooseRole(page, 'Business analyst');
  const done = step(page, 'pid').locator('input[data-ob-done]');
  await done.check();
  await expect(page.locator('.ob-progress')).toContainText('20 of');
  await page.reload();
  await expect(step(page, 'pid').locator('input[data-ob-done]')).toBeChecked({ timeout: 15_000 });
  // The role chosen is kept too.
  await expect(page.locator('#obRole')).toHaveValue('ba');
});

test('a quiz is taken one question at a time, without the answers in the page', async ({ page }) => {
  await openPage(page);
  await chooseRole(page, 'Business analyst');
  const quizRes = page.waitForResponse((r) => r.url().includes('/api/onboarding/quiz?'));
  await step(page, 'wow').locator('[data-ob-quiz]').click();
  const body = await (await quizRes).text();
  expect(body).not.toContain('"answer"');
  expect(body).not.toContain('"quote"');
  const quiz = page.locator('.ob-quiz');
  await expect(quiz).toContainText('Question 1 of 3');
  await expect(quiz).toContainText('How big can a story be and still be Ready?');
  // A wrong choice shows the sentence the question came from.
  await quiz.locator('[data-ob-choice="1"]').click();
  await expect(quiz.locator('.ob-quote')).toContainText('Small enough to finish in one sprint');
  await expect(quiz.locator('[data-ob-open-at]')).toHaveText(/Open at this place/);
  await quiz.locator('[data-ob-next]').click();
  await expect(quiz).toContainText('Question 2 of 3');
  await quiz.locator('[data-ob-choice="0"]').click();
  await quiz.locator('[data-ob-next]').click();
  // The last answer doesn't reach Lumen: a plain message, and choosing again works (no made-up score).
  await page.route('**/api/onboarding/quiz/answer', (route) => route.abort());
  await quiz.locator('[data-ob-choice="0"]').click();
  await expect(quiz.locator('[role="alert"]')).toContainText("Lumen couldn't check that answer");
  await page.unroute('**/api/onboarding/quiz/answer');
  await quiz.locator('[data-ob-choice="0"]').click();
  await quiz.locator('[data-ob-next]').click();
  await expect(quiz).toContainText('2 of 3');
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
});

test('the quiz API checks what it is given', async ({ request }) => {
  const ws = encodeURIComponent(root);
  const outside = await request.get(`/api/onboarding/quiz?workspace=${ws}&file=${encodeURIComponent('../../outside.md')}`);
  expect(outside.status()).toBe(404);
  for (const bad of [{ n: 0, choice: 0 }, { n: 4, choice: 0 }, { n: 1, choice: 4 }, { n: 1.5, choice: 0 }, { n: '1', choice: 0 }]) {
    const r = await request.post('/api/onboarding/quiz/answer', { data: { workspace: root, file: WOW, ...bad } });
    expect(r.status(), JSON.stringify(bad)).toBe(400);
  }
  // Opening the quiz starts a round. The first answer to a question stands: sending another changes nothing.
  expect((await request.get(`/api/onboarding/quiz?workspace=${ws}&file=${encodeURIComponent(WOW)}`)).ok()).toBeTruthy();
  const answer = async (n, choice) => (await request.post('/api/onboarding/quiz/answer', { data: { workspace: root, file: WOW, n, choice } })).json();
  const wrong = await answer(1, 1);
  expect(wrong.correct).toBe(false);
  expect(wrong.site.file).toBe(WOW);
  expect((await answer(1, 0)).correct).toBe(false);
  await answer(2, 0);
  const last = await answer(3, 0);
  expect(last.finished).toMatchObject({ score: 2, total: 3 });
  expect((await answer(3, 0)).finished).toMatchObject({ score: 2, total: 3 }); // the same again, not counted twice
  const rec = (await (await request.get(`/api/onboarding?workspace=${ws}`)).json()).record;
  expect(rec.quizzes[WOW]).toMatchObject({ score: 2, total: 3 });

  // A hand-edited quiz that isn't a list of questions is refused in plain words, not with a fault.
  const api = 'Knowledge/API Standards.md';
  fs.writeFileSync(path.join(root, 'Onboarding', 'Quizzes', 'API Standards.json'), JSON.stringify({ schemaVersion: 1, source: api, questions: [null, 'x'] }));
  const broken = await request.get(`/api/onboarding/quiz?workspace=${ws}&file=${encodeURIComponent(api)}`);
  expect(broken.status()).toBe(400);
  expect((await broken.json()).error).toMatch(/can't be read/);
  const brokenAnswer = await request.post('/api/onboarding/quiz/answer', { data: { workspace: root, file: api, n: 1, choice: 0 } });
  expect(brokenAnswer.status()).toBe(400);
});

// The chats the page starts: a new chat with the Program guide, the step's document attached and the message built here.
const openedChat = async (page, request) => {
  await expect(page).toHaveURL(/#\/c\/[A-Za-z0-9-]+$/, { timeout: 15_000 });
  await expect(page.locator('#sendBtn')).not.toHaveClass(/stop/, { timeout: 30_000 });
  const id = /#\/c\/([A-Za-z0-9-]+)$/.exec(page.url())[1];
  return (await request.get(`/api/conversations/${id}`)).json();
};
const backToPage = async (page) => {
  await page.evaluate(() => { location.hash = '#/onboarding'; });
  await expect(page.locator('.page-head h1')).toHaveText('New here?', { timeout: 15_000 });
};

test('Make a quiz and Ask about this start a chat with the Program guide and the document', async ({ page, request }) => {
  await openPage(page);
  await chooseRole(page, 'Business analyst');
  const brd = 'BRD - Online Permit Renewal v1.3.docx';
  await step(page, 'brd').locator('[data-ob-make-quiz]').click();
  const quizChat = await openedChat(page, request);
  expect(quizChat.assistantId).toBe('program-guide');
  expect(quizChat.access).toBe('edit');
  expect(quizChat.messages[0].attachments.map((a) => a.name)).toEqual([brd]);
  expect(quizChat.messages[0].content).toContain(`Write a quiz on "${brd}"`);
  expect(quizChat.messages[0].content).toContain('save it as a quiz');
  expect(quizChat.messages[0].content).not.toMatch(/save_quiz|build_onboarding_pack/);

  // Back on the page: the role and the ticks are as they were.
  await backToPage(page);
  await expect(page.locator('#obRole')).toHaveValue('ba');
  await expect(step(page, 'pid').locator('input[data-ob-done]')).toBeChecked({ timeout: 15_000 });

  // Ask about this: the message box with the Program guide, the document attached and a question ready to send.
  const pid = 'PID - Online Permit Renewal v1.2.docx';
  await step(page, 'pid').locator('[data-ob-ask]').click();
  await expect(page.locator('.greeting h1')).toHaveText('Program guide', { timeout: 15_000 });
  await expect(page.locator('#attachList .attach-chip')).toContainText(pid);
  await expect(page.locator('#input')).toHaveValue(`What should a Business analyst take away from ${pid}?`);
  await page.locator('#sendBtn').click();
  const askChat = await openedChat(page, request);
  expect(askChat.assistantId).toBe('program-guide');
  expect(askChat.messages[0].attachments.map((a) => a.name)).toEqual([pid]);
  expect(askChat.messages[0].content).toBe(`What should a Business analyst take away from ${pid}?`);
  await backToPage(page);
  await expect(page.locator('#obRole')).toHaveValue('ba');
  await expect(step(page, 'pid')).toBeVisible({ timeout: 15_000 });
});

test('Make it and Make it again start a chat for the ten-minute version, which then shows on the page', async ({ page, request }) => {
  await openPage(page);
  await chooseRole(page, 'Business analyst');
  await page.locator('[data-ob-tab="pack"]').click();
  await expect(page.locator('.ob-empty')).toContainText('There is no ten-minute version for Business analyst');
  const message = 'Make the ten-minute version of this program for a Business analyst and save it in the notebook.';
  await page.locator('[data-ob-make-pack]').click();
  const chat = await openedChat(page, request);
  expect(chat.assistantId).toBe('program-guide');
  expect(chat.messages[0].attachments || []).toEqual([]);
  expect(chat.messages[0].content).toContain(message);
  expect(chat.messages[0].content).not.toMatch(/save_quiz|build_onboarding_pack/);

  // The guide would save it with the tool; here the real code writes it, and the page shows it on return.
  const pack = await onboarding.buildPack(root, { role: 'ba' });
  const rel = onboarding.packPath(pack.roleName).json;
  fs.mkdirSync(path.join(root, 'Onboarding'), { recursive: true });
  fs.writeFileSync(path.join(root, rel), JSON.stringify(pack));
  await backToPage(page);
  await expect(page.locator('[data-ob-tab="pack"]')).toHaveClass(/active/);
  await expect(page.locator('.ob-sec').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.ob-sec h3').first()).toHaveText('Why the program exists');
  await expect(page.locator('.ob-sec .ob-site').first()).toBeVisible();
  await page.locator('[data-ob-make-pack]').click();
  const again = await openedChat(page, request);
  expect(again.assistantId).toBe('program-guide');
  expect(again.messages[0].content).toContain(message);
  expect(again.id).not.toBe(chat.id);
});

test('Make a video shows only when the ten-minute version exists, and starts a chat with the Program guide', async ({ page, request }) => {
  const pack = await onboarding.buildPack(root, { role: 'ba' });
  fs.mkdirSync(path.join(root, 'Onboarding'), { recursive: true });
  fs.writeFileSync(path.join(root, onboarding.packPath(pack.roleName).json), JSON.stringify(pack));
  await openPage(page);
  await chooseRole(page, 'Tester'); // no ten-minute version for Tester: nothing to make a video of
  await page.locator('[data-ob-tab="pack"]').click();
  await expect(page.locator('.ob-empty')).toContainText('There is no ten-minute version for Tester');
  await expect(page.locator('[data-ob-make-video]')).toHaveCount(0);

  await page.locator('#obRole').selectOption({ label: 'Business analyst' }); // still on the Ten-minute version tab
  await expect(page.locator('.ob-sec').first()).toBeVisible({ timeout: 15_000 });
  const button = page.locator('[data-ob-make-video]');
  await expect(button).toHaveText('Make a video');
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
  await button.click();
  const chat = await openedChat(page, request);
  expect(chat.assistantId).toBe('program-guide');
  expect(chat.access).toBe('edit');
  expect(chat.messages[0].attachments || []).toEqual([]);
  expect(chat.messages[0].content).toContain('Make a narrated video of the ten-minute version of this program for a Business analyst');
  expect(chat.messages[0].content).not.toMatch(/build_video_briefing|build_onboarding_pack|kind|pack\.json/);
});

test('Terms finds a term from the sample, and Who to ask says where names come from', async ({ page }) => {
  await openPage(page);
  await page.locator('[data-ob-tab="terms"]').click();
  await page.locator('#obTermQ').fill('HIP');
  await page.locator('#obTermQ').press('Enter');
  const term = page.locator('.ob-term').first();
  await expect(term).toContainText('Hybrid Integration Platform');
  await expect(term.locator('.ob-site').first()).toBeVisible();

  await page.locator('[data-ob-tab="people"]').click();
  await expect(page.locator('#view')).toContainText("Names come from the program's own files. Lumen doesn't contact anyone.");
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
});

test('a done step whose file changed says so', async ({ page }) => {
  await openPage(page);
  await chooseRole(page, 'Business analyst');
  const done = step(page, 'wow').locator('input[data-ob-done]');
  await done.check();
  await expect(done).toBeChecked();
  await expect(step(page, 'wow')).not.toContainText('Updated since you read it');
  // Wait for the tick to be saved before the file changes.
  await expect.poll(async () => (await (await page.request.get(`/api/onboarding?workspace=${encodeURIComponent(root)}`)).json()).record.steps.wow?.doneAt || null).not.toBeNull();
  fs.appendFileSync(path.join(root, WOW), '\nRetrospectives are held at the end of every sprint.\n');
  await page.reload();
  await expect(step(page, 'wow')).toContainText('Updated since you read it', { timeout: 15_000 });

  // A done step whose document has gone can still be un-ticked.
  const rtm = path.join(root, 'Requirements Traceability (sample).xlsx'), away = `${rtm}.away`;
  await step(page, 'rtm').locator('input[data-ob-done]').check();
  await expect.poll(async () => (await (await page.request.get(`/api/onboarding?workspace=${encodeURIComponent(root)}`)).json()).record.steps.rtm?.doneAt || null).not.toBeNull();
  fs.renameSync(rtm, away);
  try {
    await page.reload();
    await expect(step(page, 'rtm')).toContainText('Not in this notebook yet', { timeout: 15_000 });
    const box = step(page, 'rtm').locator('input[data-ob-done]');
    await expect(box).toBeChecked();
    await expect(box).toBeEnabled();
    await box.uncheck();
    await expect.poll(async () => (await (await page.request.get(`/api/onboarding?workspace=${encodeURIComponent(root)}`)).json()).record.steps.rtm || null).toBeNull();
    await expect(step(page, 'rtm').locator('input[data-ob-done]')).toBeDisabled();
  } finally { fs.renameSync(away, rtm); }
});
