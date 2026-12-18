// Intent 96: the main chat paths of intents 05 and 06. Sending, the reply streaming in, Stop (button and Esc), a reply
// that keeps running after a refresh or after the page is closed, errors with Try again, and the access pill.
// Each test starts its own chat from the home screen, using the Test engine's phrases (e2e/start-server.js).
const { test, expect } = require('@playwright/test');
const { busy, chatId, home, idle, lastReply, send, startChat, stored } = require('./chat-helpers');

test('05 · a message and its reply appear, and the chat is listed in the sidebar with a title', async ({ page, request }) => {
  const id = await startChat(page, 'Say "Hello from the test engine"');
  await expect(page.locator('.msg.user .bubble')).toHaveText(['Say "Hello from the test engine"']);
  await expect(lastReply(page).locator('.md')).toHaveText('Hello from the test engine');
  await expect(page.locator(`.conv[data-cid="${id}"] .conv-title`)).toHaveText('Test chat');
  await expect(page.locator('#chatTitle')).toHaveText('Test chat');
  const c = await stored(request, id);
  expect(c.messages.map((m) => [m.role, m.content])).toEqual([['user', 'Say "Hello from the test engine"'], ['assistant', 'Hello from the test engine']]);
});

test('05 · a turn streams "conversation" first and "done" last; a new chat gets its title after that', async ({ request }) => {
  const turn = async (data) => {
    const res = await request.post('/api/chat', { data });
    expect(res.ok()).toBeTruthy();
    return (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  };
  const first = await turn({ message: 'Say "one"' });
  expect(first[0].type).toBe('conversation');
  expect(first.map((e) => e.type).slice(-2)).toEqual(['done', 'title']);
  const next = await turn({ conversationId: first[0].conversation.id, message: 'Say "two"' });
  expect(next[0].type).toBe('conversation');
  expect(next.map((e) => e.type)).toEqual(['conversation', 'text', 'done']);
});

test('05 · Stop ends a reply, keeps what was written and frees the message box', async ({ page, request }) => {
  const id = await startChat(page, 'Take 30 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 2.');
  await expect(page.locator(`.conv[data-cid="${id}"] .live-dot`)).toBeVisible(); // a running chat shows a live dot
  await page.locator('#sendBtn').click();
  await idle(page);
  await expect(lastReply(page)).toContainText('Stopped');
  await expect(lastReply(page)).toContainText('Part 1.');
  await expect(lastReply(page)).not.toContainText('All done');
  await expect.poll(async () => (await stored(request, id)).messages[1]?.stopped, { timeout: 10_000 }).toBe(true);
  expect((await stored(request, id)).messages[1].content).toContain('Part 2.');
  await send(page, 'Say "Still here"');
  await expect(lastReply(page).locator('.md')).toHaveText('Still here');
});

test('05 · Esc stops a reply, but an Esc that closes a menu does not', async ({ page, request }) => {
  const id = await startChat(page, 'Take 30 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await page.locator('#chatMenuBtn').click();
  await expect(page.locator('.menu-item', { hasText: 'Copy whole conversation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await busy(page);
  await page.locator('#input').focus();
  await page.keyboard.press('Escape');
  await idle(page);
  await expect(lastReply(page)).toContainText('Stopped');
  await expect.poll(async () => (await stored(request, id)).messages[1]?.stopped, { timeout: 10_000 }).toBe(true);
  await send(page, 'Say "Back again"');
  await expect(lastReply(page).locator('.md')).toHaveText('Back again');
});

test('05 · a second message to a chat that is still replying is refused and changes nothing', async ({ page, request }) => {
  const id = await startChat(page, 'Take 30 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  const res = await request.post('/api/chat', { data: { conversationId: id, message: 'Say "Too soon"' } });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toBe('Wait for the current reply to finish first.');
  await page.locator('#sendBtn').click();
  await idle(page);
  await expect.poll(async () => (await stored(request, id)).messages[1]?.stopped, { timeout: 10_000 }).toBe(true);
  expect((await stored(request, id)).messages.map((m) => m.content).join('\n')).not.toContain('Too soon');
});

test('05 · after a refresh mid-reply the chat shows the reply so far and carries on to the whole reply', async ({ page, request }) => {
  const id = await startChat(page, 'Take 6 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 2.');
  await page.reload();
  await expect(page.locator('.msg.user .bubble')).toHaveText(['Take 6 seconds']);
  await busy(page);
  // Intent 83: the text written before the refresh is there at once, not a "thinking" placeholder.
  await expect(lastReply(page)).toContainText('Part 2.', { timeout: 3000 });
  await expect(page.locator(`.conv[data-cid="${id}"] .live-dot`)).toBeVisible();
  await expect(lastReply(page)).toContainText('All done.', { timeout: 20_000 });
  await idle(page);
  const c = await stored(request, id);
  expect(c.messages[1].content).toMatch(/^Part 1\. .*All done\.$/);
  expect(c.messages[1].stopped).toBeUndefined();
});

test('05 · Stop still works on a reply picked up after a refresh', async ({ page, request }) => {
  const id = await startChat(page, 'Take 30 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await page.reload();
  await busy(page);
  await page.locator('#sendBtn').click();
  await expect(lastReply(page)).toContainText('Stopped', { timeout: 15_000 });
  await idle(page);
  const c = await stored(request, id);
  expect(c.messages[1].stopped).toBe(true);
  expect(c.messages[1].content).toContain('Part 1.');
});

test('05 · closing the page mid-reply still saves the whole reply', async ({ page, request }) => {
  const id = await startChat(page, 'Take 2 seconds', { wait: false });
  await expect(lastReply(page)).toContainText('Part 1.');
  await page.close();
  await expect.poll(async () => (await stored(request, id)).messages[1]?.content || '', { timeout: 15_000 }).toContain('All done.');
  expect((await stored(request, id)).messages[1].stopped).toBeUndefined();
});

test('05 · an error shows "Something went wrong." with Try again, and is kept after a reload', async ({ page, request }) => {
  const id = await startChat(page, 'Fail with "Planned failure"');
  const card = lastReply(page).locator('.error-card');
  await expect(card).toContainText('Something went wrong.');
  await expect(card).toContainText('Planned failure');
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect((await stored(request, id)).messages[1].error).toBe('Planned failure');
  await page.reload();
  await expect(lastReply(page).locator('.error-card')).toContainText('Planned failure');
  // "Fail with" fails every time: trying again replaces the failed reply with a new failed one, not a second turn.
  await lastReply(page).getByRole('button', { name: 'Try again' }).click();
  await idle(page);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expect(page.locator('.error-card')).toHaveCount(1);
  expect((await stored(request, id)).messages).toHaveLength(2);
});

test('05 · Try again on a failed reply produces a reply', async ({ page, request }) => {
  const id = await startChat(page, 'Fail once with "Planned failure" then Say "Second time lucky"');
  await expect(lastReply(page).locator('.error-card')).toContainText('Planned failure');
  await lastReply(page).getByRole('button', { name: 'Try again' }).click();
  await expect(lastReply(page).locator('.md')).toHaveText('Second time lucky');
  await idle(page);
  await expect(page.locator('.error-card')).toHaveCount(0);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  const c = await stored(request, id);
  expect(c.messages.map((m) => [m.role, m.error || m.content])).toEqual([['user', 'Fail once with "Planned failure" then Say "Second time lucky"'], ['assistant', 'Second time lucky']]);
});

// Makes the chat `id` take 1.5 seconds to open. `requested`: the page has started loading it. Type only after that: a
// click sets the address and the page reads it a moment later, so a message sent in between would change the address
// before the chat is ever asked for (a person can't press Enter that fast). `opened`: the page has had the chat and a
// moment to draw it.
async function slowToOpen(page, id) {
  await page.route(`**/api/conversations/${id}`, async (route) => {
    if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 1500));
    await route.fallback();
  });
  const isLoad = (r) => r.url().endsWith(`/api/conversations/${id}`) && r.method() === 'GET';
  return {
    requested: page.waitForRequest(isLoad),
    opened: page.waitForResponse((r) => isLoad(r.request())).then(() => page.waitForTimeout(500)),
  };
}

test('05 · a message sent from the home page while a clicked chat is still opening starts a new chat, and the page stays on it', async ({ page, request }) => {
  const clicked = await startChat(page, 'Say "The chat that was clicked"');
  await home(page);
  const { requested, opened } = await slowToOpen(page, clicked);
  // The new chat gets its id only after the clicked chat has loaded, so until then the address still names that chat.
  await page.route('**/api/chat', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.fallback(); });
  await page.locator(`.conv[data-cid="${clicked}"]`).click();
  await requested;
  await page.locator('#input').fill('Say "Sent while it opened"');
  await page.locator('#input').press('Enter');
  await opened;
  await expect(page.locator('.msg.user .bubble')).toHaveText(['Say "Sent while it opened"']);
  await expect(lastReply(page).locator('.md')).toHaveText('Sent while it opened');
  await expect(page).toHaveURL(/#\/c\//);
  const id = chatId(page);
  expect(id).not.toBe(clicked);
  await expect(page.locator(`.conv.active[data-cid="${id}"]`)).toHaveCount(1);
  expect((await stored(request, id)).messages.map((m) => m.content)).toEqual(['Say "Sent while it opened"', 'Sent while it opened']);
  expect((await stored(request, clicked)).messages).toHaveLength(2);
});

test('05 · a message sent in a chat while another clicked chat is still opening stays in that chat, and so does the page', async ({ page, request }) => {
  const clicked = await startChat(page, 'Say "The chat that was clicked"');
  const id = await startChat(page, 'Say "The chat on screen"');
  const { requested, opened } = await slowToOpen(page, clicked);
  await page.locator(`.conv[data-cid="${clicked}"]`).click();
  await requested;
  await page.locator('#input').fill('Say "Sent while the other opened"');
  await page.locator('#input').press('Enter');
  await opened;
  await expect(page.locator('.msg.user .bubble')).toHaveText(['Say "The chat on screen"', 'Say "Sent while the other opened"']);
  await expect(lastReply(page).locator('.md')).toHaveText('Sent while the other opened');
  expect(chatId(page)).toBe(id);
  await idle(page);
  expect((await stored(request, id)).messages).toHaveLength(4);
  expect((await stored(request, clicked)).messages).toHaveLength(2);
});

test('06 · switching a chat to Read my files and back: the pill and the saved chat agree', async ({ page, request }) => {
  const id = await startChat(page, 'Say "Access check"');
  const pick = async (label, short, stored_) => {
    await page.locator('#accessPill').click();
    await page.locator('.menu-item', { hasText: label }).click();
    await expect(page.locator('#accessPill')).toContainText(short);
    await expect.poll(async () => (await stored(request, id)).access).toBe(stored_);
  };
  await pick('Read my files', 'Can read files', 'read');
  await page.reload();
  await expect(page.locator('#accessPill')).toContainText('Can read files');
  await pick('Create & edit files', 'Can edit files', 'edit');
  await page.reload();
  await expect(page.locator('#accessPill')).toContainText('Can edit files');
  expect(chatId(page)).toBe(id);
});
