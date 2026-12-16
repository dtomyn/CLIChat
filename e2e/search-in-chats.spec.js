// Intent 84: the sidebar's Search chats box (and Find) also look inside the messages of every chat.
const { test, expect } = require('@playwright/test');
const { home, send, startChat, unique } = require('./chat-helpers');

const searchBox = (page) => page.locator('#searchInput');
const hits = (page) => page.locator('#convList .msg-hit');

test('typing words from an old message lists the chat under "In messages", and the result scrolls to that message', async ({ page }) => {
  const tag = unique('vendor');
  const id = await startChat(page, `Say "The ${tag} asked for a two-week extension"`);
  await send(page, 'Say "Thanks, noted"');
  await send(page, 'Say "Anything else?"');
  await home(page);
  await searchBox(page).fill(`${tag} extension`);
  const row = page.locator(`#convList .msg-hit[data-hit="${id}"]`);
  await expect(row).toBeVisible();
  await expect(page.locator('#convList .conv-group', { hasText: 'In messages' })).toBeVisible();
  await expect(row.locator('.hit-excerpt b')).toHaveText([tag, 'extension']);
  await expect(row.locator('.hit-meta')).toContainText('+1 more in this chat'); // the question and the echoed answer
  await row.click();
  await expect(page).toHaveURL(new RegExp(`#/c/${id}`));
  const found = page.locator('#view .msg.msg-found');
  await expect(found).toBeVisible();
  await expect(found).toContainText('two-week extension');
});

test('one character runs no server search; clearing the box returns the normal list', async ({ page }) => {
  const tag = unique('zeta');
  await startChat(page, `Say "${tag} in a message"`);
  // A later message, so the match is not in the chat's last message (that one the title filter already lists).
  await send(page, 'Say "Noted"');
  await home(page);
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('/api/conversations/search')) asked.push(r.url()); });
  await searchBox(page).fill('z');
  await page.waitForTimeout(600);
  expect(asked).toHaveLength(0);
  await searchBox(page).fill(tag);
  await expect(hits(page).first()).toBeVisible();
  expect(asked.length).toBeGreaterThan(0);
  await searchBox(page).fill('');
  await expect(hits(page)).toHaveCount(0);
  await expect(page.locator('#convList .conv-group', { hasText: 'In messages' })).toHaveCount(0);
});

test('nothing matching says so', async ({ page }) => {
  await home(page);
  await searchBox(page).fill(`nobody-wrote-${unique('x')}`);
  await expect(page.locator('#convList .conv-empty')).toContainText('No chats mention');
});

test('Find lists the chat by what was said in it and opens it at that message', async ({ page }) => {
  const tag = unique('pelican');
  const id = await startChat(page, `Say "Our ${tag} contract is signed"`);
  await send(page, 'Say "Next topic"');
  await home(page);
  await page.keyboard.press('Control+K');
  const box = page.locator('.find-input');
  await expect(box).toBeFocused();
  await box.fill(`${tag} contract`);
  const row = page.locator(`.find-group[aria-label="Chats"] .find-row[data-id="${id}"]`);
  await expect(row.first()).toBeVisible();
  await expect(row.first().locator('.find-sub')).toContainText('contract');
  await row.first().click();
  await expect(page).toHaveURL(new RegExp(`#/c/${id}`));
  await expect(page.locator('#view .msg.msg-found')).toContainText('contract is signed');
});

test('the search route answers only requests from this page', async ({ request }) => {
  const ok = await request.get('/api/conversations/search?q=anything');
  expect(ok.ok()).toBeTruthy();
  expect(Object.keys(await ok.json())).toEqual(expect.arrayContaining(['results', 'truncated']));
  const cross = await request.get('/api/conversations/search?q=anything', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  expect(cross.status()).toBe(403);
});
