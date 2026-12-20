// Settings > Video briefings: choose the voice from the ones installed in Windows (Automatic by default) and keep a
// pronunciation list (written → said as) with add and remove, saved with the other settings.
// The voices list is stood in for, so the test doesn't depend on the voices of this computer (the route itself is
// tested in test/briefing-settings.test.js).
const { test, expect } = require('@playwright/test');
const { home } = require('./chat-helpers');
const { DEFAULT_SAY } = require('../tools/briefing/say');

const VOICES = [
  { name: 'Microsoft David Desktop', culture: 'en-US', gender: 'Male' },
  { name: 'Microsoft Hortense Desktop', culture: 'fr-FR', gender: 'Female' },
];

async function standInVoices(page, voices = VOICES) {
  await page.route(/\/api\/briefings\/voices$/, (route) => route.fulfill({ json: { voices, builtIn: DEFAULT_SAY } }));
}

async function openBriefingSettings(page) {
  await expect(async () => {
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#briefingField')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.locator('#briefingField summary').click();
  await expect(page.locator('#sVoice')).toBeVisible();
}

const saveSettings = async (page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#briefingField')).toBeHidden(); // Settings closes once saved
};
const savedBriefing = (page) => page.evaluate(() => fetch('/api/status?fast=1').then((r) => r.json()).then((s) => s.settings.briefing ?? null));

test('99 · Video briefings in Settings: choose a voice and say project words your way', async ({ page }) => {
  await page.request.put('/api/settings', { data: { briefing: null } }); // as a fresh install: Automatic, no words
  await standInVoices(page);
  await home(page);
  await openBriefingSettings(page);

  const field = page.locator('#briefingField');
  await expect(page.locator('#sVoice')).toHaveValue(''); // Automatic
  await expect(page.locator('#sVoice option')).toHaveText(['Automatic', /Microsoft David Desktop/, /Microsoft Hortense Desktop/]);
  await expect(page.locator('#sVoiceHelp')).toContainText('Automatic uses Microsoft Mark');
  await expect(field).toContainText('Lumen already knows RAID, UAT');
  await expect(field).not.toContainText(/\b(TTS|SAPI|COM|CLI|session|token)\b/);

  // Choose a voice and add two words; remove one.
  await page.locator('#sVoice').selectOption('Microsoft David Desktop');
  await page.getByRole('button', { name: 'Add a word' }).click();
  await page.locator('.say-row').nth(0).getByLabel('Written').fill('CRM');
  await page.locator('.say-row').nth(0).getByLabel('Said as').fill('C R M');
  await page.getByRole('button', { name: 'Add a word' }).click();
  await page.locator('.say-row').nth(1).getByLabel('Written').fill('Contoso');
  await page.locator('.say-row').nth(1).getByLabel('Said as').fill('con toe so');
  await page.getByRole('button', { name: 'Add a word' }).click();
  await page.locator('.say-row').nth(2).getByLabel('Written').fill('Fabrikam');
  await page.locator('.say-row').nth(2).getByLabel('Said as').fill('fab rick am');
  await page.locator('.say-row').nth(2).getByRole('button', { name: 'Remove Fabrikam' }).click();
  await expect(page.locator('.say-row')).toHaveCount(2);
  await saveSettings(page);
  expect(await savedBriefing(page)).toEqual({ voice: 'Microsoft David Desktop', say: { CRM: 'C R M', Contoso: 'con toe so' } });

  // Opening Settings again shows what was saved.
  await openBriefingSettings(page);
  await expect(page.locator('#sVoice')).toHaveValue('Microsoft David Desktop');
  await expect(page.locator('.say-row').nth(0).getByLabel('Written')).toHaveValue('CRM');
  await expect(page.locator('.say-row').nth(1).getByLabel('Said as')).toHaveValue('con toe so');

  // A word with nothing to say is not saved: a plain message, and Settings stays open.
  await page.getByRole('button', { name: 'Add a word' }).click();
  await page.locator('.say-row').nth(2).getByLabel('Written').fill('PMO');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Say how “PMO” should be spoken, or remove that row.' })).toBeVisible();
  await expect(page.locator('.say-row').nth(2).getByLabel('Said as')).toBeFocused();

  // Back to Automatic, with the extra row removed.
  await page.locator('.say-row').nth(2).getByRole('button', { name: 'Remove PMO' }).click();
  await page.locator('#sVoice').selectOption('');
  await saveSettings(page);
  expect(await savedBriefing(page)).toEqual({ voice: null, say: { CRM: 'C R M', Contoso: 'con toe so' } });
});

test('99 · a saved voice that is no longer installed stays chosen, and no voices says so plainly', async ({ page }) => {
  await page.request.put('/api/settings', { data: { briefing: { voice: 'Microsoft Mark', say: {} } } });
  await standInVoices(page, []);
  await home(page);
  await openBriefingSettings(page);
  await expect(page.locator('#sVoiceHelp')).toContainText('No voices were found in Windows, so briefings are saved without narration.');
  await expect(page.locator('#sVoice')).toHaveValue('Microsoft Mark');
  await expect(page.locator('#sVoice option:checked')).toHaveText('Microsoft Mark (not found on this computer)');
  await saveSettings(page);
  expect(await savedBriefing(page)).toEqual({ voice: 'Microsoft Mark', say: {} });
  await page.request.put('/api/settings', { data: { briefing: null } });
});

test('99 · Get the Lumen narrator: download it once, then choose the voice of the Lumen videos', async ({ page }) => {
  await page.request.put('/api/settings', { data: { briefing: null } });
  const narrator = (state, extra = {}) => ({ name: 'Lumen narrator', size: 325535886, state, ...extra });
  let now = narrator('none');
  let posts = 0;
  let letThrough;
  const release = new Promise((r) => { letThrough = r; });
  await page.route(/\/api\/briefings\/voices$/, (route) => route.fulfill({ json: { voices: VOICES, narrator: now, builtIn: DEFAULT_SAY } }));
  await page.route(/\/api\/briefings\/narrator$/, (route) => {
    if (route.request().method() === 'POST') { posts++; now = narrator('downloading', { percent: 40 }); }
    const answer = now;
    // The next looks find it further along, then finished (the 60% look waits until the test lets it through).
    if (now.state === 'downloading') now = now.percent === 40 ? narrator('downloading', { percent: 60 }) : narrator('ready');
    return answer.percent === 60 ? release.then(() => route.fulfill({ json: answer })) : route.fulfill({ json: answer });
  });
  await home(page);
  await openBriefingSettings(page);

  const text = page.locator('#sNarratorText');
  await expect(text).toContainText('same voice as the Lumen videos');
  await expect(text).toContainText('310 MB');
  await expect(page.locator('#sVoice option')).toHaveText(['Automatic', /Microsoft David Desktop/, /Microsoft Hortense Desktop/]);
  await page.getByRole('button', { name: /Get the Lumen narrator/ }).click();
  await expect(text).toContainText('Downloading the Lumen narrator… 40%');
  // Progress checks leave the Voice list alone, so it doesn't close while someone has it open.
  await page.locator('#sVoice option').first().evaluate((o) => { o.dataset.kept = '1'; });
  letThrough();
  await expect(text).toContainText('Downloading the Lumen narrator… 60%');
  await expect(page.locator('#sVoice option[data-kept]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Get the Lumen narrator/ })).toBeHidden();
  await expect(text).toContainText('The Lumen narrator is ready');
  expect(posts).toBe(1);
  await expect(page.locator('#sVoice option')).toHaveText(['Automatic', 'Lumen narrator · the voice of the Lumen videos', /Microsoft David Desktop/, /Microsoft Hortense Desktop/]);
  await expect(page.locator('#sVoiceHelp')).toContainText('Automatic uses the Lumen narrator for English briefings');
  await expect(page.locator('#briefingField')).not.toContainText(/\b(TTS|model|CLI|session|token)\b/);

  await page.locator('#sVoice').selectOption('Lumen narrator');
  await saveSettings(page);
  expect(await savedBriefing(page)).toEqual({ voice: 'Lumen narrator', say: {} });
});
