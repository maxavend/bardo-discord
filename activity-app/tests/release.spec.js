import {test, expect} from '@playwright/test';
import {PDFDocument} from 'pdf-lib';
import {makeDoc, seedDocs, collectRuntimeErrors} from './docs-helpers.js';

test('un documento largo conserva el orden y la edición entre grupos al recargar', async ({page}) => {
  const errors = collectRuntimeErrors(page);
  const body = Array.from({length: 378}, (_, i) => '<p>Acuerdo ' + i + '</p>').join('');
  const doc = makeDoc({title: 'Revisión', body});
  await seedDocs(page, [doc], {hash: '#edit-' + doc.id});
  const rows = page.locator('.editable-body > p');
  await expect(rows).toHaveCount(378);
  await rows.nth(31).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Resolución definitiva');
  await expect(rows.nth(32)).toHaveText('Resolución definitiva');
  await page.reload();
  await expect(rows).toHaveCount(379);
  await expect(rows.nth(33)).toHaveText('Acuerdo 32');
  await expect(rows.last()).toHaveText('Acuerdo 377');
  await page.evaluate(() => { location.hash = '#docs'; });
  await page.getByRole('searchbox', {name: 'Buscar documentos'}).fill('resolucion');
  await expect(page.locator('.doc-row')).toContainText('Revisión');
  expect(errors).toEqual([]);
});

test('un documento largo conserva la composición inmediata sin duplicar el texto al recargar', async ({page}) => {
  const doc = makeDoc({title: 'Borrador', body: '<p><br></p>' + '<p>Contenido existente</p>'.repeat(120)});
  await seedDocs(page, [doc], {hash: '#edit-' + doc.id});
  const rows = page.locator('.editable-body > p');
  await rows.first().click();
  await page.keyboard.insertText('Reunión 東京');
  await page.reload();
  await expect(rows.first()).toHaveText('Reunión 東京');
  await expect(rows).toHaveCount(121);
  await expect(rows.last()).toHaveText('Contenido existente');
});

test('un archivo PDF de 80 páginas conserva la primera y la última en orden', async ({page}) => {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= 80; i++) pdf.addPage().drawText('Acuerdos de la pagina ' + i + '.');
  await seedDocs(page, []);
  await page.locator('.library-file-input').setInputFiles({
    name: 'Resumen.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });
  await expect(page.locator('.doc-body')).toContainText('Acuerdos de la pagina 80.');
  const text = await page.locator('.doc-body').innerText();
  expect([...text.matchAll(/pagina (\d+)/g)].map(match => Number(match[1]))).toEqual(Array.from({length: 80}, (_, i) => i + 1));
});

for (const [scenario, hints] of Object.entries({
  'cambia la conexión': {connection: {effectiveType: '2g'}},
  'hay poca memoria': {deviceMemory: 2},
  'se activa el ahorro de datos': {connection: {saveData: true}},
})) test(`si ${scenario} se evita anticipar el módulo y sigue disponible al abrirlo`, async ({page}) => {
  const requests = [];
  page.on('request', r => { if (/\/KanbanModule\./.test(r.url())) requests.push(r.url()); });
  await page.goto('/#home');
  await expect(page.locator('#home-title')).toBeVisible();
  await page.evaluate(hints => {
    for (const [name, value] of Object.entries(hints)) Object.defineProperty(navigator, name, {value});
  }, hints);
  const link = page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Tareas'});
  await link.focus();
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual([]);
  await link.press('Enter');
  await expect(page.locator('.kanban-board')).toBeVisible();
  expect(requests).toHaveLength(1);
});

test('la onda de una nota visible se reutiliza al volver a Inicio', async ({page}) => {
  await page.addInitScript(() => {
    window.__BARDO_USER__ = {id: 'voice-test'};
    window.decodes = 0;
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const decode = Decoder.prototype.decodeAudioData;
    Decoder.prototype.decodeAudioData = function(...args) {
      window.decodes++;
      return decode.apply(this, args);
    };
  });
  await page.goto('/#voice');
  const wav = Buffer.alloc(16044);
  wav.write('RIFF'); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40);
  await expect(page.getByRole('button', {name: 'Importar audio'})).toBeEnabled();
  const upload = page.getByLabel('Archivo de audio', {exact: true});
  await upload.setInputFiles({
    name: 'Prueba.wav', mimeType: 'audio/wav', buffer: wav,
  });
  await expect(page.getByRole('button', {name: 'Importar audio'})).toBeEnabled({timeout: 15000});
  await expect(page.getByText('Prueba', {exact: true}).first()).toBeAttached();
  // Un error síncrono en el segundo put no debe dejar audio huérfano.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) {
      if (this.name === 'personal-notes') {
        window.failedDatabase = this.transaction.db.name;
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
    window.restoreAudioStore = () => { IDBObjectStore.prototype.put = put; };
  });
  await upload.setInputFiles({name: 'Fallida.wav', mimeType: 'audio/wav', buffer: wav});
  await expect(page.getByRole('alert')).toContainText('No se pudo guardar');
  await page.evaluate(() => window.restoreAudioStore());
  expect(await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open(window.failedDatabase);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const count = open.result.transaction('audio').objectStore('audio').count();
      count.onerror = () => reject(count.error);
      count.onsuccess = () => resolve(count.result);
      open.result.close();
    };
  }))).toBe(1);
  const home = async (offscreen = false) => {
    await page.evaluate(() => { location.hash = '#home'; });
    const player = page.locator('.home-voice bardo-voice-note');
    await expect(player).toHaveCount(1);
    await expect(player).toContainText('Prueba');
    if (offscreen) {
      await expect(player).not.toBeInViewport();
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => window.decodes)).toBe(initial);
    }
    await player.scrollIntoViewIfNeeded();
    await expect(player.locator('.wave[data-ready]')).toBeVisible();
    return page.evaluate(() => window.decodes);
  };
  const initial = await page.evaluate(() => window.decodes);
  const space = await page.addStyleTag({content: '.home-voice {margin-top: 200vh !important;}'});
  const first = await home(true);
  await space.evaluate(node => node.remove());
  expect(first).toBe(initial + 1);
  await page.evaluate(() => { location.hash = '#docs'; });
  await expect(page.locator('#docs-title')).toBeVisible();
  expect(await home()).toBe(first);
  await page.evaluate(() => {
    for (const key of ['OfflineAudioContext', 'webkitOfflineAudioContext']) {
      Object.defineProperty(window, key, {value: undefined, configurable: true});
    }
    location.hash = '#docs';
  });
  await expect(page.locator('#docs-title')).toBeVisible();
  await page.evaluate(() => { location.hash = '#home'; });
  const player = page.locator('.home-voice bardo-voice-note');
  await player.scrollIntoViewIfNeeded();
  await expect(player.getByRole('button', {name: 'Reproducir nota de voz'})).toBeEnabled();
  await expect(player.locator('audio')).toHaveAttribute('src', /^blob:/);
  await expect(player.locator('.wave[data-ready]')).toHaveCount(0);
});
