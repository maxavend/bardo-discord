import {test, expect} from '@playwright/test';
import worker from '../../src/worker.js';
import {channelUrl, createChannelTest, routeToWorker} from './support/channel-access.js';
import {CHANNEL, GUILD} from '../../test/helpers/sqlite-d1.js';
import {createBrowser, createWebEnv} from '../../test/helpers/web-fixtures.js';

test.use({timezoneId: 'America/Santiago'});
const button = (page, name) => page.getByRole('button', {name, exact: true});
const mobileView = page => page.getByRole('combobox', {name: 'Período del calendario'});
async function chooseView(page, name) {
  if (page.viewportSize().width >= 768) return button(page, name).click();
  const trigger = mobileView(page);
  await trigger.click();
  await page.getByRole('option', {name, exact: true}).click();
  await expect(trigger).toHaveText(name);
}

async function chooseWeekByKeyboard(page) {
  if (page.viewportSize().width >= 768) {
    await button(page, 'Mes').press('ArrowRight');
    await expect(button(page, 'Semana')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Semana')).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  const trigger = mobileView(page);
  await trigger.press('Enter');
  await expect(page.getByRole('option', {name: 'Semana'})).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveText('Semana');
  await expect(trigger).toBeFocused();
}
async function calendar(page, url = '/') {
  await page.goto(url + '#planner');
  await button(page, 'Calendario').click();
  await expect(page.locator('.mc-date[aria-pressed=true]')).toBeVisible();
}

async function schedule(page) {
  await button(page, 'Programar reunión').click();
  const form = page.getByRole('dialog', {name: 'Programar reunión'});
  await form.getByLabel('Título').fill('Revisión de calendario');
  await form.getByLabel('Hora de inicio').fill('11:30');
  await form.getByLabel('Duración en minutos').fill('45');
  await button(form, 'Programar').click();
  await expect(form).toBeHidden();
  await expect(page.locator('.mc-row').first()).toContainText('11:30–12:15');
}

test('el calendario conserva los controles, la selección móvil y el ajuste de altura', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await calendar(page);
  const heading = page.locator('.mc-toolbar h2');
  if (page.viewportSize().width < 768) {
    await expect(heading.locator('.mc-compact-title')).toBeVisible();
    await expect(heading.locator('.mc-compact-title')).toHaveText(/^[A-Z][a-z]{2}\. \d{4}$/);
  } else if (page.viewportSize().width >= 1024) {
    await expect(heading.locator('.mc-full-title')).toBeVisible();
  }
  const frame = page.locator('.mc-panel .t-resize');
  await expect(frame).toHaveCSS('transition-property', 'height');
  const next = button(page, 'Período siguiente');
  const today = page.locator('.mc-date[aria-current=date]');
  if (page.viewportSize().width < 640) {
    const create = button(page, 'Nueva reunión');
    const [btn, icon] = await Promise.all([create.boundingBox(), create.locator('svg').boundingBox()]);
    expect(Math.abs(icon.x + icon.width / 2 - btn.x - btn.width / 2)).toBeLessThan(1);
    await expect(today.locator('span')).toHaveCSS('border-radius', '50%');
    const selectedColor = await today.locator('span').evaluate(el => getComputedStyle(el).backgroundColor);
    await expect(page.locator('.mc-month')).toHaveCSS('border-width', '0px');
    const period = page.getByRole('group', {name: 'Cambiar período'});
    const [prevBox, titleBox, nextBox] = await Promise.all([
      button(period, 'Período anterior').boundingBox(),
      period.getByRole('heading').boundingBox(),
      next.boundingBox(),
    ]);
    expect(prevBox.x + prevBox.width).toBeLessThanOrEqual(titleBox.x);
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(nextBox.x);
    await expect(page.locator('.mc-agenda-heading')).toContainText('Hoy');
    const other = page.locator('.mc-cell[data-other=false] .mc-date:not([aria-current])').first();
    await other.click();
    await expect(other).toHaveAttribute('aria-pressed', 'true');
    await expect(today).toHaveAttribute('aria-pressed', 'false');
    await expect(today.locator('span')).not.toHaveCSS('box-shadow', 'none');
    await expect(other.locator('span')).toHaveCSS('background-color', selectedColor);
    await expect(other.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  const left = (await next.boundingBox()).x;
  await next.click();
  await expect(next).toBeFocused();
  expect((await next.boundingBox()).x).toBeCloseTo(left, 0);
  await next.press('Enter');
  await expect(frame).toHaveCSS('transition-duration', '0s');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await button(page, 'Hoy').click();
  await expect(frame).toHaveCSS('transition-duration', '0s');
  await expect.poll(() => frame.evaluate(el => Math.abs(el.clientHeight - el.firstElementChild.offsetHeight))).toBeLessThanOrEqual(1);
});

test('programar, ver semana y día, cambiar hora y volver desde la lista', async ({page}, info) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await calendar(page);
  await schedule(page);
  if (page.viewportSize().width < 768) {
    await expect(page.locator('.mc-date[aria-pressed=true] i b')).toBeVisible();
    await expect(page.locator('.mc-count')).toHaveText('1 reunión');
    await expect(page.locator('.mc-row-detail')).toBeVisible();
  }
  await page.screenshot({path: info.outputPath('month.png')});
  await chooseView(page, 'Semana');
  await expect(page.locator('.mc-lane')).toHaveCount(7);
  await chooseView(page, 'Día');
  await expect(page.locator('.mc-lane')).toHaveCount(1);
  await page.screenshot({path: info.outputPath('day.png')});
  await page.locator('.mc-timed').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Hora de inicio').fill('12:00');
  await button(form, 'Guardar cambios').click();
  await expect(page.locator('.mc-timed')).toContainText('12:00–12:45');
  await button(page, 'Lista').click();
  await expect(page.locator('.meeting-row')).toContainText('Revisión de calendario');
  await page.reload();
  await button(page, 'Calendario').click();
  await expect(page.locator('.mc-row')).toContainText('12:00–12:45');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

test('en móvil el mes sigue visible mientras llegan las reuniones del nuevo período', async ({page}) => {
  test.skip(page.viewportSize().width >= 768, 'Solo en la vista móvil.');
  const {env} = createWebEnv();
  const session = createBrowser(worker, env);
  await session.login();
  await routeToWorker(page, session);
  await calendar(page, channelUrl);
  await expect(button(page, 'Programar reunión')).toBeVisible();
  const month = page.locator('.mc-month');
  const initial = await month.elementHandle();
  const held = Promise.withResolvers();
  await page.route(url => url.pathname === '/api/planner/sessions' && url.searchParams.has('from'), async route => {
    await held.promise;
    await route.fallback();
  }, {times: 1});
  try {
    await button(page, 'Período siguiente').click();
    await expect(page.locator('.mc-panel [role=status]')).toHaveText('Cargando reuniones…');
    await expect(month).toBeVisible();
    await expect(page.locator('.mc-panel [data-slot=skeleton], .mc-suggestions')).toHaveCount(0);
    await expect(page.locator('.mc-date[aria-pressed=true]')).not.toHaveAccessibleName(/0 reuniones/);
  } finally {
    held.resolve();
  }
  await expect(button(page, 'Programar reunión')).toBeVisible();
  expect(await initial.evaluate(node => node === document.querySelector('.mc-month'))).toBe(true);
});

test('el calendario guarda en D1, avisa de cruces y respeta la versión de la reunión', async ({page}) => {
  const {db, env} = createWebEnv();
  const browser = createBrowser(worker, env);
  await browser.login();
  await routeToWorker(page, browser);
  await calendar(page, `/?guild=${GUILD}&channel=${CHANNEL}`);
  await schedule(page);
  await button(page, 'Programar reunión').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Hora de inicio').fill('12:00');
  await expect(form.getByText(/Coincide con/)).toBeVisible();
  await button(form, 'Cancelar').click();
  await page.locator('.mc-row').click();
  await form.getByLabel('Hora de inicio').fill('15:30');
  await button(form, 'Guardar cambios').click();
  await expect(page.locator('.mc-row')).toContainText('15:30–16:15');
  await page.locator('.mc-row').click();
  db.run("UPDATE planner_sessions SET updated_at = ?, title = 'Versión nueva'", new Date(Date.now() + 10000).toISOString());
  await button(form, 'Guardar cambios').click();
  await expect(form.getByRole('alert')).toContainText('La reunión cambió');
  await button(form, 'Cancelar').click();
  await expect(page.locator('.mc-row')).toContainText('Versión nueva');
  await page.locator('.mc-row').click();
  await button(form, 'Abrir agenda').click();
  await expect(page.getByRole('heading', {name: 'Versión nueva', exact: true})).toBeVisible();
});

test('mover y alargar en escritorio requiere confirmar y permite cancelar', async ({page, isMobile}) => {
  test.skip(isMobile, 'En móvil se usa el formulario.');
  await calendar(page);
  await schedule(page);
  await button(page, 'Día').click();
  const form = page.getByRole('dialog');
  const event = page.locator('.mc-timed');
  await event.dragTo(page.locator('.mc-slot').nth(26));
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('13:00');
  await button(form, 'Cancelar').click();
  await expect(event).toContainText('11:30–12:15');
  await page.locator('.mc-resize').dragTo(page.locator('.mc-slot').nth(25), {targetPosition: {x: 20, y: 2}});
  await expect(form.getByLabel('Duración en minutos')).toHaveValue('60');
  await button(form, 'Guardar cambios').click();
  await expect(event).toContainText('11:30–12:30');
});

test('el teclado navega entre fechas, valida el cambio de hora y descarga iCalendar', async ({page}) => {
  await calendar(page);
  const selected = page.locator('.mc-date[aria-pressed=true]');
  const initial = await selected.getAttribute('aria-label');
  await button(page, 'Período siguiente').click();
  await expect(selected).not.toHaveAttribute('aria-label', initial);
  await button(page, 'Hoy').click();
  await expect(selected).toHaveAttribute('aria-label', initial);
  const direction = await selected.evaluate(el => el === [...document.querySelectorAll('.mc-date')].at(-1) ? 'ArrowLeft' : 'ArrowRight');
  await selected.press(direction);
  await page.keyboard.press('Enter');
  await expect(selected).not.toHaveAttribute('aria-label', initial);
  await button(page, 'Hoy').click();
  await schedule(page);
  await page.locator('.mc-row').click();
  const form = page.getByRole('dialog');
  const file = page.waitForEvent('download');
  await button(form, 'Descargar .ics').click();
  expect((await file).suggestedFilename()).toMatch(/\.ics$/);
  await form.getByLabel('Fecha').fill('2027-01-01');
  await form.getByLabel('Hora de inicio').fill('00:30');
  await form.getByLabel('Fecha').fill('2026-09-06');
  await expect(form.getByRole('alert')).toContainText('no existen');
  await expect(button(form, 'Guardar cambios')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(page.locator('.mc-row')).toBeFocused();
});

test('al revocar el canal se oculta el calendario al consultar otro período', async ({browser}) => {
  const {member, setMemberRevoked, close} = await createChannelTest(browser);
  try {
    await calendar(member, channelUrl);
    await schedule(member);
    setMemberRevoked(true);
    await button(member, 'Período siguiente').click();
    await expect(member.locator('.mc-panel')).toHaveCount(0);
    await expect(member.getByText('Revisión de calendario')).toHaveCount(0);
    await expect(member.getByText(/Ya no tienes acceso|perdiste el acceso|No tienes permiso/i).first()).toBeVisible();
  } finally {
    await close();
  }
});

test('elegir una hora libre, cambiar duración y consultar la semana sin desbordar', async ({page, isMobile}, info) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await calendar(page, isMobile ? '/?theme=light' : '/?theme=dark');
  await button(page, 'Período siguiente').click();
  const start = page.getByRole('button', {name: 'Programar a las 09:00 por una hora'});
  await expect(start).toBeVisible();
  const selectedCell = page.locator('.mc-cell[data-selected=true]');
  expect(await selectedCell.evaluate(cell => getComputedStyle(cell, '::after').borderTopLeftRadius)).toBe('0px');
  await expect(selectedCell.locator('.mc-date')).toHaveCSS('border-top-left-radius', '0px');
  await page.screenshot({path: info.outputPath('empty.png')});
  await start.click();
  const form = page.getByRole('dialog');
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('09:00');
  await button(form, '30 minutos').click();
  await expect(form.getByLabel('Duración en minutos')).toHaveValue('30');
  await expect(form.getByText(/Termina a las/)).toContainText('09:30');
  await form.getByLabel('Título').fill('Coordinación diseño y desarrollo');
  await expect(form).toHaveCSS('opacity', '1');
  await page.screenshot({path: info.outputPath('create.png')});
  await button(form, 'Programar').click();
  await expect(page.locator('.mc-row')).toContainText('09:00–09:30');
  await chooseView(page, 'Semana');
  const scroll = page.getByRole('region', {name: 'Horario de reuniones'});
  await expect(scroll).toBeVisible();
  expect(await scroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator('.mc-timed')).toBeVisible();
  await page.screenshot({path: info.outputPath('week.png')});
  const strip = page.getByRole('group', {name: 'Día de la semana'});
  if (await strip.isVisible()) {
    await strip.locator('button[aria-pressed=false]').first().click();
    await expect(page.locator('.mc-timed')).toBeHidden();
    await expect(page.locator('.mc-lane:visible')).toHaveCount(1);
  } else {
    await expect(page.locator('.mc-lane:visible')).toHaveCount(7);
  }
  const slot = page.locator('.mc-lane:visible').first().locator('.mc-slot').nth(22);
  await slot.focus();
  await slot.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('11:30');
  await button(form, 'Cancelar').click();
  await expect(form).toBeHidden();
});

test('las opciones conservan la selección y el horario libre se puede elegir con teclado', async ({page}, info) => {
  await calendar(page);
  await chooseWeekByKeyboard(page);
  await chooseView(page, 'Semana');
  await expect(page.locator('.mc-panel')).toHaveAttribute('data-view', 'week');
  await chooseView(page, 'Mes');
  await button(page, 'Período siguiente').click();
  await button(page, 'Programar a las 09:00 por una hora').click();
  const form = page.getByRole('dialog');
  const duration = form.getByLabel('Duración en minutos');
  await duration.fill('0');
  await expect(duration).toHaveAccessibleDescription(/1 a 1440/);
  await expect(duration).toHaveAttribute('aria-invalid', 'true');
  await duration.fill('37');
  const presets = form.getByRole('group', {name: 'Duraciones frecuentes'});
  await expect(presets.locator('[aria-pressed=true]')).toHaveCount(0);
  await button(form, '30 minutos').click();
  await button(form, '30 minutos').click();
  await expect(duration).toHaveValue('30');
  const trigger = button(form, 'Buscar horario libre en el canal');
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await button(form, '09:00').press('ArrowRight');
  await expect(button(form, '09:30')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('09:30');
  await expect(form.getByText(/Termina a las/)).toContainText('10:00');
  await expect(form.getByRole('group', {name: 'Horarios libres'})).toBeVisible();
  expect(await form.locator('form').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path: info.outputPath('slots.png')});
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
});

test('el selector de la hora repetida distingue las dos ocurrencias dentro del diálogo', async ({page}) => {
  await calendar(page);
  await button(page, 'Programar reunión').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Fecha').fill('2026-04-04');
  await form.getByLabel('Hora de inicio').fill('23:30');
  const occurrence = form.getByRole('combobox', {name: /Esta hora se repite/});
  await expect(occurrence).toContainText(/Primera.*GMT-3/);
  await occurrence.click();
  await page.getByRole('option', {name: /Segunda.*GMT-4/}).click();
  await expect(occurrence).toContainText(/Segunda.*GMT-4/);
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('23:30');
  await expect(form.getByText(/Termina a las/)).toContainText('00:30');
  await button(form, 'Cancelar').click();
});

test('resolver un cruce con el teclado mantiene el foco en el horario elegido', async ({page}) => {
  await calendar(page);
  await button(page, 'Período siguiente').click();
  await schedule(page);
  await button(page, 'Programar reunión').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Título').fill('   ');
  await expect(form.getByLabel('Título')).toHaveAccessibleDescription(/espacios/);
  await form.getByLabel('Título').fill('Segunda reunión');
  await form.getByLabel('Hora de inicio').fill('11:30');
  await expect(form.getByText(/Coincide con/)).toBeVisible();
  const slot = button(form, '09:00');
  await slot.press('Enter');
  await expect(form.getByText(/Coincide con/)).toBeHidden();
  await expect(button(form, 'Buscar horario libre en el canal')).toHaveAttribute('aria-expanded', 'true');
  await expect(slot).toBeFocused();
  await expect(slot).toHaveAttribute('aria-pressed', 'true');
  await expect(form.getByLabel('Hora de inicio')).toHaveValue('09:00');
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
});

test('las transiciones siguen el sentido de navegación sin mover el encabezado', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.goto('/#planner');
  const header = page.locator('.meetings-page-header');
  await expect(button(page, 'Calendario')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(header).toBeVisible();
  await expect(header.locator('..')).toHaveCSS('transform', 'none');
  const before = await header.boundingBox();
  await page.evaluate(() => {
    window.shifts = [];
    document.addEventListener('transitionrun', event => {
      const node = event.target;
      if (event.propertyName === 'opacity' && node.matches('.mc-content, .mc-month')) window.shifts.push([node.className, 'opacity']);
      if (event.propertyName !== 'transform' || !node.matches('.segment-indicator, .t-page, .mc-content, .mc-month')) return;
      const animation = node.getAnimations().find(item => item.transitionProperty === 'transform');
      if (!animation) return;
      const from = new DOMMatrixReadOnly(animation.effect.getKeyframes()[0].transform);
      window.shifts.push([node.className, Math.round(from.e)]);
    });
  });
  const shifts = () => page.evaluate(() => window.shifts);
  const content = page.locator('.mc-content');
  await button(page, 'Calendario').click();
  await expect(content).toBeVisible();
  await expect.poll(shifts).toContainEqual(['t-page', 8]);
  await expect.poll(shifts).toContainEqual(['segment-indicator', expect.any(Number)]);
  await expect(page.locator('.t-page')).toHaveCSS('transform', 'none');
  expect(await header.boundingBox()).toEqual(before);
  const mobile = page.viewportSize().width < 768;
  await button(page, 'Período siguiente').click();
  if (!mobile) await expect.poll(shifts).toContainEqual(['mc-content', 4]);
  await expect(content).toHaveCSS('transform', 'none');
  await button(page, 'Hoy').click();
  if (!mobile) await expect.poll(shifts).toContainEqual(['mc-content', -4]);
  await expect(content).toHaveCSS('transform', 'none');
  if (mobile) {
    await expect(content).toHaveCSS('opacity', '1');
    expect((await shifts()).filter(([name]) => name === 'mc-content' || name === 'mc-month')).toEqual([]);
  }
  await page.evaluate(() => { window.shifts = []; });
  await chooseView(page, 'Semana');
  await expect.poll(shifts).toContainEqual(['mc-content', 4]);
  await chooseView(page, 'Día');
  await chooseView(page, 'Mes');
  await expect(page.locator('.mc-month')).toBeVisible();
  if (page.viewportSize().width >= 768) {
    const indicator = page.getByRole('group', {name: 'Período del calendario'}).locator('.segment-indicator');
    await expect.poll(async () => {
      const [pill, active] = await Promise.all([indicator.boundingBox(), button(page, 'Mes').boundingBox()]);
      return Math.max(Math.abs(pill.x - active.x), Math.abs(pill.width - active.width));
    }).toBeLessThan(1);
  } else {
    await expect(mobileView(page)).toHaveAttribute('aria-expanded', 'false');
  }
  await button(page, 'Lista').click();
  await expect.poll(shifts).toContainEqual(['t-page', -8]);
  await expect(content).toHaveCount(0);
});

test('el teclado y la preferencia de movimiento reducido dejan el calendario estable', async ({page}) => {
  await page.goto('/#planner');
  await button(page, 'Calendario').press('Enter');
  const content = page.locator('.mc-content');
  await expect(content).toBeVisible();
  await expect(page.locator('.meeting-pages > .t-page')).toHaveCSS('transition-duration', '0s');
  await chooseWeekByKeyboard(page);
  await expect(page.locator('.mc-lane')).toHaveCount(7);
  await expect(content).toHaveCSS('transition-duration', '0s');
  await expect(page.viewportSize().width < 768 ? mobileView(page) : button(page, 'Semana')).toBeFocused();
  await page.emulateMedia({reducedMotion: 'reduce'});
  await chooseView(page, 'Mes');
  await expect(content).toHaveCSS('transition-duration', '0s');
  await button(page, 'Lista').click();
  await expect(page.locator('.meeting-pages > .t-page')).toHaveCSS('transition-duration', '0s');
  await expect(page.locator('.meetings-page-header .segment-indicator')).toHaveCSS('transition-duration', '0s');
});
