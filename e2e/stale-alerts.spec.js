// Plan 29, task 4. Possibly out of date on the Program map: a requirement in a Markdown file changes, the rail badge
// counts what refers to it, the tab shows what changed, Still correct records a person's check, and Draft an update
// starts a chat with the right agent whose drafted update arrives as an Approve card that writes "(updated)" on Apply.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const BANNED = /\b(node|edge|graph|index|session|token|cli|stale|hash|fingerprint)\b/i;
let dir;

test.beforeAll(async ({ request }) => {
  // Installing the sample makes it the notebook folder. Its own Markdown definitions are only cited by documents, so the
  // test adds a small requirement, design and story of its own.
  const res = await request.post('/api/demo/install', { data: { pack: 'aidlc' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  dir = path.join((await res.json()).path, 'Stale check');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Reqs.md'), '# Requirements\n\n## BR-900 Fees\n\nThe renewal fee is $10.\n');
  fs.writeFileSync(path.join(dir, 'Design.md'), '# Design\n\n## FD-900 Pay\n\nThe payment screen charges the fee from BR-900.\n');
  fs.writeFileSync(path.join(dir, 'Stories.md'), '# Stories\n\n## US-900 Pay online\n\nAs an applicant I pay the fee from BR-900.\n');
  expect((await request.post('/api/map/build')).ok()).toBeTruthy(); // the first build records what is there: no alerts
  fs.writeFileSync(path.join(dir, 'Reqs.md'), '# Requirements\n\n## BR-900 Fees\n\nThe renewal fee is $12.\n');
  expect((await request.post('/api/map/build')).ok()).toBeTruthy();
});

test.afterAll(async ({ request }) => {
  fs.rmSync(dir, { recursive: true, force: true });
  await request.post('/api/map/build');
});

test('what changed, what refers to it, Still correct, and Draft an update with its Approve card', async ({ page, request }) => {
  await page.goto('/#/map');
  const badge = page.locator('#mapBadge');
  await expect(badge).toBeVisible({ timeout: 15_000 });
  const before = Number(await badge.textContent());
  expect(before).toBeGreaterThanOrEqual(2);

  await page.locator('[data-map-tab="stale"]').click();
  const group = page.locator('.map-stale-group[data-stale-source="BR-900"]');
  await expect(group.locator('.map-stale-head b')).toHaveText('BR-900 changed');
  await expect(group.locator('.map-stale-head')).toContainText('Reqs.md › BR-900 Fees');
  await group.locator('[data-stale-diff]').click();
  const diff = group.locator('.map-stale-diff');
  await expect(diff).toContainText('The renewal fee is $10.');
  await expect(diff).toContainText('The renewal fee is $12.');
  await expect(group.locator('li[data-stale-item]')).toHaveCount(2);
  expect(await page.locator('#view').innerText()).not.toMatch(BANNED);

  // Still correct: the story is checked, and the badge goes down by one.
  await group.locator('li[data-stale-item="US-900"] [data-stale-ok]').click();
  await expect(group.locator('li[data-stale-item="US-900"]')).toHaveCount(0);
  await expect(badge).toHaveText(String(before - 1));

  // Draft an update: a chat with the functional designer, the message built from the old and new text.
  await group.locator('li[data-stale-item="FD-900"] [data-stale-draft]').click();
  await expect(page).toHaveURL(/#\/c\/[A-Za-z0-9-]+$/, { timeout: 15_000 });
  const first = page.locator('.msg.user .bubble').first();
  await expect(first).toContainText('Before:');
  await expect(first).toContainText('Now:');
  await expect(first).toContainText('FD-900');
  await expect(first).toContainText('If you call propose_section_update, pass links: ["FD-900→BR-900"].'); // the fake engine copies it
  const id = /#\/c\/([A-Za-z0-9-]+)$/.exec(page.url())[1];
  const conv = await (await request.get(`/api/conversations/${id}`)).json();
  expect(conv.assistantId).toBe('functional-designer');
  expect(conv.access).toBe('edit');
  expect(conv.skills).toEqual(['program-map']);
  expect(conv.messages[0].attachments.map((a) => a.name).sort()).toEqual(['Design.md', 'Reqs.md']);

  // The drafted update arrives as an Approve card; Apply writes "Design (updated).md" and the original stays.
  const card = page.locator('.approval-card').last();
  await expect(card).toContainText('FD-900 Pay', { timeout: 30_000 });
  await expect(card.locator('[data-ap-apply-all]')).toHaveCount(0);
  await card.locator('[data-ap-apply]').click();
  await expect.poll(() => fs.existsSync(path.join(dir, 'Design (updated).md'))).toBe(true);
  expect(fs.readFileSync(path.join(dir, 'Design (updated).md'), 'utf8')).toContain('Updated by the test engine after BR-900 changed.');
  expect(fs.readFileSync(path.join(dir, 'Design.md'), 'utf8')).toContain('charges the fee from BR-900');
  // Apply recorded the link as checked, so the badge goes down again.
  if (before - 2) await expect(badge).toHaveText(String(before - 2));
  else await expect(badge).toBeHidden();
});
