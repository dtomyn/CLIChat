// Intent 91: the page shows the home screen and the chats before the engine check ends, says "Checking…" for the
// engine until it does, and updates without a reload. The check is held back in the browser (the server's own is quick).
const { test, expect } = require('@playwright/test');

// A held or changed answer still on its way when a test ends must not fail it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const HOLD_MS = 5000;

test('91 · the home screen is there before the engine check ends, then the engine name appears', async ({ page }) => {
  let releaseFull;
  const full = new Promise((r) => { releaseFull = r; });
  // The quick status says "no engine list yet"; the full check is held until the test lets it go.
  await page.route('**/api/status?fast=1', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), providers: null } });
  });
  await page.route(/\/api\/status$/, async (route) => { await full; await route.continue(); });

  const started = Date.now();
  await page.goto('/');
  await expect(page.locator('#input')).toBeVisible({ timeout: 4000 });
  expect(Date.now() - started).toBeLessThan(HOLD_MS - 1000);
  await expect(page.locator('#engineStatus')).toHaveText('Checking…');
  await expect(page.locator('#engineStatus')).not.toContainText('No engine');
  await expect(page.locator('#convList')).toBeVisible();
  await expect(page.locator('.modal')).toHaveCount(0); // no "no engine" warning or welcome error
  await expect(page.locator('.toast')).toHaveCount(0);

  releaseFull();
  await expect(page.locator('#engineStatus')).toContainText('Test engine');
  await expect(page.locator('#engineStatus')).toContainText('Ready');
});

test('91 · a message can be sent while the engine check is still running', async ({ page }) => {
  await page.route('**/api/status?fast=1', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), providers: null } });
  });
  await page.route(/\/api\/status$/, async (route) => { await new Promise((r) => setTimeout(r, HOLD_MS)); await route.continue().catch(() => {}); });
  await page.goto('/');
  await expect(page.locator('#engineStatus')).toHaveText('Checking…');
  await page.locator('#input').fill('Say "sent while checking"');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await expect(page.locator('.msg.assistant .md').last()).toHaveText('sent while checking', { timeout: 10_000 });
});

test('91 · a second load shows the engine name at once, and the quick status carries the known list', async ({ page, request }) => {
  await request.get('/api/status'); // make sure the engines have been found once
  const fast = await (await request.get('/api/status?fast=1')).json();
  expect(fast.providers.map((p) => p.id)).toContain('fake');
  expect(fast.settings).toBeTruthy();
  await page.route(/\/api\/status$/, async (route) => { await new Promise((r) => setTimeout(r, HOLD_MS)); await route.continue().catch(() => {}); });
  await page.goto('/');
  await expect(page.locator('#engineStatus')).toContainText('Test engine', { timeout: 3000 });
});

test('91 · a list that fails to load does not stop the page', async ({ page }) => {
  await page.route('**/api/schedules', (route) => route.fulfill({ status: 500, json: { error: 'boom' } }));
  await page.goto('/');
  await expect(page.locator('#input')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#listNotice')).toContainText('schedules');
  await page.unroute('**/api/schedules');
  await page.locator('#listRetry').click();
  await expect(page.locator('#listNotice')).toHaveCount(0);
});

test('91 · typing in the message box is not interrupted when the engine check ends', async ({ page }) => {
  let releaseFull;
  const full = new Promise((r) => { releaseFull = r; });
  await page.route('**/api/status?fast=1', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), providers: null } });
  });
  await page.route(/\/api\/status$/, async (route) => { await full; await route.continue(); });
  await page.goto('/');
  await expect(page.locator('#engineStatus')).toHaveText('Checking…');
  await page.locator('#input').click();
  await page.keyboard.type('half a message');
  releaseFull();
  await expect(page.locator('#engineStatus')).toContainText('Test engine');
  await page.keyboard.type(' and more');
  await expect(page.locator('#input')).toBeFocused();
  await expect(page.locator('#input')).toHaveValue('half a message and more');
});

test('91 · a sidebar button keeps the focus when the engine check ends and the page is drawn again', async ({ page }) => {
  let releaseFull;
  const full = new Promise((r) => { releaseFull = r; });
  await page.route(/\/api\/status$/, async (route) => { await full; await route.continue(); });
  await page.goto('/');
  await expect(page.locator('.home .starter').first()).toBeVisible({ timeout: 15_000 }); // the lists are in; only the engine check is left
  await page.locator('#findBtn').focus();
  releaseFull();
  await expect(page.locator('#engineStatus')).toContainText('Test engine'); // the page has been drawn again by now
  await page.evaluate(() => new Promise((r) => setTimeout(r, 100))); // after the home page's own focus step (50 ms)
  await expect(page.locator('#findBtn')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.find-input')).toBeFocused();
});

test('91 · the Prompts page keeps the chosen section when it is drawn again, and starts afresh when reopened', async ({ page }) => {
  let releaseFull;
  const full = new Promise((r) => { releaseFull = r; });
  await page.route(/\/api\/status$/, async (route) => { await full; await route.continue(); });
  const listsIn = page.waitForResponse('**/api/schedules');
  await page.goto('/#/prompts');
  await listsIn;
  await expect(page.locator('#labList .lab-item').first()).toBeVisible({ timeout: 15_000 }); // the lists are in; only the engine check is left
  await page.locator('[data-lab-section="tasks"]').click();
  await expect(page.locator('[data-lab-section="tasks"]')).toHaveClass(/active/);
  await page.evaluate(() => { document.querySelector('.page').dataset.old = '1'; });
  releaseFull();
  await expect(page.locator('.page[data-old]')).toHaveCount(0); // the page has been drawn again
  await expect(page.locator('[data-lab-section="tasks"]')).toHaveClass(/active/);
  await expect(page.locator('#labList [data-pick-recipe]').first()).toBeVisible();

  // Opened again from the rail, it starts at the built-in prompts as before.
  await page.locator('.nav-item[data-nav="home"]').click();
  await page.locator('.nav-item[data-nav="prompts"]').click();
  await expect(page.locator('[data-lab-section="builtin"]')).toHaveClass(/active/);
});

test('91 · buttons on the Lifecycle page work while it is being drawn again behind the scenes', async ({ page }) => {
  let releaseFull, releaseList;
  const full = new Promise((r) => { releaseFull = r; });
  const list = new Promise((r) => { releaseList = r; });
  await page.route(/\/api\/status$/, async (route) => { await full; await route.continue(); });
  const listsIn = page.waitForResponse('**/api/schedules');
  await page.goto('/#/runs');
  await listsIn;
  await expect(page.locator('[data-edit-pipeline]').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('load');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500))); // the redraw the lists cause has finished
  // The redraw after the engine check asks for the workflows again; that answer is held back.
  await page.route('**/api/pipelines', async (route) => { await list; await route.continue(); });
  const asked = page.waitForRequest('**/api/pipelines');
  releaseFull();
  await asked;
  await page.locator('[data-edit-pipeline]').first().click();
  await expect(page.getByRole('button', { name: 'Save workflow' })).toBeVisible();
  releaseList();
  await expect(page.getByRole('button', { name: 'Save workflow' })).toBeVisible();
});

test('91 · a button focused just after the home page opens keeps the focus', async ({ page }) => {
  await page.goto('/#/prompts');
  await expect(page.locator('#engineStatus')).toContainText('Test engine', { timeout: 15_000 });
  // The home page moves the focus to its message box 50 ms after it is drawn; the button is focused before that.
  await page.evaluate(() => new Promise((done) => {
    new MutationObserver((_, o) => { if (document.querySelector('.home')) { o.disconnect(); document.querySelector('#findBtn').focus(); setTimeout(done, 200); } })
      .observe(document.querySelector('#view'), { childList: true });
    location.hash = '/';
  }));
  await expect(page.locator('#findBtn')).toBeFocused();
  // Opened with nothing else focused since, the box takes the focus as before.
  await page.locator('.nav-item[data-nav="prompts"]').click();
  await page.locator('.nav-item[data-nav="home"]').click();
  await expect(page.locator('#input')).toBeFocused();
});

test('91 · a redraw that lands just as the home page opens does not change where the focus goes', async ({ page }) => {
  const settled = Promise.all([page.waitForResponse('**/api/schedules'), page.waitForResponse(/\/api\/status$/)]);
  await page.goto('/#/prompts');
  await settled;
  await expect(page.locator('#engineStatus')).toContainText('Test engine', { timeout: 15_000 });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 600))); // the redraws of the start itself are over
  // The address has changed but the browser has not said so yet when a list arrives and redraws the page.
  await page.evaluate(async () => {
    const { route } = await import('/js/router.js');
    const drawn = new Promise((r) => new MutationObserver((_, o) => { if (document.querySelector('.home')) { o.disconnect(); document.querySelector('#findBtn').focus(); r(); } })
      .observe(document.querySelector('#view'), { childList: true }));
    location.hash = '/';
    route({ redraw: true });
    await drawn;
    await new Promise((r) => setTimeout(r, 200));
  });
  await expect(page.locator('#findBtn')).toBeFocused();
  // Opened from the rail and redrawn at once: the message box still takes the focus.
  await page.locator('.nav-item[data-nav="prompts"]').click();
  await expect(page.locator('.page-head h1')).toHaveText('Prompts');
  await page.evaluate(async () => {
    const { route } = await import('/js/router.js');
    const nav = document.querySelector('.nav-item[data-nav="home"]');
    const opened = new Promise((r) => window.addEventListener('hashchange', r, { once: true }));
    nav.focus(); nav.click();
    await opened;
    route({ redraw: true });
  });
  await expect(page.locator('#input')).toBeFocused();
});
