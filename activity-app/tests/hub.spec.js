import {test, expect} from '@playwright/test';

// Hub de módulos: pestañas en el header (≥ 768 px) y barra inferior (móvil).
const MODULES = [
  ['Inicio', /#home$/],
  ['Documentos', /#docs$/],
  ['Reuniones', /#planner$/],
  ['Tareas', /#kanban$/],
  ['Notas de voz', /#voice$/],
];

const isNarrow = page => (page.viewportSize()?.width ?? 1280) < 768;

test.beforeEach(async ({page}) => {
  await page.goto('/?theme=dark#home');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('el Hub lleva a cada módulo, marca el actual y ni la marca ni las pestañas se mueven', async ({page}) => {
  const hub = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  await expect(hub).toHaveCount(1);
  const brand = page.locator('.workspace-mark:visible').first();
  const positions = new Set();
  const hubPositions = new Set();
  for (const [label, url] of MODULES) {
    await hub.getByRole('link', {name: label}).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByText('Este documento ya no existe o no está compartido en este canal.')).toHaveCount(0);
    await expect(hub.getByRole('link', {name: label})).toHaveAttribute('aria-current', 'page');
    await expect(hub.locator('[aria-current="page"]')).toHaveCount(1);
    const box = await brand.boundingBox();
    positions.add(`${Math.round(box.x)}:${Math.round(box.y)}`);
    const hubBox = await hub.boundingBox();
    hubPositions.add(`${Math.round(hubBox.x)}:${Math.round(hubBox.width)}`);
  }
  expect([...positions]).toHaveLength(1);
  // Escritorio: las pestañas, centradas, quedan en el mismo lugar en todas las vistas.
  if (!isNarrow(page)) expect([...hubPositions]).toHaveLength(1);
});

test('los cinco módulos comparten la entrada de Hoy y respetan movimiento reducido', async ({page}) => {
  await page.addInitScript(() => { window.__BARDO_USER__ = {id: 'motion-test', username: 'pruebas'}; });
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.reload();
  const hub = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  const contentSelectors = [
    '.home.route-active > .library-inner', '.docs-library.route-active > .library-inner', '.view-enter .meetings-library > .library-inner',
    '.kanban-page.route-active > .kanban-board-region', '.library.route-active > .voice-workspace',
  ];
  const entrance = element => {
    const {animationName, animationDuration, animationTimingFunction} = getComputedStyle(element);
    return {animationName, animationDuration, animationTimingFunction};
  };
  const home = page.locator(contentSelectors[0]);
  await expect(home).toHaveCSS('animation-name', 'module-content-enter');
  const expected = await home.evaluate(entrance);

  for (const [index, [label]] of MODULES.entries()) {
    await hub.getByRole('link', {name: label}).click();
    const content = page.locator(contentSelectors[index]);
    await expect(content).toBeVisible();
    await expect.poll(() => content.evaluate(entrance)).toEqual(expected);
    await page.emulateMedia({reducedMotion: 'reduce'});
    await expect(content).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({reducedMotion: 'no-preference'});
  }
});

test('el teclado cambia de módulo al instante y un clic recupera la transición', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  const hub = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  await hub.getByRole('link', {name: 'Reuniones'}).press('Enter');
  await expect(page.getByRole('button', {name: 'Calendario', exact: true})).toBeVisible();
  const meetings = page.locator('.view-enter .meetings-library > .library-inner');
  await expect(meetings).toHaveCSS('animation-duration', '0s');
  await expect(meetings).toHaveCSS('transform', 'none');
  await hub.getByRole('link', {name: 'Inicio'}).click();
  await expect(page.locator('.home.route-active > .library-inner')).toHaveCSS('animation-duration', '0.25s');
});

for (const preference of ['reduce', 'no-preference']) {
  test(`las descargas de módulos conservan estructura y entrada · ${preference}`, async ({page}) => {
    await page.addInitScript(() => { window.__BARDO_USER__ = {id: 'loading-test', username: 'pruebas'}; });
    await page.emulateMedia({reducedMotion: preference});
    await page.reload();
    const hub = page.getByRole('navigation', {name: 'Módulos de Bardo'});
    const cases = [
      ['Reuniones', /\/assets\/PlannerModule[.-].*\.js$/, 'meetings', '.meetings-page-header'],
      ['Tareas', /\/assets\/KanbanModule[.-].*\.js$/, 'board', '.kanban-page-header'],
      ['Notas de voz', /\/assets\/VoiceLibrary[.-].*\.js$/, 'voice', '.voice-header'],
    ];
    for (const [label, asset, variant, header] of cases) {
      const download = Promise.withResolvers();
      await page.route(asset, async route => {
        await download.promise;
        await route.continue();
      });
      try {
        await hub.getByRole('link', {name: label}).click();
        const skeleton = page.locator(`.sk-module[data-variant="${variant}"]`);
        const pendingHeader = skeleton.locator(header);
        await expect(pendingHeader).toBeVisible();
        await expect(skeleton.getByRole('status')).toHaveClass('sr-only');
        const expected = preference === 'reduce' ? 'none' : 'module-content-enter';
        await expect(pendingHeader.locator('..')).toHaveCSS('animation-name', expected);
        await expect(pendingHeader.locator('..')).toHaveCSS('transform', 'none');
        const geometry = el => [getComputedStyle(el).borderRadius, el.offsetHeight];
        const pendingViews = variant === 'meetings' && await skeleton.locator('.sk-meeting-views').evaluate(geometry);
        if (pendingViews) await expect(pendingHeader).toHaveCSS('animation-name', preference === 'reduce' ? 'none' : 'pulse');
        const before = await visibleHeaderRect(pendingHeader);
        download.resolve();
        const loadedHeader = page.locator(header).filter({has: page.getByRole('heading', {name: label, level: 1})});
        await expect(loadedHeader).toBeVisible();
        if (pendingViews) expect(await loadedHeader.locator('.docs-filter').evaluate(geometry)).toEqual(pendingViews);
        const revealed = page.locator('[data-module-reveal]').filter({has: loadedHeader});
        await expect(revealed).toHaveCSS('animation-name', 'none');
        await expect(revealed).toHaveCSS('opacity', '1');
        await expect(loadedHeader.locator('..')).toHaveCSS('transform', 'none');
        const after = await visibleHeaderRect(loadedHeader);
        for (const dimension of ['x', 'y', 'width', 'height']) {
          expect(Math.abs(before[dimension] - after[dimension]), `${label} · ${dimension}`).toBeLessThanOrEqual(2);
        }
        await expect(skeleton).toHaveCount(0);
      } finally {
        download.resolve();
        await page.unroute(asset);
      }
    }
  });
}

test('la biblioteca separa navegación y acciones al estrechar la ventana', async ({page}) => {
  test.skip(page.viewportSize()?.width !== 1280, 'La prueba recorre los anchos en una sola ventana.');
  await page.goto('/#docs');
  const header = page.locator('.doc-topbar');
  const actions = header.locator('.topbar-right');
  const profile = header.getByRole('button', {name: /Tu perfil y ajustes|Ajustes/}).last();
  const pageHeader = page.locator('.docs-page-header');
  const upload = pageHeader.getByRole('button', {name: 'Subir archivo'});
  const create = pageHeader.getByRole('button', {name: 'Nuevo documento'});
  await expect(upload).toBeVisible();
  await expect(create).toBeVisible();
  await expect(profile).toBeVisible();

  for (const [width, platform] of [
    [1280, null], [1094, null], [1024, null], [900, null], [768, null],
    [1024, 'win32'], [768, 'win32'], [768, 'darwin'], [390, null], [320, null],
  ]) {
    await page.setViewportSize({width, height: 905});
    await page.evaluate(platform => {
      if (platform) document.documentElement.dataset.bardoTitlebar = platform;
      else delete document.documentElement.dataset.bardoTitlebar;
    }, platform);
    const nav = page.getByRole('navigation', {name: 'Módulos de Bardo'});
    await expect(nav.getByRole('link', {name: 'Notas de voz'})).toBeVisible();
    const brand = header.locator('.header-identity');
    const tabs = header.locator('.module-hub-tabs');
    const leftBox = await brand.boundingBox();
    const tabsBox = width >= 768 ? await tabs.boundingBox() : null;
    const rightBox = await actions.boundingBox();
    const gap = `${width}px, ${platform || 'web'}`;
    expect((tabsBox?.x ?? rightBox.x) - leftBox.x - leftBox.width, gap).toBeGreaterThanOrEqual(8);
    if (tabsBox) expect(rightBox.x - tabsBox.x - tabsBox.width, gap).toBeGreaterThanOrEqual(8);
    await expect(upload).toBeVisible();
    await expect(create).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), gap).toBeLessThanOrEqual(width);
  }
});

test('la barra móvil conserva cinco áreas iguales y textos de 10px regular', async ({page}) => {
  test.skip(!isNarrow(page), 'barra inferior solo en móvil');
  const bar = page.locator('.module-hub-bar');
  await expect(bar).toBeVisible();
  const geometry = await bar.locator('.module-hub-bar-item').evaluateAll(items => items.map(item => {
    const bounds = item.getBoundingClientRect();
    const label = item.querySelector('.module-hub-bar-label');
    const text = label.getBoundingClientRect();
    const style = getComputedStyle(label);
    return {width: bounds.width, height: bounds.height, textWidth: text.width, textHeight: text.height,
      fontSize: style.fontSize, fontWeight: style.fontWeight, fits: label.scrollWidth <= label.clientWidth + 1};
  }));
  expect(geometry).toHaveLength(5);
  for (const item of geometry) {
    expect(Math.abs(item.width - geometry[0].width)).toBeLessThan(1);
    expect(Math.abs(item.height - geometry[0].height)).toBeLessThan(1);
    expect(Math.abs(item.textWidth - geometry[0].textWidth)).toBeLessThan(1);
    expect(item.textHeight).toBe(14);
    expect(item.fontSize).toBe('10px');
    expect(item.fontWeight).toBe('400');
    expect(item.fits).toBe(true);
  }
});

test('la barra móvil compacta sus etiquetas con scroll y se expande al tocarla', async ({page}) => {
  test.skip(!isNarrow(page), 'barra inferior solo en móvil');
  const bar = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  const home = bar.getByRole('link', {name: 'Inicio'});
  const label = home.locator('[data-slot="bottom-navigation-label"]');
  await expect(home).toHaveAttribute('aria-current', 'page');
  const expanded = await bar.boundingBox();
  await page.locator('.home > .library-inner').evaluate(node => { node.style.minHeight = '200vh'; });
  await page.evaluate(() => window.scrollTo(0, 140));
  await expect(bar).toHaveAttribute('data-minimized', '');
  await expect(label).toHaveAttribute('data-folded', '');
  await expect(label).toHaveCSS('opacity', '0');
  await expect.poll(async () => (await bar.boundingBox()).height).toBeLessThan(expanded.height - 4);
  await expect(home).toHaveAccessibleName('Inicio');

  await home.click();
  await expect(bar).not.toHaveAttribute('data-minimized', '');
  await expect(label).toHaveCSS('opacity', '1');
  await expect.poll(async () => Math.round((await bar.boundingBox()).width)).toBe(Math.round(expanded.width));

  await page.evaluate(() => window.scrollTo(0, 250));
  await expect(bar).toHaveAttribute('data-minimized', '');
  await page.evaluate(() => window.scrollTo(0, 120));
  await expect(bar).not.toHaveAttribute('data-minimized', '');
});

test('la barra móvil solo aparece en la vista principal de cada módulo', async ({page}) => {
  test.skip(!isNarrow(page), 'barra inferior solo en móvil');
  const bar = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  await expect(bar).toBeVisible();
  await bar.getByRole('link', {name: 'Reuniones'}).click();
  await page.getByRole('button', {name: 'Nueva reunión'}).last().click();
  await expect(page.getByPlaceholder('Nombre de la reunión')).toBeVisible();
  await expect(bar).toHaveCount(0);
  await page.getByRole('button', {name: 'Volver a Reuniones'}).click();
  await expect(page.getByRole('navigation', {name: 'Módulos de Bardo'})).toBeVisible();
  // El contenido nunca queda tapado por la barra.
  const overlap = await page.evaluate(() => {
    const bar = document.querySelector('.module-hub-bar').getBoundingClientRect();
    window.scrollTo(0, document.documentElement.scrollHeight);
    const last = [...document.querySelectorAll('.planner-module-root *')].filter(el => el.getBoundingClientRect().height > 0).at(-1);
    return last ? last.getBoundingClientRect().bottom - bar.top : 0;
  });
  expect(overlap).toBeLessThanOrEqual(0);
});

test('el gesto de cambiar de módulo sigue disponible con movimiento reducido', async ({page}) => {
  test.skip(!isNarrow(page), 'El gesto pertenece a la barra inferior.');
  await page.emulateMedia({reducedMotion: 'reduce'});
  const hub = page.getByRole('navigation', {name: 'Módulos de Bardo'});
  const start = await hub.getByRole('link', {name: 'Inicio'}).boundingBox();
  const end = await hub.getByRole('link', {name: 'Tareas'}).boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {steps: 4});
  await expect(hub).not.toHaveAttribute('data-lifted', '');
  await page.mouse.up();
  await expect(page).toHaveURL(/#kanban$/);
  await expect(hub.getByRole('link', {name: 'Tareas'})).toHaveAttribute('aria-current', 'page');
});

test('Ajustes: el nombre del espacio se cambia en Espacio y vacío vuelve al predeterminado', async ({page}) => {
  const name = page.locator('.workspace-name');
  await expect(name).toHaveText('Bardo');
  await expect(page.getByRole('button', {name: /^Espacio: /})).toHaveCount(0);
  // El menú de perfil abre Ajustes directo en la pestaña del canal.
  const openSpaceSettings = async () => {
    await page.getByRole('button', {name: 'Ajustes', exact: true}).click();
    await page.getByRole('menuitem', {name: /^Este canal/}).click();
    await expect(page.getByRole('dialog', {name: 'Ajustes'}).getByRole('tab', {name: 'Espacio'})).toHaveAttribute('aria-selected', 'true');
  };
  await openSpaceSettings();
  const dialog = page.getByRole('dialog', {name: 'Ajustes'});
  await dialog.getByLabel('Nombre del espacio').fill('Equipo Producto');
  await dialog.getByRole('button', {name: 'Guardar'}).click();
  await expect(dialog.getByRole('button', {name: 'Guardar'})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(name).toHaveText('Equipo Producto');
  await page.reload();
  await expect(name).toHaveText('Equipo Producto');
  await openSpaceSettings();
  await page.getByRole('dialog', {name: 'Ajustes'}).getByLabel('Nombre del espacio').fill('');
  await page.getByRole('dialog', {name: 'Ajustes'}).getByRole('button', {name: 'Guardar'}).click();
  await expect(page.getByRole('dialog', {name: 'Ajustes'}).getByRole('button', {name: 'Guardar'})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(name).toHaveText('Bardo');
});

test('Ajustes personales: tema y «Al abrir Bardo» se recuerdan', async ({page}) => {
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Tareas'}).click();
  await page.getByRole('button', {name: 'Ajustes', exact: true}).click();
  await page.getByRole('menuitem', {name: /^Tus preferencias/}).click();
  const dialog = page.getByRole('dialog', {name: 'Ajustes'});
  await dialog.getByRole('button', {name: 'Claro', exact: true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await dialog.getByRole('button', {name: 'Lo último que usaste'}).click();
  await page.keyboard.press('Escape');
  await page.goto('/#home');
  await expect(page).toHaveURL(/#kanban$/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('el aviso de beta está a mano sin ocupar una franja bajo el header', async ({page}) => {
  await expect(page.getByText('Bardo está en beta')).toHaveCount(0);
  // Escritorio: el chip «Beta»; móvil: el menú del espacio, junto al título.
  if (isNarrow(page)) await page.locator('.workspace-chip').click();
  else await page.getByRole('button', {name: /Bardo está en beta/}).click();
  await expect(page.getByText('Bardo está en beta. Si algo no funciona')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Bardo está en beta. Si algo no funciona')).toHaveCount(0);
});

// Suspense puede reemplazar el nodo entre la resolución del locator y la
// lectura. Un nodo retirado devuelve un rectángulo vacío. Solo se reintenta
// si falta la caja, nunca en función de sus coordenadas.
async function visibleHeaderRect(header) {
  let rect;
  await expect.poll(async () => {
    rect = await header.evaluate(node => node.getClientRects()[0]?.toJSON());
    return rect;
  }).toBeDefined();
  return rect;
}
