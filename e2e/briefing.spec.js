// Plan 30, task 6. A video briefing in Lumen: its file card (Play here, and Make a video, which needs PowerPoint), the
// player (slides, captions, Sources) and the narration route's folder check. The briefing is made in setup by the real
// tool module from the CRM demo, with silent narration standing in for Windows speech. The test server has
// LUMEN_NO_POWERPOINT=1 (e2e/start-server.js), so PowerPoint is never started.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { lastReply, startChat, unique, workspace } = require('./chat-helpers');

const REPO = path.join(__dirname, '..');
process.env.LUMEN_NO_POWERPOINT = '1';

let ws, made, briefing, secret, secretWasThere;
test.beforeAll(async ({ request }) => {
  ws = await workspace(request);
  const root = path.join(ws, unique('briefing-demo'));
  fs.cpSync(path.join(REPO, 'demo'), root, { recursive: true });
  const voiceTools = require('../tools/briefing/voice');
  const wav = require('../tools/briefing/wav');
  const real = { listVoices: voiceTools.listVoices, synthesise: voiceTools.synthesise };
  voiceTools.listVoices = async () => [];
  voiceTools.synthesise = async (jobs) => {
    for (const j of jobs) { fs.mkdirSync(path.dirname(j.out), { recursive: true }); fs.writeFileSync(j.out, wav.silence(3)); }
    return { files: jobs.map((j) => ({ out: j.out, seconds: 3 })) };
  };
  try {
    made = await require('../tools/briefing/deck').buildVideoBriefing(path.join(root, 'Contoso CRM Migration.xml'), { raid: path.join(root, 'CRM Migration - RAID Log.xlsx'), root });
  } finally { Object.assign(voiceTools, real); }
  briefing = JSON.parse(fs.readFileSync(path.join(made.folder, 'briefing.json'), 'utf8'));
  // A WAV outside the project folder, where file=../../secret.wav would lead.
  secret = path.resolve(ws, '..', '..', 'secret.wav');
  secretWasThere = fs.existsSync(secret);
  if (!secretWasThere) fs.writeFileSync(secret, wav.silence(1));
});
test.afterAll(() => { if (secret && !secretWasThere) fs.rmSync(secret, { force: true }); });

const firstSentence = (text) => String(text).split(/(?<=[.!?])\s+/)[0].trim();

test('the briefing deck\'s file card plays it here; without PowerPoint, Make a video is disabled', async ({ page }) => {
  await startChat(page, `Save "${made.saved}"`);
  const card = lastReply(page).locator('.briefing-card');
  await expect(card.getByRole('button', { name: 'Play here' })).toBeVisible({ timeout: 15_000 });
  const videoBtn = card.locator('[data-briefing-video]');
  await expect(videoBtn).toBeDisabled();
  await expect(videoBtn).toHaveText(/needs PowerPoint/i);
  await expect(videoBtn).toHaveAttribute('title', /PowerPoint/);

  await card.getByRole('button', { name: 'Play here' }).click();
  await expect(page).toHaveURL(/#\/briefing\?/);
  const slide = page.locator('.briefing-slide');
  await expect(slide.locator('h2')).toHaveText(briefing.slides[0].title);
  await page.getByRole('button', { name: 'Next slide' }).click();
  await expect(slide.locator('h2')).toHaveText(briefing.slides[1].title);
  await expect(page.locator('.briefing-caption')).toHaveText(firstSentence(briefing.slides[1].text));
  // The arrow keys move too.
  await page.keyboard.press('ArrowLeft');
  await expect(slide.locator('h2')).toHaveText(briefing.slides[0].title);

  await page.getByRole('button', { name: 'Sources' }).click();
  const drawer = page.locator('.briefing-sources');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('Contoso CRM Migration.xml');
  const ref = briefing.slides.flatMap((s) => s.bullets).find((b) => b.source?.ref)?.source.ref;
  if (ref) await expect(drawer).toContainText(ref);
  expect(await page.locator('#view').innerText()).not.toMatch(/\b(TTS|COM|render|token)\b/i);
});

test('the narration route only serves a briefing\'s audio from inside the project folder', async ({ request }) => {
  const audio = path.join(made.folder, 'audio', '01.wav');
  const ok = await request.get(`/api/briefings/audio?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent(audio)}`);
  expect(ok.status()).toBe(200);
  expect(ok.headers()['content-type']).toBe('audio/wav');
  const res = await request.get(`/api/briefings/audio?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent('../../secret.wav')}`);
  expect([403, 404]).toContain(res.status());
});

test('asking for a video without PowerPoint starts nothing and says why', async ({ request }) => {
  const res = await request.post('/api/briefings/video', { data: { workspace: ws, file: made.saved } });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toMatch(/needs PowerPoint/);
  const state = await (await request.get(`/api/briefings/video?workspace=${encodeURIComponent(ws)}&file=${encodeURIComponent(made.saved)}`)).json();
  expect(state).toMatchObject({ state: 'none', powerpoint: false });
});
