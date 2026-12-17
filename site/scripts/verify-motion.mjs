// Run against the static build, without a Worker, account or external network.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchBrowser, serveStatic} from '../../portfolio/lib.mjs';

const {server} = await serveStatic(fileURLToPath(new URL('../dist', import.meta.url)), 0);
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await launchBrowser();
  for (const width of [390, 1440]) {
    const mobile = width < 640;
    const page = await browser.newPage({
      viewport: {width, height: 844},
      reducedMotion: mobile ? 'reduce' : 'no-preference',
      colorScheme: 'dark',
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shots = [];
    const {promise: loading, resolve: release} = Promise.withResolvers();
    await page.route('**/inicio/*.webp', async route => {
      shots.push(route.request().url());
      if (shots.length === 1) await loading;
      await route.continue();
    });
    await page.route('**/invitacion/*.webp', route => route.abort(), {times: 1});
    await page.goto(url, {waitUntil: 'domcontentloaded'});
    const hero = page.locator('.hero-product .shot-loader:visible');
    await hero.locator('.shot-skeleton:visible').waitFor();
    await page.locator('.hero-product [data-pulse][aria-busy="true"]').waitFor();
    const height = await hero.evaluate(el => el.offsetHeight);
    const pulse = await hero.locator('.shot-skeleton').evaluate(el => getComputedStyle(el).animationName);
    assert.equal(pulse, mobile ? 'none' : 'shot-pulse');
    release();
    await page.locator('.hero-product [data-state="loaded"]:visible').waitFor();
    await hero.locator('.shot-skeleton').waitFor({state: 'hidden'});
    assert.equal(await hero.evaluate(el => el.offsetHeight), height);
    assert.equal(shots.length, 1);
    assert.ok(shots[0].endsWith((mobile ? 'mobile' : 'desktop') + '-dark.webp'));

    const select = name => page.locator('label:has([value=' + name + '])').click();
    await select('invitacion');
    await page.getByRole('button', {name: 'Reintentar'}).click();
    await page.locator('#example-invitacion [data-state="loaded"]:visible').waitFor();
    for (const name of ['documento', 'personal', 'invitacion']) await select(name);
    await page.locator('input[value=invitacion]').focus();
    await page.keyboard.press('ArrowRight');
    await page.locator('#example-documento [data-state="loaded"]:visible').waitFor();
    assert.equal(await page.locator('.space-preview img:visible').count(), 1);
    assert.equal(await page.locator('.space-highlight').evaluate(el => el.getAnimations().length), 0);

    await page.locator('[data-theme-toggle]').click();
    await page.locator('.hero-product [data-shot-theme="light"][data-state="loaded"]:visible').waitFor();
    const faq = page.locator('summary').first();
    await faq.click();
    await page.locator('details[open] p').waitFor();
    await faq.press('Enter');
    assert.equal(await page.locator('details[open]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('OK', width, 'loading, retry, tabs, theme, FAQ');
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
}
