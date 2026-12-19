// Plan 28, task 6. The Program map page on the AIDLC sample: counts by kind, looking up an ID, following what depends on
// it, and the Gaps tab. The map is built by the real server code from the sample's files.
const { test, expect } = require('@playwright/test');

const BANNED = /\b(node|edge|graph|index|session|token|cli)\b/i;

test.beforeAll(async ({ request }) => {
  // Installing the sample makes it the notebook folder.
  const res = await request.post('/api/demo/install', { data: { pack: 'aidlc' } });
  expect(res.ok(), await res.text()).toBeTruthy();
});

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
