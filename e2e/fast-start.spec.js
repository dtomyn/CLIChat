// Intent 91: the page shows the home screen and the chats before the engine check ends, says "Checking…" for the
// engine until it does, and updates without a reload. The check is held back in the browser (the server's own is quick).
const { test, expect } = require('@playwright/test');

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
