import {test, expect} from '@playwright/test';
import worker from '../../src/worker.js';
import {routeToWorker} from './support/channel-access.js';
import {CHANNEL, GUILD, USER, insertDocument} from '../../test/helpers/sqlite-d1.js';
import {createBrowser, createWebEnv} from '../../test/helpers/web-fixtures.js';

test.use({timezoneId: 'America/Santiago'});

// Exercise the production web bridge and the SQL behind each list, including
// the document and meeting that are outside the old 150/25 item windows.
async function channelWithHistory(page) {
  const {db, env} = createWebEnv();
  const browser = createBrowser(worker, env);
  await browser.login();
  for (let index = 0; index <= 150; index++) {
    const stamp = new Date(Date.UTC(2026, 0, 1, 12, index)).toISOString();
    insertDocument(db, {
      id: `history-doc-${index}`, title: index === 0 ? 'Acuerdo inicial' : `Documento ${index}`,
      markdown: index === 0 ? '# Acuerdo inicial\n\nTexto del primer acuerdo.' : '# Documento',
      createdAt: stamp,
    });
    if (index <= 25) {
      db.run(`INSERT INTO planner_sessions
        (id, guild_id, channel_id, title, date, start_time, target_duration, blocks_json, created_at, created_by, updated_at, updated_by)
        VALUES (?, ?, ?, ?, '2026-01-01', '12:00', 30, '[]', ?, ?, ?, ?)`,
      `history-meeting-${index}`, GUILD, CHANNEL, index === 0 ? 'Primera retrospectiva' : `Reunión ${index}`, stamp, USER, stamp, USER);
    }
  }
  await routeToWorker(page, browser);
  return db;
}

const channel = `/?guild=${GUILD}&channel=${CHANNEL}`;

test('busca y abre un documento anterior a los 150 recientes desde la biblioteca', async ({page}) => {
  await channelWithHistory(page);
  await page.goto(channel + '#docs');
  const more = page.getByRole('button', {name: 'Cargar más documentos'});
  await more.click();
  await expect(page.locator('.doc-row-main').filter({hasText: 'Documento 110'})).toBeVisible();
  await page.getByLabel('Buscar documentos', {exact: true}).fill('primer acuerdo');
  await page.locator('.doc-row-main').filter({hasText: 'Acuerdo inicial'}).click();
  await expect(page.getByRole('heading', {name: 'Acuerdo inicial', exact: true})).toBeVisible();
  await expect(page.getByText('Texto del primer acuerdo.', {exact: true})).toBeVisible();
});

test('carga la reunión 26 y la abre desde una búsqueda por título', async ({page}) => {
  await channelWithHistory(page);
  await page.goto(channel + '#planner');
  const open = page.getByRole('button', {name: 'Abrir la reunión Primera retrospectiva', exact: true});
  await page.getByRole('button', {name: 'Cargar más reuniones'}).click();
  await expect(open).toBeVisible();
  await page.getByRole('searchbox', {name: 'Buscar reuniones por título'}).fill('retrospectiva');
  const row = page.locator('.meeting-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('time')).toHaveAttribute('datetime', '2026-01-01');
  await expect(row.locator('time')).toHaveText('1 ene');
  const date = await row.locator('time').boundingBox();
  const options = await row.getByRole('button', {name: 'Opciones de la reunión Primera retrospectiva'}).boundingBox();
  expect(date.x + date.width).toBeLessThan(options.x);
  await open.click();
  await expect(page.getByRole('heading', {name: 'Primera retrospectiva', exact: true})).toBeVisible();
});

test('una edición personal pendiente queda oculta tras revocar el enlace y se recupera al restablecerlo', async ({page}) => {
  const db = await channelWithHistory(page);
  const id = 'personal-con-edicion';
  const title = 'Acuerdo personal de enero';
  const stamp = '2027-01-02T12:00:00Z';
  insertDocument(db, {id, title, createdAt: stamp, guildId: null, channelIds: []});
  db.run("INSERT INTO personal_documents VALUES (?, 'otra-persona', 'edit', ?, ?)", id, stamp, stamp);
  db.run('INSERT INTO personal_document_visitors VALUES (?, ?, ?)', id, USER, stamp);
  const queueKey = `bardo.sync.pending.v1@${GUILD}:${CHANNEL}:${USER}`;
  const edited = '<p>Cambio local pendiente</p>';
  await page.addInitScript(({queueKey, id, title, stamp, edited}) => {
    const doc = {id, title, body: edited, space: 'personal', role: 'editor', updatedAt: stamp, serverUpdatedAt: stamp};
    localStorage.setItem(queueKey, JSON.stringify({version: 1, entries: {[id]: {doc, version: 1, baseUpdatedAt: stamp}}}));
  }, {queueKey, id, title, stamp, edited});
  let holdWrite = true;
  let lastWrite = 0;
  await page.route('**/api/docs/' + id, async route => {
    if (route.request().method() === 'PATCH' && holdWrite) {
      lastWrite++;
      return route.fulfill({status: 503, contentType: 'application/json', body: '{}'});
    }
    return route.fallback();
  });
  await page.goto(channel + '#home');
  const homeDoc = page.getByRole('link', {name: new RegExp(title)}).first();
  await expect(homeDoc).toBeVisible();
  await expect.poll(() => lastWrite).toBeGreaterThan(0);
  db.run("UPDATE personal_documents SET link_access = 'none' WHERE document_id = ?", id);
  await homeDoc.click();
  await expect(page.getByText('Este documento ya no existe o no está compartido en este canal.')).toBeVisible();
  await expect(page.getByText('Cambio local pendiente')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#home-title')).toBeVisible();
  await expect(page.getByText(title, {exact: true})).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#docs-personal'; });
  await expect(page.getByText(title, {exact: true})).toHaveCount(0);
  const queuedBody = () => page.evaluate(({queueKey, id}) => JSON.parse(localStorage.getItem(queueKey))?.entries?.[id]?.doc.body, {queueKey, id});
  await expect.poll(queuedBody).toBe(edited);

  db.run("UPDATE personal_documents SET link_access = 'edit' WHERE document_id = ?", id);
  await page.evaluate(id => { location.hash = '#doc-' + id; }, id);
  await expect(page.getByRole('heading', {name: title})).toBeVisible();
  await expect(page.getByText('Cambio local pendiente', {exact: true})).toBeVisible();
  holdWrite = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => db.row('SELECT original_markdown FROM documents WHERE id = ?', id).original_markdown).toContain('Cambio local pendiente');
  await expect.poll(queuedBody).toBeUndefined();
});

test('Reuniones limita el sondeo del listado, lo pausa al ocultar y acelera con agenda abierta', async ({page}) => {
  await channelWithHistory(page);
  await page.clock.install();
  const requests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && /^\/api\/planner\/sessions\/history-meeting-\d+(\/live)?$/.test(path)) requests.push(path);
  });
  await page.goto(channel + '#planner');
  const open = page.locator('.meeting-row').getByRole('button', {name: 'Abrir la reunión Reunión 25', exact: true});
  await expect(open).toBeVisible();
  await open.click();
  await expect(page.getByRole('heading', {name: 'Reunión 25', exact: true})).toBeVisible();
  await page.waitForLoadState('networkidle');
  const advanceToPoll = async milliseconds => {
    const before = requests.length;
    await page.clock.fastForward(milliseconds);
    await expect.poll(() => requests.length - before).toBe(2);
    await page.waitForLoadState('networkidle');
  };
  await advanceToPoll(4000);
  await page.evaluate(() => { location.hash = '#planner'; });
  await expect(open).toBeVisible();
  await page.waitForLoadState('networkidle');
  const before = requests.length;
  for (let i = 0; i < 3; i++) {
    await page.clock.fastForward(10000);
    expect(requests.length - before).toBe(i * 2);
    await advanceToPoll(10000);
  }
  expect(requests.length - before).toBe(6);
  const visibility = state => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', {value, configurable: true});
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await visibility('hidden');
  const hidden = requests.length;
  await page.clock.fastForward(60000);
  expect(requests.length).toBe(hidden);
  await visibility('visible');
  await expect.poll(() => requests.length - hidden).toBe(2);
});
