// Intent 83: a running reply after a refresh or in a second tab, and knowing when a reply is ready (the unread dot, the
// count in the tab's title, the desktop notification). Uses the Test engine's "Take n seconds" phrase
// (e2e/start-server.js). The desktop notification is replaced by a stand-in that records what would be shown, and the
// tab is made to look hidden by the test, because a browser under test never really hides its tab.
const { test, expect } = require('@playwright/test');
const { busy, home, idle, lastReply, send, startChat, stored } = require('./chat-helpers');

const list = async (request) => (await request.get('/api/conversations')).json();
// No reply still running from an earlier test, and no chat unread: the title's count starts from nothing.
async function allRead(request) {
  await expect.poll(async () => (await list(request)).some((c) => c.running), { timeout: 30_000 }).toBe(false);
  for (const c of await list(request)) if (c.unread) await request.patch(`/api/conversations/${c.id}`, { data: { unread: false } });
}

// A stand-in for the browser's notifications that counts permission requests and records notifications, and a tab
// that is hidden whenever the test sets window.__hidden.
async function fakeNotifications(page) {
  await page.addInitScript(() => {
    window.__asked = 0; window.__shown = []; window.__hidden = false;
    class FakeNotification {
      constructor(title, opts = {}) { window.__shown.push({ title, body: opts.body }); }
      close() {}
    }
    // The answer outlives a page load, as the browser's own does.
    Object.defineProperty(FakeNotification, 'permission', { get: () => sessionStorage.getItem('fake-permission') || 'default' });
    FakeNotification.requestPermission = async () => { window.__asked += 1; sessionStorage.setItem('fake-permission', 'granted'); return 'granted'; };
    window.Notification = FakeNotification;
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hidden });
  });
}

test('83 · after a refresh mid-reply the steps and text so far appear at once, and the reply carries on to the end', async ({ page, request }) => {
  const id = await startChat(page, 'Take 6 seconds with a step', { wait: false });
  await expect(lastReply(page)).toContainText('Part 3.');
  await page.reload();
  await busy(page);
  await expect(lastReply(page)).toContainText('Part 3.', { timeout: 3000 });
  await expect(lastReply(page).locator('.steps-head')).toContainText('1 step completed');
  await expect(lastReply(page)).toContainText('All done.', { timeout: 20_000 });
  await idle(page);
  await expect(page.locator('.msg.assistant')).toHaveCount(1);
  const c = await stored(request, id);
  expect(c.messages[1].content).toMatch(/^Part 1\. .*All done\.$/);
  expect(c.messages[1].partial).toBeUndefined();
  expect(c.messages[1].tools.map((t) => [t.label, t.ok])).toEqual([['Reading the brief', true]]);
});

test('83 · two tabs on one running chat both see the reply; closing one does not stop it; Stop in the other does', async ({ page, context, request }) => {
  const id = await startChat(page, 'Take 30 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  const other = await context.newPage();
  await other.goto(`/#/c/${id}`);
  await busy(other);
  await expect(lastReply(other)).toContainText('Part 1.');
  await expect(lastReply(other)).toContainText('Part 8.');
  await expect(lastReply(page)).toContainText('Part 8.');
  await page.close();
  await expect(lastReply(other)).toContainText('Part 14.');
  expect((await stored(request, id)).running).toBe(true);
  await other.locator('#sendBtn').click();
  await expect(lastReply(other)).toContainText('Stopped', { timeout: 15_000 });
  await idle(other);
  const c = await stored(request, id);
  expect(c.messages[1].stopped).toBe(true);
  expect(c.messages[1].content).toContain('Part 14.');
  expect(c.messages[1].content).not.toContain('All done');
});

test('83 · joining a chat that is not replying answers "done" straight away, and the page shows the saved chat', async ({ page, request }) => {
  const id = await startChat(page, 'Say "Already finished"');
  const res = await request.get(`/api/chat/${id}/stream`);
  expect(res.ok()).toBeTruthy();
  expect((await res.text()).trim().split('\n').map((l) => JSON.parse(l))).toEqual([{ type: 'done' }]);
  await page.reload();
  await expect(lastReply(page).locator('.md')).toHaveText('Already finished');
  await expect(page.locator('#sendBtn')).not.toHaveClass(/stop/);
});

test('83 · a reply that finishes while another chat is open shows the unread dot and the count in the title; opening it clears both', async ({ page, request }) => {
  await allRead(request);
  const id = await startChat(page, 'Take 3 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await expect(page).toHaveTitle('Lumen');
  await page.locator('#newChatBtn').click();
  const dot = page.locator(`.conv[data-cid="${id}"] .unread-dot`);
  await expect(dot).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveTitle('(1) Lumen');
  await page.locator(`.conv[data-cid="${id}"]`).click();
  await expect(lastReply(page)).toContainText('All done.');
  await expect(dot).toHaveCount(0);
  await expect(page).toHaveTitle('Lumen');
  expect((await stored(request, id)).unread).toBe(false);
});

test('83 · a reply that finishes after its page went away is unread when Lumen is opened again', async ({ page, request }) => {
  await allRead(request);
  const id = await startChat(page, 'Take 3 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await page.goto('/'); // the page that started it is gone; the home page doesn't follow the reply
  await expect(page.locator('#input')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(`.conv[data-cid="${id}"] .unread-dot`)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveTitle('(1) Lumen');
  expect((await stored(request, id)).unread).toBe(true);
  await page.locator(`.conv[data-cid="${id}"]`).click();
  await expect(page).toHaveTitle('Lumen');
});

test('83 · with the switch off the browser is never asked about notifications and none is shown', async ({ page, request }) => {
  await request.put('/api/settings', { data: { notifyWhenReady: false } });
  await fakeNotifications(page);
  await allRead(request);
  const id = await startChat(page, 'Take 2 seconds', { wait: false });
  await page.locator('#newChatBtn').click();
  await page.evaluate(() => { window.__hidden = true; });
  await expect(page.locator(`.conv[data-cid="${id}"] .unread-dot`)).toBeVisible({ timeout: 15_000 });
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#sNotify')).not.toHaveClass(/active/);
  await page.locator('.modal').getByRole('button', { name: 'Close' }).last().click();
  expect(await page.evaluate(() => window.__asked)).toBe(0);
  expect(await page.evaluate(() => window.__shown.length)).toBe(0);
});

test('83 · with the switch on, a reply that finishes while the tab is hidden shows "Reply ready" with the chat\'s title only', async ({ page, request }) => {
  await fakeNotifications(page);
  await allRead(request);
  try {
    await home(page); // the Settings button does something only once the page has finished loading
    await page.locator('#settingsBtn').click();
    await page.locator('#sNotify').click();
    await expect(page.locator('#sNotify')).toHaveClass(/active/);
    expect(await page.evaluate(() => window.__asked)).toBe(1);
    await page.locator('.modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await (await request.get('/api/status?fast=1')).json()).settings.notifyWhenReady).toBe(true);
    // A chat that is not open: unread, and a notification.
    const id = await startChat(page, 'Take 2 seconds', { wait: false });
    await page.locator('#newChatBtn').click();
    await page.evaluate(() => { window.__hidden = true; });
    await expect.poll(() => page.evaluate(() => window.__shown), { timeout: 15_000 }).toEqual([{ title: 'Reply ready', body: 'Test chat' }]);
    await expect(page.locator(`.conv[data-cid="${id}"] .unread-dot`)).toBeVisible();
    // The open chat in a hidden tab: an error needs attention.
    await page.evaluate(() => { window.__hidden = false; });
    await page.locator(`.conv[data-cid="${id}"]`).click();
    // Wait for the chat to be drawn (after it is loaded and marked read). Typing before that goes into the home page's
    // message box and starts a new chat, which is what happened on the slower CI machines.
    await expect(lastReply(page)).toContainText('All done.');
    await expect(page.locator(`.conv[data-cid="${id}"] .unread-dot`)).toHaveCount(0);
    await idle(page);
    await page.evaluate(() => { window.__hidden = true; });
    await send(page, 'Fail with "Planned failure"');
    await expect.poll(() => page.evaluate(() => window.__shown.map((n) => n.title))).toEqual(['Reply ready', 'A reply needs your attention']);
    expect(JSON.stringify(await page.evaluate(() => window.__shown))).not.toContain('Part 1');
  } finally {
    await request.put('/api/settings', { data: { notifyWhenReady: false } });
  }
});
