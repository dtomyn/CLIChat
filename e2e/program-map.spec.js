// Plan 28, task 6. The Program map page on the AIDLC sample: counts by kind, looking up an ID, following what depends on
// it, and the Gaps tab. The map is built by the real server code from the sample's files.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./paths');

const BANNED = /\b(node|edge|graph|index|session|token|cli)\b/i;

let notebook;
const other = path.join(ROOT, 'Other project');
test.beforeAll(async ({ request }) => {
  // Installing the sample makes it the notebook folder.
  const res = await request.post('/api/demo/install', { data: { pack: 'aidlc' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  notebook = (await res.json()).path;
  // Another project, mapped only by choosing it on the page.
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'Reqs.md'), '# Requirements\n\n## BR-777 Offline mode\n\nThe app works without a connection.\n');
});
test.afterAll(() => fs.rmSync(other, { recursive: true, force: true }));

async function openMap(page) {
  await page.goto('/#/map');
  await expect(page.locator('.page-head h1')).toHaveText('Program map', { timeout: 15_000 });
  await expect(page.locator('.map-count').first()).toBeVisible({ timeout: 15_000 });
}

const count = async (page, group) => Number(await page.locator(`.map-count[data-map-group="${group}"] b`).textContent());

test('the counts, a looked-up item with what depends on it, and the gaps', async ({ page }) => {
  await openMap(page);
  expect(await count(page, 'requirements')).toBeGreaterThan(0);
  expect(await count(page, 'decisions')).toBeGreaterThan(0);

  // The sample's requirements are numbered BR-001 (there is no BR-1).
  await page.locator('#mapSearch').fill('BR-001');
  await page.locator('#mapSearch').press('Enter');
  const card = page.locator('.map-card');
  await expect(card).toContainText('Defined in');
  await expect(card.locator('.map-def').filter({ hasText: 'Requirements Traceability (sample).xlsx' })).toContainText('Business Requirements!A2');

  await card.locator('[data-map-ripple]').click();
  const items = page.locator('.map-ripple-item');
  await expect(items.first()).toBeVisible();
  expect(await items.count()).toBeGreaterThan(0);
  // A real place: "cited in <file> › <cell or heading>", never "cited in" on its own.
  await expect(items.first().locator('.map-site')).toHaveText(/^cited in \S.*\.(xlsx|xlsm|csv|docx|docm|md|txt|ya?ml|json|xml)\b/);
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);

  await page.locator('[data-map-tab="gaps"]').click();
  await expect(page.locator('.map-gaps h3')).toHaveCount(3);
  await expect(page.locator('.map-gaps h3').nth(0)).toHaveText(/Mentioned but not defined anywhere/);
  await expect(page.locator('.map-gaps h3').nth(1)).toHaveText(/Defined in more than one place/);
  await expect(page.locator('.map-gaps h3').nth(2)).toHaveText(/Nothing refers to these yet/);
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
});

test('hovering an item in the columns draws its links and dims the rest', async ({ page }) => {
  await openMap(page);
  const chip = page.locator('.map-chip[data-map-id="BR-001"]');
  await chip.hover();
  await expect(page.locator('.map-columns.hovering')).toHaveCount(1);
  expect(await page.locator('.map-lines path').count()).toBeGreaterThan(0);
  await expect(page.locator('.map-chip.lit').first()).toBeVisible();
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
});

test('a folder typed before the picker has opened its start folder is the one that is used', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('lumen-map-folder'));
  await openMap(page);
  // Hold back the answers: the start folder's until the typed folder's has been shown, and the typed folder's until the
  // button has been pressed.
  let releaseStart, releaseTyped;
  const startHeld = new Promise((r) => { releaseStart = r; }), typedHeld = new Promise((r) => { releaseTyped = r; });
  let startAnswered;
  const startDone = new Promise((r) => { startAnswered = r; });
  await page.route('**/api/folder/browse*', async (route) => {
    const typed = new URL(route.request().url()).searchParams.get('path') === other;
    await (typed ? typedHeld : startHeld);
    await route.continue();
    if (!typed) startAnswered();
  });
  await page.locator('#mapFolder [data-map-folder]').click();
  await page.locator('.menu .menu-item').filter({ hasText: 'Choose another folder…' }).click();
  const box = page.locator('#fpPath');
  await box.fill(other);
  await box.press('Enter');
  const late = page.waitForResponse((r) => r.url().includes('/api/folder/browse') && !decodeURIComponent(r.url()).endsWith('Other project'));
  releaseStart();
  await startDone; await (await late).finished();
  await expect(box).toHaveValue(other);
  await page.getByRole('button', { name: 'Map this folder' }).click(); // waits for the typed folder to open
  releaseTyped();
  await expect(page.locator('#mapFolder .map-folder-name')).toHaveText('Other project', { timeout: 15_000 });
  await page.evaluate(() => localStorage.removeItem('lumen-map-folder'));
});

test('an ID typed while the files are being checked is still there, and can be looked up, when the check ends', async ({ page }) => {
  await openMap(page);
  await expect(page.locator('#mapChecked')).toContainText('Last checked', { timeout: 15_000 });
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/map/columns*', async (route) => { await held; await route.continue(); });
  await page.locator('[data-map-check]').click();
  await expect(page.locator('#mapChecked')).toContainText('Checking the files');
  await page.locator('#mapSearch').fill('FD-012');
  release();
  await expect(page.locator('#mapChecked')).toContainText('Last checked', { timeout: 15_000 });
  await expect(page.locator('#mapSearch')).toHaveValue('FD-012');
  await expect(page.locator('#mapSearch')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.map-card .map-id')).toContainText('FD-012');
});

test('the page says which folder it maps, maps another one without changing the default notebook, and goes back', async ({ page, request }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('lumen-map-folder'));
  await openMap(page);
  const bar = page.locator('#mapFolder');
  await expect(bar.locator('.map-folder-name')).toHaveText(path.basename(notebook));
  await expect(bar.locator('.map-folder-name')).toHaveAttribute('title', notebook);
  await expect(bar).toContainText('Default notebook');
  await expect(bar.locator('.map-folder-path')).toHaveText(notebook);
  await expect(page.locator('.map-folder-note')).toContainText('Each chat answers from the map of its own project folder');
  await expect(bar.locator('[data-map-default]')).toHaveCount(0);

  // Change folder… → Choose another folder…: the in-app folder picker.
  await bar.locator('[data-map-folder]').click();
  await expect(page.locator('.menu .menu-title').first()).toHaveText('Map which folder?');
  await page.locator('.menu .menu-item').filter({ hasText: 'Choose another folder…' }).click();
  await page.locator('#fpPath').fill(other);
  await page.locator('#fpPath').press('Enter');
  await expect(page.locator('#fpPath')).toHaveValue(other);
  await page.getByRole('button', { name: 'Map this folder' }).click();
  await expect(bar.locator('.map-folder-name')).toHaveText('Other project', { timeout: 15_000 });
  await expect(bar).toContainText('Chosen on this page');
  await expect(page.locator('#mapChecked')).toContainText('Last checked', { timeout: 15_000 });
  expect(await count(page, 'requirements')).toBe(1);
  await page.locator('#mapSearch').fill('BR-777');
  await page.locator('#mapSearch').press('Enter');
  await expect(page.locator('.map-card .map-def')).toContainText('Reqs.md');
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);
  // The default notebook in Settings is unchanged.
  expect((await (await request.get('/api/status?fast=1')).json()).settings.workspace).toBe(notebook);

  // Reloading keeps the choice.
  await page.reload();
  await expect(page.locator('#mapFolder .map-folder-name')).toHaveText('Other project', { timeout: 15_000 });

  // Ask about this starts a chat in the chosen folder, with its file attached.
  await page.locator('#mapSearch').fill('BR-777');
  await page.locator('#mapSearch').press('Enter');
  await page.locator('.map-card [data-map-ask]').click();
  await expect(page).toHaveURL(/#\/c\/[A-Za-z0-9-]+$/, { timeout: 15_000 });
  const id = /#\/c\/([A-Za-z0-9-]+)$/.exec(page.url())[1];
  const conv = await (await request.get(`/api/conversations/${id}`)).json();
  expect(conv.workspace).toBe(other);
  expect(conv.messages[0].attachments.map((a) => a.name)).toEqual(['Reqs.md']);

  // That chat's folder is offered under Change folder…; Back to default notebook returns to the notebook.
  await openMap(page);
  await page.locator('#mapFolder [data-map-folder]').click();
  await expect(page.locator('.menu')).toContainText('Folders of recent chats');
  await expect(page.locator('.menu .menu-item.selected')).toContainText('Other project');
  await page.keyboard.press('Escape');
  await page.locator('#mapFolder [data-map-default]').click();
  await expect(page.locator('#mapFolder .map-folder-name')).toHaveText(path.basename(notebook), { timeout: 15_000 });
  await expect(page.locator('#mapFolder')).toContainText('Default notebook');
  expect(await page.evaluate(() => localStorage.getItem('lumen-map-folder'))).toBeNull();
});

test('a remembered folder that can no longer be found falls back to the default notebook, saying so, and is tried again later', async ({ page }) => {
  const gone = path.join(ROOT, 'Gone project');
  await page.goto('/');
  await page.evaluate((p) => localStorage.setItem('lumen-map-folder', p), gone);
  await openMap(page);
  await expect(page.locator('#mapFolder .map-folder-name')).toHaveText(path.basename(notebook), { timeout: 15_000 });
  await expect(page.locator('.map-notice')).toContainText("can't find the folder");
  await expect(page.locator('.map-notice')).toContainText('tries that folder again the next time you open Lumen');
  // A drive or VPN that is only disconnected for now: the choice is kept for next time.
  expect(await page.evaluate(() => localStorage.getItem('lumen-map-folder'))).toBe(gone);
  // Choosing the default notebook under Change folder… forgets it.
  await page.locator('#mapFolder [data-map-folder]').click();
  await page.locator('.menu .menu-item.selected').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lumen-map-folder'))).toBeNull();
});
