// Intent 96 and 94: attaching files (intent 08) and pinning them (09). Upload from this computer, same-name uploads, drag and
// drop, the "/" list, Reference a file in your notebook, removing a chip, pinned files, the 25 MB limit, sending only a
// file, and a Just chat turn with a workbook. "What did I send?" makes the Test engine show what it was given.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { home, idle, send, sentReport, startChat, stored, unique, workspace, writeFile } = require('./chat-helpers');

const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sep = '[\\\\/]'; // the Test engine reports paths the Windows way; either separator is fine here
const upload = (page, files) => page.locator('#fileInput').setInputFiles(files);
const txt = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const chip = (page, name) => page.locator('#attachList .attach-chip', { hasText: name });
async function ask(page) {
  await page.locator('#input').fill('What did I send?');
  await page.locator('#input').press('Enter');
  await idle(page);
}

test('08 · upload from this computer saves the file in Attachments, shows a chip and sends it', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('100% plan')}.txt`; // a % in the name is kept as it is
  await home(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#attachBtn').click();
  await page.locator('.menu-item', { hasText: 'Upload from this device' }).click();
  await (await chooser).setFiles(txt(name, 'Uploaded text'));
  await expect(chip(page, name)).toBeVisible();
  await expect(chip(page, name)).not.toHaveClass(/uploading/);
  expect(fs.readFileSync(path.join(ws, 'Attachments', name), 'utf8')).toBe('Uploaded text');
  await ask(page);
  await expect(page.locator('.msg.user .attach-chip', { hasText: name })).toBeVisible();
  await expect(sentReport(page)).toContainText(new RegExp(`Attachments: Attachments${sep}${re(name)}`));
  await expect(sentReport(page)).toContainText(new RegExp(`\\[Attached files: "Attachments${sep}${re(name)}"\\]`));
});

test('08 · a file uploaded twice with the same name is saved as "name (2)" and nothing is overwritten', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('report')}.txt`, second = name.replace(/\.txt$/, ' (2).txt');
  await home(page);
  await upload(page, txt(name, 'first'));
  await expect(chip(page, name)).not.toHaveClass(/uploading/);
  await upload(page, txt(name, 'second'));
  await expect(chip(page, second)).toBeVisible();
  await expect(chip(page, second)).not.toHaveClass(/uploading/);
  expect(fs.readFileSync(path.join(ws, 'Attachments', name), 'utf8')).toBe('first');
  expect(fs.readFileSync(path.join(ws, 'Attachments', second), 'utf8')).toBe('second');
});

// Drags a text file over the page (dragenter) and returns the DataTransfer, to drop it with.
async function dragFile(page, name) {
  const dataTransfer = await page.evaluateHandle((n) => { const d = new DataTransfer(); d.items.add(new File(['Dropped text'], n, { type: 'text/plain' })); return d; }, name);
  await page.locator('#view').dispatchEvent('dragenter', { dataTransfer });
  return dataTransfer;
}

test('08 · files dropped on the page show the overlay and attach; a page without a message box ignores them', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('dropped')}.txt`;
  await home(page);
  const dt = await dragFile(page, name);
  await expect(page.locator('#dropOverlay')).toBeVisible();
  await expect(page.locator('#dropOverlay')).toContainText('Drop files to attach');
  await page.locator('#view').dispatchEvent('drop', { dataTransfer: dt });
  await expect(page.locator('#dropOverlay')).toBeHidden();
  await expect(chip(page, name)).not.toHaveClass(/uploading/);
  expect(fs.readFileSync(path.join(ws, 'Attachments', name), 'utf8')).toBe('Dropped text');

  const ignored = `${unique('ignored')}.txt`;
  await page.locator('[data-nav="insights"]').click();
  await expect(page.locator('#view h1', { hasText: 'Insights' })).toBeVisible();
  await expect(page.locator('#input')).toHaveCount(0);
  const dt2 = await dragFile(page, ignored);
  await expect(page.locator('#dropOverlay')).toBeHidden();
  await page.locator('#view').dispatchEvent('drop', { dataTransfer: dt2 });
  await page.waitForTimeout(500); // an upload would have landed by now
  expect(fs.existsSync(path.join(ws, 'Attachments', ignored))).toBe(false);
});

test('08 · typing / and part of a name lists matching files, names starting with it first; Enter attaches one', async ({ page, request }) => {
  const ws = await workspace(request);
  const tag = unique('q');
  const starts = writeFile(ws, `${tag}-plan.md`);
  fs.utimesSync(starts, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000)); // older, so it is first only because of its name
  writeFile(ws, `old-${tag}.md`);
  await home(page);
  await page.locator('#input').fill(`Please read /${tag}`);
  const items = page.locator('.mention-menu .menu-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(`${tag}-plan.md`);
  await expect(items.last()).toContainText(`old-${tag}.md`);
  await page.locator('#input').press('Enter');
  await expect(page.locator('.mention-menu')).toHaveCount(0);
  await expect(page.locator('#input')).toHaveValue('Please read ');
  await expect(chip(page, `${tag}-plan.md`)).toBeVisible();
  await ask(page);
  await expect(sentReport(page)).toContainText(`Attachments: ${tag}-plan.md`);
});

test('08 · Reference a file in your notebook picks a file in a subfolder and sends it with its path', async ({ page, request }) => {
  const ws = await workspace(request);
  const tag = unique('brief');
  writeFile(ws, path.join('Design', tag, `${tag}.md`));
  await home(page);
  await page.locator('#attachBtn').click();
  await page.locator('.menu-item', { hasText: 'Reference a file in your notebook' }).click();
  await expect(page.locator('#input')).toHaveValue('/');
  await expect(page.locator('#input')).toBeFocused();
  await page.locator('#input').pressSequentially(tag);
  const item = page.locator('.mention-menu .menu-item', { hasText: `${tag}.md` });
  await expect(item).toContainText(new RegExp(`Design${sep}${re(tag)}`)); // the folder it is in
  await item.click();
  await expect(chip(page, `${tag}.md`)).toBeVisible();
  await ask(page);
  await expect(sentReport(page)).toContainText(new RegExp(`Attachments: Design${sep}${re(tag)}${sep}${re(tag)}\\.md`));
});

test('08 · an attachment removed before sending is not sent, and its uploaded copy stays', async ({ page, request }) => {
  const ws = await workspace(request);
  const keep = `${unique('keep')}.txt`, drop = `${unique('remove')}.txt`;
  await home(page);
  await upload(page, [txt(keep, 'keep'), txt(drop, 'remove')]);
  await expect(chip(page, keep)).not.toHaveClass(/uploading/);
  await expect(chip(page, drop)).not.toHaveClass(/uploading/);
  await chip(page, drop).getByTitle('Remove').click();
  await expect(chip(page, drop)).toHaveCount(0);
  await ask(page);
  await expect(sentReport(page)).toContainText(new RegExp(`Attachments: Attachments${sep}${re(keep)}(\\s|$)`));
  await expect(sentReport(page)).not.toContainText(drop);
  await expect(page.locator('.msg.user .attach-chip .name')).toHaveText([keep]);
  expect(fs.existsSync(path.join(ws, 'Attachments', drop))).toBe(true);
});

test('09 · a pinned file is sent with the next two messages without attaching it again', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('pinned')}.md`;
  writeFile(ws, name);
  const id = await startChat(page, 'Say "Ready"');
  await page.locator('#attachBtn').click();
  await page.locator('.menu-item', { hasText: 'Pin a file to this chat' }).click();
  const dialog = page.locator('.modal', { hasText: 'Pin files to this chat' });
  await dialog.locator('label', { hasText: name }).locator('input').check();
  await dialog.getByRole('button', { name: 'Choose', exact: true }).click();
  await expect(page.locator('#pinnedStrip [data-pin-path]', { hasText: name })).toBeVisible();
  await expect.poll(async () => (await stored(request, id)).pinned_files.map((p) => path.basename(p))).toEqual([name]);
  for (const n of [1, 2]) {
    await send(page, `What did I send? (${n})`);
    await expect(sentReport(page)).toContainText(`Pinned: "${name}"`);
    await expect(sentReport(page)).toContainText('Attachments: none');
  }
  await expect(page.locator('.msg.user .attach-chip')).toHaveCount(0);
});

test('94 · a file over 25 MB is refused before it is sent, with the size and what to do', async ({ page, request }) => {
  const ws = await workspace(request);
  const name = `${unique('huge')}.bin`;
  const uploads = [];
  page.on('request', (r) => { if (r.url().includes('/api/upload')) uploads.push(r.url()); });
  await home(page);
  await upload(page, { name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(30 * 1024 * 1024) });
  const toast = page.locator('.toast', { hasText: `${name} is 30 MB. Files you upload can be up to 25 MB. Put it in your project folder and attach it from there instead.` });
  await expect(toast).toBeVisible();
  await expect(page.locator('#attachList .attach-chip')).toHaveCount(0);
  expect(uploads).toEqual([]);
  expect(fs.existsSync(path.join(ws, 'Attachments', name))).toBe(false);
  await page.locator('#input').fill('Still works');
  await expect(page.locator('#sendBtn')).toBeEnabled();
});

test('94 · a small file and a file over 25 MB together: the first attaches, the second is reported', async ({ page }) => {
  const small = `${unique('small')}.txt`, huge = `${unique('huge')}.bin`;
  await home(page);
  await upload(page, [txt(small, 'ok'), { name: huge, mimeType: 'application/octet-stream', buffer: Buffer.alloc(30 * 1024 * 1024) }]);
  await expect(chip(page, small)).toBeVisible();
  await expect(chip(page, small)).not.toHaveClass(/uploading/);
  await expect(page.locator('.toast', { hasText: `${huge} is 30 MB` })).toBeVisible();
  await expect(chip(page, huge)).toHaveCount(0);
});

test('94 · a failed upload gives the reason the server sent, or says the connection was interrupted', async ({ page }) => {
  const name = `${unique('refused')}.txt`, lost = `${unique('lost')}.txt`;
  await home(page);
  await page.route('**/api/upload**', (route) => (route.request().url().includes(encodeURIComponent(lost))
    ? route.abort('failed')
    : route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'The project folder can\u2019t be found.' }) })));
  await upload(page, [txt(name, 'a'), txt(lost, 'b')]);
  await expect(page.locator('.toast', { hasText: `Couldn't attach ${name}: The project folder can\u2019t be found.` })).toBeVisible();
  await expect(page.locator('.toast', { hasText: `Couldn't attach ${lost}: the connection was interrupted.` })).toBeVisible();
  await expect(page.locator('#attachList .attach-chip')).toHaveCount(0);
});

test('94 · the "/" list says when it shows only the first 5,000 files, and not for a small folder', async ({ page }) => {
  const list = (truncated) => (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ workspace: 'x', truncated, files: [{ name: 'alpha.txt', rel: 'alpha.txt', path: 'C:\\x\\alpha.txt', mtime: 1, size: 1 }] }) });
  await home(page);
  await page.route('**/api/folder/files**', list(true));
  await page.locator('#input').fill('/');
  await expect(page.locator('.mention-menu')).toContainText('Showing the first 5,000 files');
  await expect(page.locator('.mention-menu [data-mi]')).toHaveCount(1);
  await page.locator('#input').fill('');
  await page.reload();
  await expect(page.locator('#input')).toBeVisible();
  await page.unroute('**/api/folder/files**');
  await page.route('**/api/folder/files**', list(false));
  await page.locator('#input').fill('/');
  await expect(page.locator('.mention-menu [data-mi]')).toHaveCount(1);
  await expect(page.locator('.mention-menu')).not.toContainText('Showing the first 5,000');
});

test('08 · sending only a file sends "Please take a look at the attached file(s)." with the file named', async ({ page, request }) => {
  const name = `${unique('only')}.txt`;
  await home(page);
  await upload(page, txt(name, 'Only a file'));
  await expect(chip(page, name)).not.toHaveClass(/uploading/);
  await expect(page.locator('#sendBtn')).toBeEnabled();
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page);
  await expect(page.locator('.msg.user .bubble')).toHaveText(['Please take a look at the attached file(s).']);
  // The next turn replays the conversation: the first message names the file it carried.
  await send(page, 'What did I send?');
  await expect(sentReport(page)).toContainText(new RegExp(`User: Please take a look at the attached file\\(s\\)\\.\\s+\\[Attached files: "Attachments${sep}${re(name)}"\\]`));
});

test('08 · a Just chat turn with an attached workbook runs with read access and the spreadsheet tools', async ({ page, request }) => {
  const name = `${unique('budget')}.xlsx`;
  await home(page);
  await page.locator('#accessPill').click();
  await page.locator('.menu-item', { hasText: 'Just chat' }).click();
  await expect(page.locator('#accessPill')).toContainText('Chat only');
  await upload(page, { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('not really a workbook') });
  await expect(chip(page, name)).not.toHaveClass(/uploading/);
  await ask(page);
  await expect(sentReport(page)).toContainText('Access: read');
  await expect(sentReport(page)).toContainText(/File tools: .*read_spreadsheet/);
  await expect(sentReport(page)).not.toContainText(/create_spreadsheet|update_spreadsheet/); // read only
  const id = page.url().split('#/c/')[1];
  expect((await stored(request, id)).access).toBe('chat'); // only that turn was upgraded
});
