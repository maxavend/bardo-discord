import {expect, test} from '@playwright/test';

async function openHome(page, saveData) {
  const modules = new Set();
  page.on('request', request => {
    const match = new URL(request.url()).pathname.match(/\/assets\/(BardoEditor|KanbanModule|PlannerModule)[.-]/);
    if (match) modules.add(match[1]);
  });
  await page.addInitScript(saveData => {
    Object.defineProperty(navigator, 'connection', {configurable: true, value: {effectiveType: '4g', saveData}});
  }, saveData);
  await page.goto('/#home');
  await expect(page.locator('#home-title')).toBeVisible();
  await page.waitForLoadState('networkidle');
  return modules;
}

test('Inicio anticipa únicamente el módulo elegido al enfocar su enlace', async ({page}) => {
  const modules = await openHome(page, false);
  expect([...modules]).toEqual([]);
  const planner = page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Reuniones'});
  await planner.focus();
  await expect.poll(() => [...modules]).toEqual(['PlannerModule']);
  await expect(page.locator('#home-title')).toBeVisible();
  await planner.press('Enter');
  await expect(page).toHaveURL(/#planner$/);
});

test('el ahorro de datos aplaza el editor hasta abrir el documento nuevo', async ({page}) => {
  const modules = await openHome(page, true);
  const create = page.getByRole('button', {name: 'Nuevo documento del canal'});
  await create.focus();
  await page.waitForLoadState('networkidle');
  expect([...modules]).toEqual([]);
  await create.press('Enter');
  await expect(page.locator('.editable-body')).toBeVisible();
  expect([...modules]).toEqual(['BardoEditor']);
});

test('un fallo al anticipar Reuniones conserva la vista y permite abrirla después', async ({page, browserName}) => {
  await openHome(page, false);
  const asset = /\/assets\/PlannerModule[.-][^/]+\.js$/;
  let unavailable = true;
  let assetRetries = 0;
  page.on('request', request => {
    if (request.resourceType() === 'fetch' && asset.test(request.url())) assetRetries++;
  });
  await page.route(asset, route => unavailable
    ? route.fulfill({status: 503, headers: {'cache-control': 'no-store'}, body: ''})
    : route.continue());
  await page.evaluate(() => {
    window.preloadFailed = false;
    window.addEventListener('vite:preloadError', () => { window.preloadFailed = true; }, {once: true});
  });
  const planner = page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Reuniones'});
  await planner.focus();
  await expect.poll(() => page.evaluate(() => window.preloadFailed)).toBe(true);
  await expect(planner).toBeFocused();
  await expect(page.locator('#home-title')).toBeVisible();
  const versionCheck = page.waitForResponse(response => new URL(response.url()).pathname === '/' && response.request().resourceType() === 'fetch');
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await planner.press('Enter');
  await versionCheck;
  const retry = page.getByRole('button', {name: 'Volver a cargar'});
  await expect(retry).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
  expect(assetRetries).toBe(0);
  unavailable = false;
  await retry.click();
  await expect(page.getByText('Todavía no hay reuniones')).toBeVisible();
  if (browserName === 'webkit') expect(assetRetries).toBe(1);
});

test('una recarga iniciada mientras llega el CSS del canal se completa una sola vez', async ({page}) => {
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  let navigations = 0;
  page.on('request', request => { if (request.isNavigationRequest()) navigations++; });
  await page.route(/\/assets\/UserMenu[.-][^/]+\.css$/, async route => {
    requested.resolve();
    await release.promise;
    await route.abort().catch(() => {});
  }, {times: 1});
  try {
    await page.goto('/#home', {waitUntil: 'commit'});
    await requested.promise;
    await page.reload({waitUntil: 'domcontentloaded'});
    await expect(page.locator('#home-title')).toBeVisible();
    expect(navigations).toBe(2);
  } finally {
    release.resolve();
  }
});
