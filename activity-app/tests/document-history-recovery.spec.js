import {test, expect} from '@playwright/test';
import {STORE_KEY, testDocument} from './docs-helpers.js';

test('el editor conserva la posición del lector cuando su descarga muestra el skeleton', async ({page}) => {
  await page.addInitScript(({key, doc}) => {
    localStorage.setItem(key, JSON.stringify({version: 1, docs: [doc], deletedIds: []}));
  }, {key: STORE_KEY, doc: testDocument});
  let releaseEditor;
  const editorDownload = new Promise(resolve => { releaseEditor = resolve; });
  await page.route(/\/assets\/BardoEditor[.-][^/]+\.js$/, async route => {
    await editorDownload;
    await route.continue();
  });
  try {
    await page.goto('/?theme=dark#doc-' + testDocument.id);
    await expect(page.locator('.doc-body')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1200));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(600);
    // El navegador puede ajustar el scroll al enfocar la cabecera. La referencia
    // de lectura es la posición efectiva justo al pasar del lector al editor.
    const edit = page.getByRole('button', {name: 'Editar', exact: true});
    const [readerOffset] = await Promise.all([
      edit.evaluate(button => new Promise(resolve => {
        button.addEventListener('click', () => resolve(document.querySelector('.doc-body').getBoundingClientRect().top), {once: true});
      })),
      edit.click(),
    ]);
    expect(readerOffset).toBeLessThan(-300);
    await expect(page.locator('.loading-skeleton[data-variant="reader"]')).toBeVisible();
    releaseEditor();
    const body = page.locator('.editable-body');
    await expect(body).toBeVisible();
    await expect.poll(() => body.evaluate((node, offset) => Math.abs(node.getBoundingClientRect().top - offset), readerOffset)).toBeLessThan(4);
  } finally {
    releaseEditor();
  }
});

test('un error al cargar más documentos conserva la página y reintenta desde el mismo cursor', async ({page}) => {
  await page.addInitScript(() => {
    let attempts = 0;
    const row = (id, title) => ({id, title, space: 'channel', updatedAt: '2026-09-01T12:00:00Z'});
    window.__bardoFetchDocumentPage = async ({cursor}) => {
      if (!cursor) return {rows: [row('primero', 'Primer documento')], counts: {active: 2, archived: 0}, nextCursor: 'siguiente'};
      if (cursor !== 'siguiente') throw new Error('Cursor inesperado');
      if (++attempts === 1) throw new Error('Sin conexión');
      return {rows: [row('segundo', 'Segundo documento')], nextCursor: null};
    };
  });
  await page.goto('/?theme=dark#docs');
  await page.getByRole('button', {name: 'Cargar más documentos'}).click();
  await expect(page.getByText('No se pudo cargar el historial de documentos.')).toBeVisible();
  await expect(page.locator('.doc-row-main')).toHaveCount(1);
  await page.getByRole('button', {name: 'Reintentar', exact: true}).click();
  await expect(page.locator('.doc-row-main')).toHaveCount(2);
  await expect(page.locator('.doc-row-main').filter({hasText: 'Segundo documento'})).toBeFocused();
  await expect(page.getByRole('button', {name: 'Cargar más documentos'})).toHaveCount(0);
});

test('un cambio de espacio descarta una búsqueda que terminó más tarde', async ({page}) => {
  await page.addInitScript(() => {
    const response = title => ({rows: [{id: title, title, updatedAt: '2026-09-01T12:00:00Z'}], nextCursor: null});
    window.__bardoFetchDocumentPage = ({space, query}) => {
      if (query === 'acta' && space === 'channel') return new Promise(resolve => {
        window.completeOldDocumentSearch = () => resolve(response('Resultado del canal'));
      });
      return Promise.resolve(response(space === 'personal' ? 'Resultado personal' : 'Acta inicial'));
    };
  });
  await page.goto('/?theme=dark#docs');
  await page.getByRole('searchbox', {name: 'Buscar documentos'}).fill('acta');
  await expect.poll(() => page.evaluate(() => typeof window.completeOldDocumentSearch)).toBe('function');
  await page.getByRole('link', {name: 'Personal'}).click();
  await expect(page.getByText('Resultado personal')).toBeVisible();
  await page.evaluate(() => window.completeOldDocumentSearch());
  await expect(page.locator('.doc-row-main')).toHaveCount(1);
  await expect(page.getByText('Resultado del canal')).toHaveCount(0);
});

test('un enlace de edición para alguien con permiso de lectura abre el lector', async ({page}) => {
  await page.addInitScript(() => {
    window.__bardoFetchDocument = async id => ({
      id, title: 'Notas personales compartidas', space: 'personal', role: 'viewer',
      body: '<p>Solo lectura</p>', updatedAt: '2026-09-01T12:00:00Z',
    });
  });
  await page.goto('/?theme=dark#edit-compartido');
  await expect(page).toHaveURL(/#doc-compartido$/);
  await expect(page.getByRole('heading', {name: 'Notas personales compartidas'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Guardar una copia'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Editar', exact: true})).toHaveCount(0);
});
