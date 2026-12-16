const { test, expect } = require('@playwright/test');

// A schedule is changed in place from Tasks > Scheduled: same schedule, new timing and answers, still paused.
test('Edit changes a schedule without recreating it', async ({ page, request }) => {
  const settings = await (await request.get('/api/settings')).json();
  const recipe = await (await request.post('/api/recipes', { data: { name: 'Edit schedule check', emoji: '🗓', assistantId: 'lumen', access: 'chat', category: 'My prompts', fields: [{ key: 'topic', label: 'Topic', type: 'text' }], template: 'Write about {{topic}}' } })).json();
  const made = await request.post('/api/schedules', { data: { recipeId: recipe.id, values: { topic: 'risks' }, workspace: settings.workspace, when: { kind: 'daily', time: '09:00' }, enabled: false } });
  expect(made.ok()).toBeTruthy();
  const id = (await made.json()).id;

  await page.goto('/#/recipes');
  await page.locator('.tab', { hasText: 'Scheduled' }).click();
  const card = page.locator('.schedule-card', { hasText: 'Edit schedule check' });
  await expect(card).toContainText('Paused');
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('.modal-head h2')).toHaveText('Change the schedule');
  await expect(page.locator('#scheduleKind')).toHaveValue('daily');
  await expect(page.locator('#rf-topic')).toHaveValue('risks');
  await expect(page.locator('#scheduleEvery option')).toHaveText(['5 minutes', '10 minutes', '15 minutes', '30 minutes', '45 minutes', 'Hour', '2 hours', '4 hours', '12 hours']);

  // An invalid choice shows the server's message and saves nothing.
  await page.locator('#scheduleKind').selectOption('weekly');
  await page.locator('#scheduleDays input:checked').uncheck();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.toast').last()).toContainText(/day/i);
  await expect(page.locator('.modal-head h2')).toHaveText('Change the schedule');

  await page.locator('#scheduleDays input[value="1"]').check();
  await page.locator('#scheduleDays input[value="4"]').check();
  await page.locator('#scheduleTime').fill('14:30');
  await page.locator('#rf-topic').fill('budget');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.modal-head h2')).toHaveCount(0);
  await expect(card).toContainText('Paused');

  const saved = (await (await request.get('/api/schedules')).json()).filter((s) => s.recipeId === recipe.id);
  expect(saved).toHaveLength(1);
  expect(saved[0].id).toBe(id);
  expect(saved[0].enabled).toBe(false);
  expect(saved[0].values.topic).toBe('budget');
  expect(saved[0].when).toEqual({ kind: 'weekly', time: '14:30', days: [1, 4] });

  // Resume: the card shows the next run straight away.
  await card.getByRole('button', { name: 'Resume' }).click();
  await expect(card).toContainText('Next run:');
  await request.delete(`/api/schedules/${id}`);
});
