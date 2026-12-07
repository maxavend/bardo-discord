import {expect, test} from '@playwright/test';
import worker from '../../src/worker.js';
import {insertDocument} from '../../test/helpers/sqlite-d1.js';
import {createBrowser, createWebEnv} from '../../test/helpers/web-fixtures.js';
import {channelUrl, routeToWorker} from './support/channel-access.js';

async function openWebSession(page, {signedIn = true} = {}) {
  const {db, env} = createWebEnv();
  const session = createBrowser(worker, env);
  if (signedIn) await session.login();
  await routeToWorker(page, session);
  return db;
}

// Retener una petición real deja visible la espera hasta que termina la
// comprobación, independientemente de la velocidad de la máquina de CI.
async function holdRequest(page, pathname, {unavailable = false} = {}) {
  const held = Promise.withResolvers();
  const arrived = Promise.withResolvers();
  await page.route(url => url.pathname === pathname, async route => {
    arrived.resolve();
    await held.promise;
    if (unavailable) return route.fulfill({status: 503, json: {}});
    return route.fallback();
  }, {times: 1});
  return {arrived: arrived.promise, release: held.resolve};
}

async function expectBoot(page, variant) {
  const skeleton = page.locator(`.boot-skeleton[data-variant="${variant}"]`);
  await expect(skeleton).toBeVisible();
  const status = page.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText(/\S/);
  await expect(skeleton.locator('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  return skeleton;
}

test('al abrir el canal, Inicio reserva su espacio hasta recibir el permiso', async ({page}) => {
  await openWebSession(page);
  const permission = await holdRequest(page, '/api/web/channel-session');
  try {
    await page.goto(channelUrl + '#home', {waitUntil: 'domcontentloaded'});
    await permission.arrived;
    await expectBoot(page, 'home');
    await expect(page.locator('#home-title')).toHaveCount(0);
  } finally {
    permission.release();
  }
  await expect(page.locator('#home-title')).toBeVisible();
  await expect(page.locator('.boot-skeleton')).toHaveCount(0);
});

test('el lector en movimiento reducido oculta la copia previa mientras revalida el enlace', async ({page}) => {
  const db = await openWebSession(page);
  const id = 'informe-del-canal';
  const title = 'Informe interno del equipo';
  const body = 'Contenido privado del documento de ensayo.';
  insertDocument(db, {id, title, markdown: '# ' + title + '\n\n' + body});
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto(channelUrl + '&document=' + id);
  await expect(page.getByRole('heading', {name: title, exact: true})).toBeVisible();
  await expect(page.getByText(body, {exact: true})).toBeVisible();

  const permission = await holdRequest(page, '/api/web/channel-session');
  try {
    await page.reload({waitUntil: 'domcontentloaded'});
    await permission.arrived;
    const skeleton = await expectBoot(page, 'reader');
    await expect(page.getByText(title, {exact: true})).toHaveCount(0);
    await expect(page.getByText(body, {exact: true})).toHaveCount(0);
    const moving = await skeleton.evaluate(element => element.getAnimations({subtree: true})
      .some(animation => animation.playState === 'running' && animation.effect.getComputedTiming().activeDuration > 1));
    expect(moving).toBe(false);
  } finally {
    permission.release();
  }
  await expect(page.getByText(body, {exact: true})).toBeVisible();
  await expect(page.locator('.boot-skeleton')).toHaveCount(0);
});

test('sin canal, el esqueleto de acceso cede el lugar al error y permite reintentar', async ({page}) => {
  await openWebSession(page, {signedIn: false});
  const session = await holdRequest(page, '/api/web/session', {unavailable: true});
  try {
    await page.goto('/', {waitUntil: 'domcontentloaded'});
    await session.arrived;
    await expectBoot(page, 'gate');
  } finally {
    session.release();
  }
  await expect(page.getByRole('alert')).toContainText('No pudimos conectar con Bardo.');
  await expect(page.locator('.boot-skeleton')).toHaveCount(0);
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Continuar con Discord'})).toBeVisible();
});
