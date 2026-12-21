const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { idle, workspace } = require('./chat-helpers');

// Plan 32, Release 3 (intent 101): an approved program runs in the Microsoft MXC sandbox. The card says so, the program
// writes in the project folder, and a write to a file elsewhere in the person's folder fails. Skipped unless the test
// server was started with LUMEN_MXC_EXEC naming wxc-exec.exe on a computer that supports the sandbox:
//   $env:LUMEN_MXC_EXEC = 'C:\path\to\wxc-exec.exe'; npx playwright test e2e/skill-sandbox.spec.js

const SKILL = 'my-sandbox-probe';
const PROBE = `const fs = require('fs');
let outside = 'written';
try { fs.writeFileSync(process.argv[2], 'escaped'); } catch (e) { outside = 'blocked ' + e.code; }
fs.writeFileSync('sandbox-inside.txt', 'ok');
console.log('outside ' + outside);`;

test('an approved program runs in the sandbox: the card says so, and a write outside the project folder fails', async ({ page, request }) => {
  test.skip(!process.env.LUMEN_MXC_EXEC, 'LUMEN_MXC_EXEC is not set');
  const outside = path.join(os.homedir(), `lumen-sandbox-e2e-${crypto.randomUUID()}.txt`);
  expect((await request.post('/api/skills', { data: { title: 'Sandbox probe', description: 'Tries to write outside', body: 'Run scripts/probe.js when asked.' } })).ok()).toBeTruthy();
  try {
    expect((await request.post(`/api/skills/${SKILL}/files?kind=scripts&name=probe.js`, { headers: { 'Content-Type': 'application/octet-stream' }, data: Buffer.from(PROBE) })).ok()).toBeTruthy();
    const allowed = await (await request.post(`/api/skills/${SKILL}/programs`)).json();
    test.skip(!allowed.sandbox, 'the sandbox is not available on this computer');
    expect(allowed.state).toBe('ok');

    // The editor's Programs part says where programs run, and what the sandbox sends to Microsoft.
    await page.goto('/');
    await expect(async () => {
      await page.locator('.nav-item[data-nav="assistants"]').click();
      await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    await page.locator('[data-my-skills]').click();
    const list = page.locator('.modal', { has: page.locator('h2', { hasText: 'Your skills' }) });
    await list.locator(`[data-edit-skill="${SKILL}"]`).click();
    const editor = page.locator('.modal', { has: page.locator('h2', { hasText: 'Edit Sandbox probe' }) });
    await expect(editor.locator('#skPrograms')).toContainText('Runs in a sandbox: only your project folder, no internet.');
    await expect(editor.locator('#skPrograms')).toContainText('required diagnostic events to Microsoft');
    await editor.locator('[data-x]').click();
    await list.locator('[data-x]').click();

    // The AI (the stand-in engine) asks to run it in an edit chat with the skill on.
    const res = await request.post('/api/chat', { data: { message: `Run program "scripts/probe.js" from "${SKILL}" with "${outside}"`, skills: [SKILL], access: 'edit' } });
    const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    const id = events.find((e) => e.type === 'conversation').conversation.id;
    await page.goto(`/#/c/${encodeURIComponent(id)}`);
    const card = page.locator('.approval-card.script').last();
    await expect(card).toContainText('Run probe.js');
    await expect(card.locator('.ap-sandbox')).toHaveText('Runs in a sandbox: only your project folder, no internet');
    await expect(card).toContainText('it can change files only in this chat\'s project folder');
    await card.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.locator('.toast').filter({ hasText: 'Ran probe.js' })).toBeVisible({ timeout: 30_000 });
    await idle(page);
    const ran = page.locator('.approval-card.script').first();
    await expect(ran.locator('.status-tag')).toContainText('Ran');
    await expect(ran.locator('.ap-sandbox')).toHaveText('Runs in a sandbox: only your project folder, no internet');
    await ran.locator('summary', { hasText: 'Output' }).click();
    await expect(ran.locator('.ap-output')).toContainText('outside blocked');
    expect(fs.existsSync(outside)).toBe(false);
    expect(fs.readFileSync(path.join(await workspace(request), 'sandbox-inside.txt'), 'utf8')).toBe('ok');
    // The audit line says the run was in the sandbox.
    const { DATA } = require('./paths');
    const audit = fs.readFileSync(path.join(DATA, 'skill-script-audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(audit.some((l) => l.event === 'run' && l.skill === SKILL && l.sandbox === 'mxc')).toBe(true);
  } finally {
    fs.rmSync(outside, { force: true });
    await request.delete(`/api/skills/${SKILL}`);
  }
});
