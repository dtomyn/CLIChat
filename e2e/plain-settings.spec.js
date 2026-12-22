// Intent 95: Settings says what is wrong in plain words, hides commands until asked, and a failed reply says why.
const { test, expect } = require('@playwright/test');
const { home, startChat } = require('./chat-helpers');

// A held or changed answer still on its way when a test ends must not fail it.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const COPILOT = {
  id: 'copilot-cli', name: 'GitHub Copilot', vendor: 'GitHub', description: 'GitHub Copilot', models: [], available: false, problem: 'missing',
  message: 'GitHub Copilot isn\'t installed on this computer.',
  steps: [{ text: 'Open the Start menu, type PowerShell and press Enter.' }, { text: 'Paste this line and press Enter:', command: 'winget install GitHub.Copilot' }, { text: 'Come back to Lumen and choose Check again.' }],
};

// The engine list with Copilot added as "not installed", for every status request.
async function withMissingCopilot(page) {
  await page.route(/\/api\/status(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (Array.isArray(body.providers)) body.providers = [...body.providers.filter((p) => p.id !== 'copilot-cli'), COPILOT];
    await route.fulfill({ response: res, json: body });
  });
}

// The clipboard's text. Windows keeps text on the clipboard with \r\n line ends, so they are read back as \n.
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'));

async function openSettings(page) {
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#providerCards')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

test('95 · a missing engine shows one plain sentence, and its steps only when opened', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await withMissingCopilot(page);
  await home(page);
  await openSettings(page);
  const card = page.locator('.engine-card', { hasText: 'GitHub Copilot' });
  await expect(card).toContainText("GitHub Copilot isn't set up on this computer yet. You, or your IT team, can set it up in a few minutes.");
  await expect(page.locator('#providerCards')).not.toContainText('pluggable');
  await expect(page.locator('#engineField')).not.toContainText('providers');
  await expect(page.locator('#engineField')).toContainText('Lumen uses an AI tool installed on this computer');
  await expect(card.getByText('winget install GitHub.Copilot')).toBeHidden(); // no command until the steps are opened
  await card.getByText('How to set this up').click();
  await expect(card.getByText('winget install GitHub.Copilot')).toBeVisible();
  await card.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => clipboard(page)).toBe('winget install GitHub.Copilot');
  await card.getByRole('button', { name: 'Copy these steps for my IT team' }).click();
  await expect.poll(() => clipboard(page)).toContain('1. Open the Start menu, type PowerShell and press Enter.');
  expect(await clipboard(page)).toContain('2. Paste this line and press Enter:\n   winget install GitHub.Copilot');
});

test('95 · a reply that fails because the engine is signed out says so, with the raw text under Show details', async ({ page }) => {
  await startChat(page, 'Fail with "401 unauthorized: token expired"');
  const card = page.locator('.error-card').last();
  await expect(card).toContainText("You're signed out of Test engine.");
  await expect(card).toContainText('Check again');
  await expect(card.getByText('token expired')).toBeHidden();
  await card.getByText('Show details').click();
  await expect(card.getByText('401 unauthorized: token expired')).toBeVisible();
});
