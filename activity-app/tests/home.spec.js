import {test, expect} from '@playwright/test';
import {collectRuntimeErrors, makeDoc, seedDocs, horizontalOverflow, contrastAgainstBackground} from './docs-helpers.js';

test('Inicio conecta módulos, documentos recientes y borrador sin perder el historial', async ({page}) => {
  const errors = collectRuntimeErrors(page);
  const doc = makeDoc({title: 'Decisiones del equipo', body: '<p>Acuerdo conservado</p>'});
  await seedDocs(page, [doc], {
    hash: '#home',
    draft: {title: 'Pendiente de publicar', body: '<p>Borrador conservado</p>'},
  });
  await expect(page.getByRole('link', {name: /Pendiente de publicar/})).toBeVisible();
  await page.reload();
  await expect(page.locator('#home-title')).toBeVisible();
  await page.getByRole('link', {name: /Decisiones del equipo/}).click();
  await expect(page.locator('h1.doc-title')).toHaveText(doc.title);
  await page.goBack();
  await expect(page.locator('#home-title')).toBeVisible();
  await page.getByRole('link', {name: /Pendiente de publicar/}).click();
  await expect(page.getByLabel('Título', {exact: true})).toHaveValue('Pendiente de publicar');
  await expect(page.locator('.editable-body')).toContainText('Borrador conservado');
  await page.getByRole('button', {name: 'Volver a Documentos'}).click();
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Inicio'}).click();
  await page.getByRole('link', {name: 'Ver reuniones', exact: true}).click();
  await expect(page.getByText('Todavía no hay reuniones')).toBeVisible();
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Inicio'}).click();
  await expect(page.locator('#home-title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('los estados vacíos de Inicio llevan a la creación y mantienen la voz compacta', async ({page}) => {
  await seedDocs(page, [], {hash: '#home'});
  const tasks = page.locator('[aria-labelledby="home-tasks"]');
  await expect(tasks.getByText('Todavía no hay tareas')).toBeVisible();
  await expect(page.locator('.home-voice [data-slot=empty]')).toHaveCount(0);
  await tasks.getByRole('button', {name: 'Crear tarea'}).press('Enter');
  await expect(page.getByPlaceholder('¿Qué hay que hacer?')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Inicio'}).click();
  await page.getByRole('link', {name: 'Nueva reunión'}).click();
  await expect(page.getByPlaceholder('Nombre de la reunión')).toBeVisible();
});

test('Inicio muestra la reunión creada y abre su agenda correcta', async ({page}) => {
  await seedDocs(page, [], {hash: '#home'});
  await page.getByRole('button', {name: 'Crear', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Reunión', exact: true}).click();
  await page.getByPlaceholder('Nombre de la reunión').fill('Revisión desde Inicio');
  await page.getByRole('button', {name: 'Listo', exact: true}).click();
  await page.getByRole('button', {name: 'Volver a Reuniones'}).click();
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Inicio'}).click();
  await page.getByRole('link', {name: /Revisión desde Inicio/}).click();
  await expect(page.locator('.planner-module-root')).toContainText('Revisión desde Inicio');
  await expect(page).toHaveURL(/#planner-agenda$/);
  await page.goBack();
  await expect(page.locator('#home-title')).toBeVisible();
  await page.getByRole('link', {name: /Revisión desde Inicio/}).click();
  await page.reload();
  await expect(page.locator('.planner-module-root')).toContainText('Revisión desde Inicio');
});

test('Inicio vacío, errores parciales y títulos largos mantienen navegación, contraste y ancho', async ({page}) => {
  await seedDocs(page, [], {hash: '#home'});
  await expect(page.getByText(/Todavía no hay documentos/)).toBeVisible();
  await expect(page.getByText(/Todavía no hay reuniones/)).toBeVisible();
  const title = 'Documento largo '.repeat(25);
  await seedDocs(page, [makeDoc({title})], {hash: '#home'});
  await page.evaluate(() => {
    window.__bardoHomeStatus = {planner: 'error', docs: 'ready'};
    window.dispatchEvent(new Event('bardo-home-status'));
  });
  await expect(page.getByRole('status').filter({hasText: 'No pudimos cargar Reuniones'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Volver a cargar'})).toBeVisible();
  await expect(page.getByRole('link', {name: /Documento largo/})).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expect(await contrastAgainstBackground(page.locator('.home-date'))).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({path: `/tmp/bardo-home-${test.info().project.name}.png`, fullPage: true, animations: 'disabled'});
  await page.getByRole('link', {name: 'Documentos del canal', exact: true}).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('searchbox', {name: 'Buscar documentos'})).toBeVisible();
});

test('Inicio respeta reduced motion y el zoom por aumento de texto', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await seedDocs(page, [makeDoc({title: 'Documento accesible'})], {hash: '#home'});
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('link', {name: 'Ver reuniones', exact: true}).focus();
  await expect(page.getByRole('link', {name: 'Ver reuniones', exact: true})).toBeFocused();
  const hasMotion = await page.evaluate(() => document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().duration > 1));
  expect(hasMotion).toBe(false);
});

test('Inicio agrupa tareas y referencias según el ancho y admite gestos de zoom', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await seedDocs(page, [makeDoc({title: 'Acta del canal'})], {
    hash: '#home',
    draft: {title: 'Notas de la próxima reunión', body: '<p>Revisar acuerdos</p>'},
  });
  const tiles = page.locator('.home-overview .home-tile');
  await expect(tiles).toHaveCount(5);
  await expect(tiles.first()).toHaveAccessibleName('Reuniones');
  await expect(tiles.last().getByText('Todavía no hay notas de voz.')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const [meetings, resume, tasks, docs, voice] = await Promise.all((await tiles.all()).map(tile => tile.boundingBox()));
  if (page.viewportSize().width >= 1024) {
    expect(meetings.x).toBe(tasks.x);
    expect(resume.x).toBe(docs.x);
    expect(meetings.width).toBeCloseTo(resume.width);
    expect(meetings.y).toBe(resume.y);
    expect(voice.x).toBe(resume.x);
    expect(voice.width).toBeCloseTo(resume.width);
    expect(voice.y).toBeGreaterThanOrEqual(docs.y + docs.height);
    expect(tasks.y).toBe(docs.y);
    expect(tasks.y + tasks.height).toBeCloseTo(voice.y + voice.height);
  } else {
    expect(resume.y).toBeGreaterThanOrEqual(meetings.y + meetings.height);
    expect(tasks.y).toBeGreaterThanOrEqual(resume.y + resume.height);
    expect(docs.y).toBeGreaterThanOrEqual(tasks.y + tasks.height);
    expect(voice.y).toBeGreaterThanOrEqual(docs.y + docs.height);
  }
  await expect(tiles.last().getByRole('link', {name: 'Abrir notas de voz'})).toHaveAttribute('href', '#voice');
  await expect(page.locator('body')).toHaveCSS('touch-action', /auto|pinch-zoom/);
  await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /user-scalable=no|maximum-scale=1/);
});

test('al tabular por Inicio la barra móvil deja visible el enlace enfocado', async ({page, isMobile}) => {
  test.skip(!isMobile, 'La barra inferior pertenece a la navegación móvil.');
  const docs = Array.from({length: 5}, (_, index) => makeDoc({title: `Documento de la reunión del equipo ${index + 1}`}));
  await seedDocs(page, docs, {hash: '#home'});
  const first = page.getByRole('button', {name: 'Crear', exact: true});
  await first.focus();
  const links = await page.locator('.home-overview a').count();
  for (let step = 0; step < links + 3; step += 1) {
    await page.keyboard.press('Tab');
    const obscured = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const link = document.activeElement;
      if (!link?.closest('.home-overview')) return false;
      const box = link.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return Boolean(hit?.closest('.module-hub-bar'));
    });
    expect(obscured).toBe(false);
  }
});

test('una URL dañada recupera Inicio sin bloquear la aplicación', async ({page}) => {
  const errors = collectRuntimeErrors(page);
  await page.goto('/?theme=dark#%E0%A4%A');
  await expect(page.locator('#home-title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Inicio usa títulos naturales sin avisos de copias antiguas', async ({page}) => {
  await page.addInitScript(() => {window.__BARDO_UNOWNED_LOCAL_DATA__ = true;});
  await seedDocs(page, [makeDoc({title: 'Documento del canal'})], {hash: '#home'});
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.documentElement.style.scrollbarGutter = 'stable';
  });
  await expect(page.getByText('Escribe, importa y comparte el trabajo de tu canal.')).toHaveCount(0);
  await expect(page.getByText('Prepara la agenda, reúne al equipo y conserva los acuerdos.')).toHaveCount(0);
  const headings = page.locator('.home-section-heading');
  await expect(headings).toHaveCount(5);
  for (const heading of await headings.all()) {
    await expect(heading.locator('h2')).toHaveCSS('text-transform', 'none');
  }
  await expect(page.getByText('Hay copias antiguas guardadas en este dispositivo')).toHaveCount(0);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
});

test('Inicio abre los documentos personales y del canal en su espacio', async ({page}) => {
  const channel = makeDoc({title: 'Plan del canal'});
  const personal = makeDoc({title: 'Mis notas privadas', space: 'personal', role: 'owner'});
  await seedDocs(page, [channel, personal], {hash: '#home'});
  const recent = page.getByRole('region', {name: 'Documentos recientes'});
  await expect(recent.getByRole('link', {name: /Plan del canal/})).toBeVisible();
  await expect(recent.getByRole('link', {name: /Mis notas privadas/})).toContainText('Solo tú');
  await recent.getByRole('link', {name: /^Personal/}).click();
  await expect(page).toHaveURL(/#docs-personal$/);
  await expect(page.locator('.doc-row').filter({hasText: personal.title})).toBeVisible();
  await expect(page.locator('.doc-row').filter({hasText: channel.title})).toHaveCount(0);
  await page.getByRole('navigation', {name: 'Espacio de documentos'}).getByRole('link', {name: /Este canal/}).click();
  await expect(page.locator('.doc-row').filter({hasText: channel.title})).toBeVisible();
  await expect(page.locator('.doc-row').filter({hasText: personal.title})).toHaveCount(0);
});

test('el alta rápida de Inicio se consume una vez y se puede pedir de nuevo', async ({page}) => {
  await seedDocs(page, [], {hash: '#home'});
  const navigation = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  const create = page.getByRole('button', {name: 'Crear', exact: true});
  await create.click();
  await page.getByRole('menuitem', {name: 'Tarea', exact: true}).click();
  const input = page.getByPlaceholder('¿Qué hay que hacer?');
  await expect(input).toBeFocused();
  await input.fill('Tarea creada desde Inicio');
  await input.press('Enter');
  await input.press('Escape');
  await navigation.getByRole('link', {name: 'Inicio', exact: true}).click();
  await navigation.getByRole('link', {name: 'Tareas', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Tareas', level: 1})).toBeVisible();
  await expect(input).toHaveCount(0);
  await navigation.getByRole('link', {name: 'Inicio', exact: true}).click();
  await create.click();
  await page.getByRole('menuitem', {name: 'Tarea', exact: true}).click();
  await expect(input).toBeFocused();
});
