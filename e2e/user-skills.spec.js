const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { ROOT } = require('./paths');
const { idle, send, lastReply, workspace } = require('./chat-helpers');

// Add your own skills (plan 32, intent 101): write a skill, switch it on for an agent and see its text reach the engine;
// upload a zip with a template and fill the template in an edit chat; delete a skill.

async function openAgents(page) {
  await page.goto('/');
  await expect(async () => {
    await page.locator('.nav-item[data-nav="assistants"]').click();
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}
const dialog = (page, title) => page.locator('.modal', { has: page.locator('h2', { hasText: title }) });

// Creates an agent in the builder with one skill switched on; the app then opens home with the agent chosen.
async function makeAgent(page, name, skillId, { chip, access } = {}) {
  await openAgents(page);
  await page.locator('.page-head [data-new-assistant]').click();
  const builder = dialog(page, 'Create an agent');
  await builder.locator('#fName').fill(name);
  await builder.locator('#fInstr').fill(`You are ${name}. You help with status reports.`);
  const row = builder.locator(`[data-toggle-skill="${skillId}"]`);
  await expect(row).toBeVisible();
  if (chip) await expect(row.locator('.skill-yours')).toHaveText(chip);
  await row.click();
  if (access) await builder.locator(`[data-set-access="${access}"]`).click();
  await expect(row).toHaveClass(/active/);
  await builder.locator('.modal-foot button', { hasText: 'Create agent' }).click();
  await expect(builder).toBeHidden();
  await expect(page.locator('#input')).toBeVisible();
}

test('write a skill, switch it on for an agent, and its instructions reach the engine', async ({ page }) => {
  await openAgents(page);
  await page.locator('[data-my-skills]').click();
  const list = dialog(page, 'Your skills');
  await expect(list).toContainText('You haven\'t added any skills yet.');
  await list.getByRole('button', { name: 'Add a skill' }).click();
  const editor = dialog(page, 'Add a skill');
  await editor.locator('#skTitle').fill('Pineapple rules');
  await editor.locator('#skDesc').fill('How our team ends a status report');
  await editor.locator('#skBody').fill('# Our rules\n\nAlways end a status report with the word PINEAPPLE.');
  await expect(editor.locator('#skBudget')).toContainText('of the 100 KB a chat allows');
  await editor.locator('[data-sk-view="preview"]').click();
  await expect(editor.locator('#skPreview h1')).toHaveText('Our rules');
  await editor.locator('[data-skill-tool="office:read_spreadsheet"]').check();
  await editor.locator('#skExt').fill('.xlsx');
  await expect(editor.locator('#skExtSentence')).toHaveText('This skill will join any chat where you attach .xlsx files.');
  await editor.getByRole('button', { name: 'Add skill' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Pineapple rules is ready' })).toBeVisible();
  await expect(editor).toBeHidden();
  await expect(list.locator('[data-edit-skill="my-pineapple-rules"]')).toContainText('Pineapple rules');
  await list.locator('[data-x]').click();

  await makeAgent(page, 'Pineapple helper', 'my-pineapple-rules', { chip: 'Yours' });
  await page.locator('#input').fill('Show my instructions');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page);
  const shown = lastReply(page).locator('pre code');
  await expect(shown).toContainText('## Skill: Pineapple rules');
  await expect(shown).toContainText('(Skill written by the person using this computer.)');
  await expect(shown).toContainText('Always end a status report with the word PINEAPPLE.');
});

test('upload a zip with a template, fill it in an edit chat, then delete the skill', async ({ page, request }) => {
  const zip = new JSZip();
  zip.file('team-status/SKILL.md', '---\ntitle: Team status pack\ndescription: Our status template\ntools: read_document, run_anything\n---\n\nCopy templates/Status.md and fill it in.\n');
  zip.file('team-status/templates/Status.md', '# Status\n\n{{content}}\n');
  zip.file('team-status/scripts/tidy.ps1', 'Write-Host tidy');
  const file = path.join(ROOT, 'team-status.zip');
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));

  await openAgents(page);
  await page.locator('[data-my-skills]').click();
  const list = dialog(page, 'Your skills');
  const chooser = page.waitForEvent('filechooser');
  await list.getByRole('button', { name: 'Upload a skill' }).click();
  await (await chooser).setFiles(file);
  await expect(page.locator('.toast').filter({ hasText: 'Added Team status pack. Left out tools Lumen doesn\'t have: run_anything.' })).toBeVisible();
  const editor = dialog(page, 'Edit Team status pack');
  await expect(editor.locator('#skTemplates')).toContainText('Status.md');
  await expect(editor).toContainText('Programs (not run yet)');
  await expect(editor.locator('.skill-dropped')).toContainText('run_anything');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor).toBeHidden();
  await expect(list.locator('[data-edit-skill="my-team-status-pack"] .skill-yours')).toHaveText('Uploaded');
  await list.locator('[data-x]').click();

  await makeAgent(page, 'Status helper', 'my-team-status-pack', { chip: 'Uploaded', access: 'edit' });
  await page.locator('#input').fill('Use template "templates/Status.md" from "my-team-status-pack"');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page);
  await expect(lastReply(page)).toContainText('Copied the template to Status.md.');
  await expect(lastReply(page).locator('.file-card').first()).toBeVisible();
  // Earlier specs may have moved the default project folder, so ask where it is now.
  expect(fs.readFileSync(path.join(await workspace(request), 'Status.md'), 'utf8')).toBe('# Status\n\n{{content}}\n');
  // Asked again, the copy never replaces the first.
  await send(page, 'Use template "templates/Status.md" from "my-team-status-pack"');
  await expect(lastReply(page)).toContainText('Copied the template to Status (2).md.');

  // Delete: the skill leaves the list and the builder.
  await openAgents(page);
  await page.locator('[data-my-skills]').click();
  await list.locator('[data-edit-skill="my-team-status-pack"]').click();
  const edit = dialog(page, 'Edit Team status pack');
  await edit.locator('.modal-foot [data-left]').click();
  await dialog(page, 'Delete Team status pack?').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Skill deleted' })).toBeVisible();
  await expect(edit).toBeHidden();
  await expect(list.locator('[data-edit-skill="my-team-status-pack"]')).toHaveCount(0);
  await expect(list.locator('[data-edit-skill="my-pineapple-rules"]')).toHaveCount(1);
});

test('Add a skill from the agent builder switches it on for that agent', async ({ page }) => {
  await openAgents(page);
  await page.locator('.page-head [data-new-assistant]').click();
  const builder = dialog(page, 'Create an agent');
  await builder.locator('#fAddSkill').click();
  const editor = dialog(page, 'Add a skill');
  await editor.locator('#skTitle').fill('Estimation checklist');
  await editor.locator('#skBody').fill('Size work in t-shirt sizes.');
  await editor.getByRole('button', { name: 'Add skill' }).click();
  await expect(editor).toBeHidden();
  const row = builder.locator('[data-toggle-skill="my-estimation-checklist"]');
  await expect(row).toHaveClass(/active/);
  await expect(builder.locator('#fSkillsCount')).toHaveText('· 1 on');
});

// The page loads the skill list in the background after it first appears. If that answer arrives after a skill was
// added, it must not put back the older list (it used to, on a slow machine: the new skill vanished from Capabilities).
test('a late first skill list does not hide a skill added in the meantime', async ({ page, request }) => {
  let first = true;
  await page.route('**/api/skills', async (route) => {
    if (route.request().method() !== 'GET' || !first) return route.continue();
    first = false;
    const res = await route.fetch(); // the list as it was when the page asked
    setTimeout(() => route.fulfill({ response: res }).catch(() => {}), 4000);
  });
  try {
    await openAgents(page);
    await page.locator('[data-my-skills]').click();
    await dialog(page, 'Your skills').getByRole('button', { name: 'Add a skill' }).click();
    const editor = dialog(page, 'Add a skill');
    await editor.locator('#skTitle').fill('Late list check');
    await editor.locator('#skBody').fill('Nothing to see.');
    await editor.getByRole('button', { name: 'Add skill' }).click();
    await expect(editor).toBeHidden();
    await page.waitForTimeout(5000); // the late answer lands
    await page.locator('[data-x]').click();
    await page.locator('.page-head [data-new-assistant]').click();
    await expect(dialog(page, 'Create an agent').locator('[data-toggle-skill="my-late-list-check"]')).toHaveCount(1);
  } finally { await request.delete('/api/skills/my-late-list-check'); }
});

// The editor puts the cursor in the name box just after it opens. On a slow machine that can come after the person
// has already clicked into another box; it must not pull the cursor (and the rest of their typing) away.
test('the skill editor leaves the cursor where the person already put it', async ({ page }) => {
  await page.clock.install();
  await openAgents(page);
  await page.locator('[data-my-skills]').click();
  await dialog(page, 'Your skills').getByRole('button', { name: 'Add a skill' }).click();
  const editor = dialog(page, 'Add a skill');
  await editor.locator('#skBody').focus();
  await page.clock.runFor(200); // the editor's own "focus the name" moment passes
  await expect(editor.locator('#skBody')).toBeFocused();
});
