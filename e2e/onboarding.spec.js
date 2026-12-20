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
  const ok = await request.post('/api/onboarding/quiz/answer', { data: { workspace: root, file: WOW, n: 1, choice: 0 } });
  expect(ok.ok()).toBeTruthy();
  const r = await ok.json();
  expect(r.correct).toBe(true);
  expect(r.site.file).toBe(WOW);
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
});
