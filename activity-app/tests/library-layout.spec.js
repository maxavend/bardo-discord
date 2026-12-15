import {test, expect} from '@playwright/test';
import {collectRuntimeErrors, expectLibrary, makeDoc, seedDocs, testDocument} from './docs-helpers.js';

test('library spacing and row geometry stay aligned', async ({page}) => {
  const errors = collectRuntimeErrors(page);
  const authoredDoc = makeDoc({title: 'Segundo documento', body: '<p>Hola.</p>', createdByName: 'Camila Rojas', updatedByName: 'Tomás Fuentes'});
  await seedDocs(page, [testDocument, authoredDoc], {lastOpenedId: testDocument.id});
  await expect(page.getByText('Continuar lectura', {exact: true})).toBeVisible();
  await expectLibrary(page, 2);
  await expect(page.locator('.doc-row').filter({hasText: authoredDoc.title}).locator('.list-item-detail')).toHaveText('Camila Rojas');
  await expect(page.getByRole('button', {name: 'Archivados (0)'})).toBeVisible();
  // La biblioteca entra con una animación corta: medir con la cabecera ya en su sitio.
  await expect.poll(() => page.evaluate(() => Math.round(document.querySelector('.library-header').getBoundingClientRect().top))).toBe(0);

  const geometry = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
    const header = rect('.docs-page-header');
    const tools = rect('.docs-library-tools');
    const resume = rect('.continue-section');
    const continueHeading = rect('.continue-section .section-title');
    const continueRow = rect('.continue-row');
    const tabs = rect('[aria-label="Mostrar documentos"]');
    const listPanel = rect('[aria-label="Biblioteca de documentos"]');
    const docsList = rect('.docs-list');
    const rows = [...document.querySelectorAll('.doc-row')].map(row => {
      const box = row.getBoundingClientRect();
      const kebab = row.querySelector('[aria-label^="Más acciones de"]').getBoundingClientRect();
      const date = row.querySelector('time').getBoundingClientRect();
      const title = row.querySelector('strong').getBoundingClientRect();
      const detail = row.querySelector('.list-item-detail')?.getBoundingClientRect();
      return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, outline: getComputedStyle(row).outlineWidth, dateRight: date.right, titleRight: title.right, titleBottom: title.bottom, detailTop: detail?.top, kebab: {left: kebab.left, right: kebab.right, top: kebab.top, bottom: kebab.bottom, w: kebab.width, h: kebab.height}};
    });
    return {
      toolsToResumeGap: Math.round(resume.top - tools.bottom),
      continueLabelGap: Math.round(continueRow.top - continueHeading.bottom),
      tabsToListGap: Math.round(docsList.top - tabs.bottom),
      panelLeftEdges: [header.left, tools.left, resume.left, listPanel.left],
      panelRightEdges: [header.right, tools.right, resume.right, listPanel.right],
      contentLeftEdges: [continueHeading.left, continueRow.left, tabs.left, ...rows.map(row => row.left)],
      rowGaps: rows.slice(1).map((row, index) => Math.round(row.top - rows[index].bottom)),
      rows,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

  expect(geometry.toolsToResumeGap).toBe(page.viewportSize().width >= 1024 ? 24 : 16);
  expect(geometry.continueLabelGap).toBeGreaterThanOrEqual(6);
  expect(geometry.continueLabelGap).toBeLessThanOrEqual(10);
  expect(geometry.tabsToListGap).toBeGreaterThanOrEqual(6);
  expect(geometry.tabsToListGap).toBeLessThanOrEqual(20);
  for (const edges of [geometry.panelLeftEdges, geometry.panelRightEdges, geometry.contentLeftEdges]) {
    edges.forEach(edge => expect(Math.abs(edge - edges[0])).toBeLessThanOrEqual(1));
  }
  geometry.rowGaps.forEach(gap => expect(gap).toBe(0));
  // Cada fila tiene un botón de acciones dentro de su espacio y un separador compartido.
  await expect(page.locator('.native-menu select')).toHaveCount(0);
  geometry.rows.forEach(({left, right, top, bottom, outline, dateRight, titleRight, titleBottom, detailTop, kebab}) => {
    expect(outline).toBe('0px');
    expect(dateRight).toBeCloseTo(geometry.rows[0].dateRight);
    expect(dateRight).toBeLessThan(kebab.left);
    expect(titleRight).toBeLessThan(dateRight);
    if (detailTop !== undefined) expect(detailTop).toBeGreaterThanOrEqual(titleBottom);
    // Redondeado: el navegador puede medir 31,99997 px por subpíxel.
    expect(Math.round(kebab.w)).toBeGreaterThanOrEqual(32);
    expect(Math.round(kebab.h)).toBeGreaterThanOrEqual(32);
    expect(kebab.left).toBeGreaterThanOrEqual(left);
    expect(kebab.right).toBeLessThanOrEqual(right);
    expect(kebab.top).toBeGreaterThanOrEqual(top);
    expect(kebab.bottom).toBeLessThanOrEqual(bottom);
  });
  expect(geometry.overflow).toBeLessThanOrEqual(0);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('las tarjetas para retomar se pliegan con el espacio que las separa de la lista', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await seedDocs(page, [testDocument], {lastOpenedId: testDocument.id});
  const resume = page.locator('.docs-resume-grid');
  const archived = page.getByRole('button', {name: 'Archivados (0)'});
  const active = page.getByRole('button', {name: 'Activos (1)'});
  await expect(resume).toBeVisible();
  await expect.poll(() => resume.evaluate(node => node.parentElement.style.height)).toBe('auto');

  const sampleWhileSwitching = button => button.evaluate(control => {
    const tools = document.querySelector('.docs-library-tools');
    const heading = document.querySelector('[aria-label="Biblioteca de documentos"]');
    const measure = () => heading.getBoundingClientRect().top - tools.getBoundingClientRect().bottom;
    const frames = [measure()];
    control.click();
    return new Promise(resolve => {
      const start = performance.now();
      const record = () => {
        frames.push(measure());
        if (performance.now() - start < 450) requestAnimationFrame(record);
        else resolve(frames);
      };
      requestAnimationFrame(record);
    });
  });

  const exit = await sampleWhileSwitching(archived);
  const gap = page.viewportSize().width >= 1024 ? 24 : 16;
  expect(exit[0]).toBeGreaterThan(gap * 2);
  expect(exit.at(-1)).toBeCloseTo(gap);
  expect(exit.some(offset => offset > gap + 2 && offset < exit[0] - 2)).toBe(true);
  await expect(resume).toHaveCount(0);

  const enter = await sampleWhileSwitching(active);
  expect(enter.some(offset => offset > gap + 2 && offset < exit[0] - 2)).toBe(true);
  expect(enter.at(-1)).toBeCloseTo(exit[0]);

  const search = page.getByRole('searchbox', {name: 'Buscar documentos'});
  await search.fill('Onboarding');
  await expect(search).toBeFocused();
  await expect(page.getByRole('heading', {name: 'Continuar lectura'})).toHaveCount(0);
  await expect(resume).toHaveCount(0);
});

test('el skeleton deja paso a los resultados dentro del mismo panel', async ({page}) => {
  await page.addInitScript(() => {
    window.__bardoFetchDocumentPage = () => new Promise(resolve => {
      window.finishDocumentLoad = () => resolve({
        rows: [{id: 'doc-remote', title: 'Documento recibido', space: 'channel', updatedAt: '2026-09-01T12:00:00Z'}],
        counts: {active: 1, archived: 0},
        nextCursor: null,
      });
    });
  });
  await page.goto('/?theme=dark#docs');
  const skeleton = page.locator('[data-variant="library-rows"]');
  const panel = page.getByRole('region', {name: 'Biblioteca de documentos'});
  await expect(skeleton).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof window.finishDocumentLoad)).toBe('function');
  await page.evaluate(() => window.finishDocumentLoad());
  await expect(panel.getByRole('button', {name: /^Documento recibido/})).toBeVisible();
  await expect(skeleton).toHaveCount(0);
});
