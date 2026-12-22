// Skills in the team library (plan 32, design 32-team-skills): a team skill shows under Agents › Your skills, From your
// team, and in Capabilities with the Team mark and who shared it; it opens read-only, you can start your own version
// from it, and its text reaches the engine. A skill of yours can be shared with the team from its editor.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { ROOT, DATA } = require('./paths');
const { idle, lastReply } = require('./chat-helpers');

const SKILL_MD = '---\ntitle: Status steps\ndescription: How our team writes a status report\ntools: office:read_spreadsheet\nextensions: .xlsx\n---\n\n# Status steps\n\nAlways end a status report with the word PINEAPPLE.\n';
const FILES = { 'SKILL.md': SKILL_MD, 'references/checklist.md': '# Checklist\n\n- Dates\n', 'scripts/tidy.js': 'console.log("tidy the tracker")' };

// A fresh team library folder holding skills/status-steps, settled (its .shared.json lists every file's hash).
function library() {
  const dir = path.join(ROOT, `team skills ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  const folder = path.join(dir, 'skills', 'status-steps');
  const hashes = {};
  for (const [rel, text] of Object.entries(FILES)) {
    const f = path.join(folder, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    hashes[rel] = crypto.createHash('sha256').update(Buffer.from(text)).digest('hex');
  }
  fs.writeFileSync(path.join(folder, '.shared.json'), JSON.stringify({ sharedBy: 'Priya', sharedAt: '2026-12-03T10:00:00.000Z', files: hashes }));
  return dir;
}
const dialog = (page, title) => page.locator('.modal', { has: page.locator('h2', { hasText: title }) });
async function toAgents(page) {
  await expect(async () => {
    await page.locator('.nav-item[data-nav="assistants"]').click();
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

test.afterEach(async ({ request }) => {
  await request.delete('/api/skills/my-status-steps-my-copy');
  await request.put('/api/settings', { data: { teamLibrary: '' } }); // as e2e/start-server.js sets it: the copies go
});

test('a team skill: listed with Team and who shared it, opened read-only, started from, and its text reaches the engine', async ({ page, request }) => {
  const dir = library();
  await page.goto('/');
  expect((await request.put('/api/settings', { data: { teamLibrary: dir } })).ok()).toBeTruthy();
  await page.reload();
  // The page draws the message box only after it has wired its buttons (main.js boot → bindChrome → route); a click on
  // Settings before then does nothing.
  await expect(page.locator('#input')).toBeVisible({ timeout: 15_000 });
  // Refresh in Settings reads the library; the skill comes along without loading the page again.
  await page.locator('#settingsBtn').click();
  await page.locator('#sTeamRefresh').click();
  await expect(page.locator('.toast').filter({ hasText: 'Team library read again.' })).toBeVisible();
  await expect(page.locator('#teamField')).toContainText('1 skill');
  await page.keyboard.press('Escape');

  // Agents › Your skills: From your team.
  await toAgents(page);
  await page.locator('[data-my-skills]').click();
  const list = dialog(page, 'Your skills');
  const teamRow = list.locator('#teamSkills [data-edit-skill="team-status-steps"]');
  await expect(teamRow).toContainText('Status steps');
  await expect(teamRow.locator('.skill-yours')).toHaveText('Team');
  await expect(teamRow).toContainText('Shared by Priya');
  await expect(list.locator('#mySkills [data-edit-skill="team-status-steps"]')).toHaveCount(0);

  // Opened read-only: no Save, Delete, Download or Share; Preview, View and the tick boxes still work.
  await teamRow.click();
  const view = dialog(page, 'Status steps');
  await expect(view).toContainText('Shared by Priya');
  await expect(view.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
  await expect(view.locator('[data-left]')).toHaveCount(0);
  await expect(view.getByRole('button', { name: 'Download' })).toHaveCount(0);
  await expect(view.getByRole('button', { name: 'Share with my team' })).toHaveCount(0);
  await expect(view.locator('[data-add-skill-file]')).toHaveCount(0);
  await expect(view.locator('[data-remove-skill-file]')).toHaveCount(0);
  await expect(view.locator('#skTitle')).toBeDisabled();
  await expect(view.locator('[data-skill-tool="office:read_spreadsheet"]')).toBeChecked();
  await expect(view.locator('[data-skill-tool="office:read_spreadsheet"]')).toBeDisabled();
  await view.locator('[data-sk-view="preview"]').click();
  await expect(view.locator('#skPreview')).toContainText('Always end a status report with the word PINEAPPLE.');
  await expect(view.locator('#skRefs')).toContainText('checklist.md');
  await view.getByRole('button', { name: 'View scripts/tidy.js' }).click();
  await expect(view.locator('#skScriptView')).toContainText('tidy the tracker');
  await expect(view.locator('#skPrograms')).toContainText('Allow this skill to run programs');
  // File types: this person's own tick, saved at once.
  await expect(view.locator('#skExtSentence')).toHaveText('This skill will join any chat where you attach .xlsx files.');
  await expect(view.locator('#skExtConfirm')).not.toBeChecked();
  await view.locator('#skExtConfirm').check();
  await expect(page.locator('.toast').filter({ hasText: 'Status steps will join chats where you attach .xlsx files.' })).toBeVisible();
  expect((await (await request.get('/api/skills')).json()).find((s) => s.id === 'team-status-steps').extensions).toEqual(['.xlsx']);
  await view.locator('#skExtConfirm').uncheck();
  await expect(page.locator('.toast').filter({ hasText: 'Status steps won\'t join chats by file type.' })).toBeVisible();

  // Start from this skill: Add a skill, filled in from it; its files all come along.
  await view.getByRole('button', { name: 'Start from this skill' }).click();
  const editor = dialog(page, 'Add a skill');
  await expect(editor).toContainText('A copy of your team\'s skill "Status steps"');
  await expect(editor.locator('#skTitle')).toHaveValue('Status steps (my copy)');
  await expect(editor.locator('#skBody')).toHaveValue(/PINEAPPLE/);
  await expect(editor.locator('.skill-copied-files')).toContainText('checklist.md, tidy.js');
  await expect(view).toBeHidden();
  await editor.getByRole('button', { name: 'Add skill' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Status steps (my copy) is ready' })).toBeVisible();
  await expect(editor).toBeHidden();
  const mine = list.locator('#mySkills [data-edit-skill="my-status-steps-my-copy"]');
  await expect(mine.locator('.skill-yours')).toHaveText('Yours');
  const copy = path.join(DATA, 'skills', 'my-status-steps-my-copy');
  expect(fs.readFileSync(path.join(copy, 'scripts', 'tidy.js'), 'utf8')).toBe(FILES['scripts/tidy.js']);
  expect(JSON.parse(fs.readFileSync(path.join(copy, '.origin.json'), 'utf8'))).toMatchObject({ origin: 'copied', from: 'team' });

  // Share with my team, from the editor of a skill of yours: a confirmation naming the folder, then the folder there.
  await mine.click();
  const edit = dialog(page, 'Edit Status steps (my copy)');
  await edit.getByRole('button', { name: 'Share with my team' }).click();
  const confirm = dialog(page, 'Share “Status steps (my copy)” with your team?');
  await expect(confirm).toContainText(dir);
  await confirm.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Shared “Status steps (my copy)” with your team' })).toBeVisible();
  expect(fs.readFileSync(path.join(dir, 'skills', 'status-steps-my-copy', 'SKILL.md'), 'utf8')).toMatch(/PINEAPPLE/);
  expect(fs.existsSync(path.join(dir, 'skills', 'status-steps-my-copy', '.shared.json'))).toBe(true);
  expect(fs.existsSync(path.join(dir, 'skills', 'status-steps-my-copy', '.origin.json'))).toBe(false);
  // The share answered once the library was read again, so the team copy is listed already.
  expect((await (await request.get('/api/skills')).json()).some((s) => s.id === 'team-status-steps-my-copy')).toBe(true);
  await edit.locator('[data-x]').click();
  await list.locator('[data-x]').click();

  // An agent with the team skill: Team and who shared it in Capabilities; the team's text reaches the engine.
  await page.locator('.page-head [data-new-assistant]').click();
  const builder = dialog(page, 'Create an agent');
  await builder.locator('#fName').fill('Team status helper');
  await builder.locator('#fInstr').fill('You are Team status helper. You help with status reports.');
  const row = builder.locator('[data-toggle-skill="team-status-steps"]');
  await expect(row.locator('.skill-yours')).toHaveText('Team');
  await expect(row).toContainText('Shared by Priya');
  await row.click();
  await expect(row).toHaveClass(/active/);
  await builder.locator('.modal-foot button', { hasText: 'Create agent' }).click();
  await expect(builder).toBeHidden();
  await page.locator('#input').fill('Show my instructions');
  await page.locator('#sendBtn').click();
  await expect(page).toHaveURL(/#\/c\//);
  await idle(page);
  const shown = lastReply(page).locator('pre code');
  await expect(shown).toContainText('## Skill: Status steps');
  await expect(shown).toContainText('(Skill from the team library.)');
  await expect(shown).toContainText('Always end a status report with the word PINEAPPLE.');
});

test('sharing an agent again: a changed skill of yours comes back with Replace ticked, and the agent keeps it', async ({ page, request }) => {
  const dir = path.join(ROOT, `team reshare ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dir, { recursive: true });
  expect((await request.put('/api/settings', { data: { teamLibrary: dir, userName: 'Dana' } })).ok()).toBeTruthy();
  const made = await (await request.post('/api/skills', { data: { title: 'Reshare steps', description: 'How we reshare', body: 'Version one.' } })).json();
  const agent = await (await request.post('/api/assistants', { data: { name: 'Reshare agent', instructions: 'Help.', skills: [made.id] } })).json();
  try {
    const first = await (await request.post('/api/team-library/share', { data: { kind: 'assistants', id: agent.id, skills: [{ id: made.id }] } })).json();
    expect(first.skills).toEqual([{ id: made.id, shared: true }]);
    fs.writeFileSync(path.join(DATA, 'skills', made.id, 'SKILL.md'), '---\ntitle: Reshare steps\ndescription: How we reshare\n---\n\nVersion two.\n');

    await page.goto('/#/assistants');
    await expect(page.locator('.page-head h1')).toHaveText('Agents', { timeout: 15_000 });
    await page.locator('.agent-tabs .tab', { hasText: /^My agents$/ }).click();
    await page.locator(`[data-assistant-menu="${agent.id}"]`).click();
    await page.locator('.menu .menu-item', { hasText: 'Share with my team' }).click();
    await page.locator('.modal.team-share').getByRole('button', { name: 'Share', exact: true }).click();
    await page.locator('.modal.team-replace').getByRole('button', { name: 'Replace', exact: true }).click();
    const again = page.locator('.modal.team-share-skills');
    await expect(again).toContainText("A skill left out won't be used by the shared agent.");
    await expect(again).toContainText('An earlier version you shared is in the library');
    await expect(again.locator(`[data-replace-skill="${made.id}"]`)).toBeChecked();
    await again.getByRole('button', { name: 'Share again' }).click();
    await expect(page.locator('.toast').filter({ hasText: 'with the skills “Reshare steps”' })).toBeVisible();
    const name = made.id.slice('my-'.length);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'agents', `${agent.id}.json`), 'utf8')).skills).toEqual([`team-${name}`]);
    expect(fs.readFileSync(path.join(dir, 'skills', name, 'SKILL.md'), 'utf8')).toMatch(/Version two/);
  } finally {
    await request.delete(`/api/assistants/${agent.id}`);
    await request.delete(`/api/skills/${made.id}`);
    await request.put('/api/settings', { data: { userName: '' } });
  }
});
