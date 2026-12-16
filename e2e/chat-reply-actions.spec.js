// Intent 96: acting on a reply (intents 10, 11 and 12). Copy and Ctrl+Shift+C, Retry, thumbs up and down (and Insights),
// suggested next steps, file cards and Export to Word, copying a code block and a table, and the keyboard shortcuts.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { busy, home, idle, lastReply, replies, send, sentReport, startChat, stored, unique, workspace, writeFile } = require('./chat-helpers');

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
// Windows keeps text on the clipboard with \r\n line ends; they are read back as \n.
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));
const blur = (page) => page.evaluate(() => document.activeElement?.blur());

test('10 · Copy puts a reply on the clipboard, Ctrl+Shift+C copies the last reply, and ⋯ copies the whole chat', async ({ page }) => {
  await home(page);
  await blur(page);
  await page.keyboard.press('Control+Shift+C');
  await expect(page.locator('.toast', { hasText: 'No reply to copy yet' })).toBeVisible();

  await startChat(page, 'Say "First **reply**"');
  await send(page, 'Say "Second reply"');
  const first = replies(page).first();
  await first.hover();
  await first.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(first.locator('[data-copy-msg]')).toContainText('Copied');
  await expect.poll(() => clipboard(page)).toBe('First **reply**'); // the reply's Markdown

  await blur(page);
  await page.keyboard.press('Control+Shift+C');
  await expect(page.locator('.toast', { hasText: 'Last reply copied' })).toBeVisible();
  await expect.poll(() => clipboard(page)).toBe('Second reply');

  await page.locator('#chatMenuBtn').click();
  await page.locator('.menu-item', { hasText: 'Copy whole conversation' }).click();
  await expect(page.locator('.toast', { hasText: 'Conversation copied' })).toBeVisible();
  await expect.poll(() => clipboard(page)).toBe('You:\nSay "First **reply**"\n\n---\n\nLumen:\nFirst **reply**\n\n---\n\nYou:\nSay "Second reply"\n\n---\n\nLumen:\nSecond reply');
});

test('11 · Retry replaces the reply with a new one and keeps the message and its attachment', async ({ page, request }) => {
  const name = `${unique('retry')}.txt`;
  await home(page);
  await page.locator('#fileInput').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('Retry me') });
  await expect(page.locator('#attachList .attach-chip', { hasText: name })).not.toHaveClass(/uploading/);
  await page.locator('#input').fill('What did I send?');
  await page.locator('#input').press('Enter');
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page);
  const id = page.url().split('#/c/')[1];
  const before = await lastReply(page).getAttribute('data-mid');
  await lastReply(page).hover();
  await lastReply(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(lastReply(page)).not.toHaveAttribute('data-mid', before);
  await idle(page);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expect(replies(page)).toHaveCount(1);
  await expect(page.locator('.msg.user .attach-chip', { hasText: name })).toBeVisible();
  await expect(sentReport(page)).toContainText(name); // the engine got the file again
  const c = await stored(request, id);
  expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  expect(c.messages[0].attachments.map((a) => a.name)).toEqual([name]);
  expect(c.messages[1].id).not.toBe(before);
});

test('10 · thumbs up and down are saved, shown after a reload and counted in Insights', async ({ page, request }) => {
  const id = await startChat(page, 'Say "Good answer"');
  await send(page, 'Say "Weak answer"');
  const up = replies(page).nth(0).locator('[data-rate="up"]');
  await up.click();
  await expect(page.locator('.toast', { hasText: 'Thanks for the feedback' })).toBeVisible();
  await expect(up).toHaveClass(/active/);
  await up.click(); // clicking it again undoes it
  await expect(up).not.toHaveClass(/active/);
  await expect.poll(async () => (await stored(request, id)).messages[1].feedback).toBeUndefined();
  await up.click();
  await expect(up).toHaveClass(/active/);

  const note = `Note ${unique('fb')} ${'x'.repeat(2100)}`;
  await replies(page).nth(1).locator('[data-rate="down"]').click();
  const dialog = page.locator('.modal', { hasText: 'What went wrong?' });
  await dialog.getByRole('button', { name: 'Too long' }).click();
  await dialog.locator('#fbNote').fill(note);
  await dialog.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.locator('.toast', { hasText: 'Thanks — noted' })).toBeVisible();
  await expect(replies(page).nth(1).locator('[data-rate="down"]')).toHaveClass(/active/);

  const c = await stored(request, id);
  expect(c.messages[1].feedback.rating).toBe('up');
  expect(c.messages[3].feedback).toMatchObject({ rating: 'down', reason: 'Too long' });
  expect(c.messages[3].feedback.note.startsWith(note.slice(0, 30))).toBe(true);
  expect(c.messages[3].feedback.note.length).toBeLessThanOrEqual(2000);

  await page.reload();
  await expect(replies(page).nth(0).locator('[data-rate="up"]')).toHaveClass(/active/);
  await expect(replies(page).nth(1).locator('[data-rate="down"]')).toHaveClass(/active/);
  await expect(replies(page).nth(1).locator('[data-rate="down"]')).toHaveAttribute('title', /Too long/);

  await page.locator('[data-nav="insights"]').click();
  await expect(page.locator('.insights-table tr', { hasText: note.slice(0, 30) })).toContainText('Too long');
  const lumen = (await (await request.get('/api/insights')).json()).assistants.find((a) => a.id === 'lumen');
  expect(lumen.up).toBeGreaterThanOrEqual(1);
});

const STEPS = 'Here is the plan.\n\n**Suggested next steps:**\n- Draft the memo\n- Book the review\n- Send the summary';

test('10 · three suggested next steps show as chips: Shift-click fills the box, click sends; none on older or running replies', async ({ page }) => {
  await startChat(page, `Say "${STEPS}"`);
  const chips = page.locator('.suggest-chip');
  await expect(chips).toHaveText(['Draft the memo', 'Book the review', 'Send the summary']);
  await chips.nth(1).click({ modifiers: ['Shift'] });
  await expect(page.locator('#input')).toHaveValue('Book the review');
  await expect(page.locator('.msg.user')).toHaveCount(1);

  await page.locator('#input').fill('');
  await chips.nth(0).click();
  await expect(page.locator('.msg.user')).toHaveCount(2);
  await idle(page);
  await expect(page.locator('.msg.user .bubble').last()).toHaveText('Draft the memo');
  await expect(chips).toHaveCount(0); // the older reply keeps its text but shows no chips

  await send(page, `Say "${STEPS}"`);
  await expect(chips).toHaveCount(3);
  await send(page, 'Take 2 seconds', { wait: false });
  await busy(page);
  await expect(lastReply(page)).toContainText('Part 1.');
  await expect(chips).toHaveCount(0);
  await idle(page);
});

test('10 · one "Suggested next step:" line gives one chip, and ↑ in the empty box fills it in', async ({ page }) => {
  await startChat(page, 'Say "All set.\n\n**Suggested next step:** Write the summary for the board"');
  await expect(page.locator('.suggest-chip')).toHaveText(['Write the summary for the board']);
  await expect(page.locator('.suggest-hint')).toContainText('fills in the suggested next step');
  await page.locator('#input').focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#input')).toHaveValue('Write the summary for the board');
});

test('12 · a reply that saved a file shows its card, and Export › Word saves a copy in Exports', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('notes')}.md`;
  writeFile(ws, name, '# Notes\n');
  const id = await startChat(page, `Save "${name}"`);
  await expect(lastReply(page).locator('.file-card', { hasText: name })).toContainText('Saved to your project folder');
  await lastReply(page).hover();
  await lastReply(page).getByRole('button', { name: 'Export', exact: true }).click();
  await page.locator('.menu-item', { hasText: 'Word document (.docx)' }).click();
  await expect(page.locator('.toast', { hasText: /Saved .+\.docx to your folder/ })).toBeVisible();
  await expect(lastReply(page).locator('.file-card', { hasText: '.docx' })).toBeVisible();
  const docx = (await stored(request, id)).messages[1].files.find((f) => f.endsWith('.docx'));
  expect(path.dirname(docx).toLowerCase()).toBe(path.join(ws, 'Exports').toLowerCase());
  expect(fs.statSync(docx).size).toBeGreaterThan(0);
});

test('10 · Copy on a code block copies the code, and Copy table copies the table for Excel and Word', async ({ page }) => {
  await startChat(page, 'Say "Here you go.\n\n```js\nconst total = 1 + 2;\n```\n\n| Item | Cost |\n|---|---|\n| Venue | 100 |\n| Food | 50 |"');
  await lastReply(page).locator('[data-copy-code]').click();
  await expect.poll(async () => (await clipboard(page)).trim()).toBe('const total = 1 + 2;');
  await lastReply(page).locator('[data-copy-table]').click();
  await expect.poll(() => clipboard(page)).toBe('Item\tCost\nVenue\t100\nFood\t50'); // separate cells in Excel
  const html = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return item.types.includes('text/html') ? (await item.getType('text/html')).text() : '';
  });
  expect(html).toContain('<table');
  expect(html).toContain('Venue');
});

test('10 · "/" jumps to the message box, Ctrl+/ shows the shortcut list and Ctrl+K, Enter starts a new chat', async ({ page }) => {
  await startChat(page, 'Say "Shortcuts"');
  await blur(page);
  await expect(page.locator('#input')).not.toBeFocused();
  await page.keyboard.press('/');
  await expect(page.locator('#input')).toBeFocused();
  await expect(page.locator('#input')).toHaveValue(''); // the "/" moved the focus and wasn't typed
  await page.keyboard.press('Control+/');
  const dialog = page.locator('.modal', { hasText: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Copy the last reply');
  await expect(dialog).toContainText('Find agents, tasks, prompts and chats');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Control+K'); // opens Find (intent 75); Enter on its empty box starts a new chat
  await expect(page.locator('.find-input')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(/#\/c\//);
  await expect(page.locator('.msg')).toHaveCount(0);
  await expect(page.locator('#input')).toBeVisible();
});
