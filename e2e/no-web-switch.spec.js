// Intent 87: the web switch in Settings and in a chat's access menu, and what the message box says when it is off.
const { test, expect } = require('@playwright/test');
const { home, startChat, chatId, stored } = require('./chat-helpers');

const setWeb = (request, web) => request.put('/api/settings', { data: { web } });
const savedWeb = async (request) => (await (await request.get('/api/status')).json()).settings.web;

async function openSettings(page) {
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#sWeb')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

test.afterEach(async ({ request }) => { await setWeb(request, true); });

test('87 · the Settings switch turns the web off for new chats, and the pill says so', async ({ page, request }) => {
  await setWeb(request, true);
  await home(page);
  await expect(page.locator('#accessPill .no-web')).toHaveCount(0);
  await openSettings(page);
  await expect(page.locator('#sWeb')).toContainText('Let Lumen use the web');
  await expect(page.locator('#sWeb')).toContainText('connections you have set up');
  await page.locator('#sWeb').click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#accessPill .no-web')).toHaveText('No web');
  await expect(page.locator('.composer-hint')).toContainText('The web is off for this chat.');
  expect(await savedWeb(request)).toBe(false);
  // The Just chat description no longer promises web search.
  await page.locator('#accessPill').click();
  await expect(page.locator('.menu')).toContainText('Answers questions.');
  await expect(page.locator('.menu')).not.toContainText('search the web');
});

test('87 · a chat can turn the web on under an off setting, and off under an on setting', async ({ page, request }) => {
  await setWeb(request, false);
  await startChat(page, 'Say hello');
  const id = chatId(page);
  await expect(page.locator('#accessPill .no-web')).toHaveText('No web');
  await page.locator('#accessPill').click();
  await expect(page.locator('.menu-item', { hasText: 'Web: off' })).toBeVisible();
  await page.locator('.menu-item', { hasText: 'Web: off' }).click();
  await expect(page.locator('#accessPill .no-web')).toHaveCount(0);
  await expect.poll(async () => (await stored(request, id)).web).toBe(true);

  await setWeb(request, true);
  await page.locator('#accessPill').click();
  await page.locator('.menu-item', { hasText: 'Web: on' }).click();
  await expect(page.locator('#accessPill .no-web')).toHaveText('No web');
  await expect.poll(async () => (await stored(request, id)).web).toBe(false);
});

test('87 · the web choice for a new chat is kept when its first message is sent', async ({ page, request }) => {
  await setWeb(request, true);
  await home(page);
  await page.locator('#accessPill').click();
  await page.locator('.menu-item', { hasText: 'Web: on' }).click();
  await expect(page.locator('#accessPill .no-web')).toHaveText('No web');
  await page.locator('#input').fill('Say hello');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  const id = chatId(page);
  await expect.poll(async () => (await stored(request, id)).web).toBe(false);
});
