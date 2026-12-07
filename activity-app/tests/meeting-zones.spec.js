import {test, expect} from '@playwright/test';

for (const zone of ['America/Santiago', 'Europe/Madrid']) {
  test.describe(zone, () => {
    test.use({timezoneId: zone});
    test('Inicio, agenda y aviso usan el mismo instante en cada zona', async ({page}) => {
      await page.clock.setFixedTime(new Date('2026-07-11T02:15:00Z'));
      await page.addInitScript(() => {
        const meeting = {
          id: 'timezone-crossing', title: 'Conversación entre husos', date: '2026-07-10',
          startTime: '22:30', timeZone: 'America/Santiago', scheduledAt: '2026-07-11T02:30:00.000Z',
          targetDuration: 60, status: 'scheduled', blocks: [{id: 'b', title: 'Contexto', durationMinutes: 15, subpoints: []}],
        };
        window.__bardoChannelSessions = [meeting];
        localStorage.setItem('bardo-planner-session-state-v1', JSON.stringify(meeting));
      });
      await page.goto('/?theme=dark#home');
      const link = page.getByRole('link', {name: /Conversación entre husos/});
      await expect(link).toContainText('En 15 min · 22:30 Santiago');
      if (zone === 'Europe/Madrid') await expect(link).toContainText(/04:30 Madrid \(11/);
      await link.click();
      await expect(page.getByText(/22:30–23:30 Santiago/)).toBeVisible();
      const notice = page.getByText(/en 15 min · 22:30 Santiago/i);
      await expect(notice).toBeVisible();
      if (zone === 'Europe/Madrid') await expect(notice).toContainText(/04:30 Madrid \(11/);
    });
  });
}

test('una reunión anterior puede confirmar zona y elegir la segunda ocurrencia sin cambiar lo escrito', async ({page}) => {
  await page.addInitScript(() => {
    const meeting = {id: 'prior-clock', title: 'Reunión anterior', date: '2026-10-25', startTime: '02:30', targetDuration: 60, timeZone: null, scheduledAt: null, blocks: []};
    window.__bardoChannelSessions = [meeting];
    localStorage.setItem('bardo-planner-session-state-v1', JSON.stringify(meeting));
  });
  await page.goto('/?theme=dark#planner-agenda');
  await expect(page.getByText(/02:30–03:30 · zona sin confirmar/)).toBeVisible();
  await page.getByRole('button', {name: 'Editar reunión', exact: true}).click();
  await page.getByLabel('Zona de la reunión', {exact: true}).click();
  await page.getByPlaceholder('Buscar ciudad o región…').fill('Madrid');
  await page.getByRole('option', {name: /Madrid/}).click();
  const occurrence = page.getByLabel('Esta hora se repite.', {exact: false});
  await expect(occurrence).toHaveValue('2026-10-25T00:30:00.000Z');
  await occurrence.selectOption('2026-10-25T01:30:00.000Z');
  await page.getByRole('button', {name: 'Listo', exact: true}).click();
  await expect(page.getByText(/02:30–03:30 Madrid GMT\+1/)).toBeVisible();
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('bardo-planner-session-state-v1')));
  expect(persisted.scheduledAt).toBe('2026-10-25T01:30:00.000Z');
});
