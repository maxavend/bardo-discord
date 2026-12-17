// Capture the exact committed Activity artifact, never the developer's current UI.
// npm --prefix site run refresh:captures -- --ref=origin/main
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchBrowser, serveStatic, seededContext, collectErrors, VIEWPORTS} from '../../portfolio/lib.mjs';
import {NOW_ISO} from '../../portfolio/mock/data.mjs';
import {channelSeed, privateSpace} from './lumen-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ref = process.argv.find(arg => arg.startsWith('--ref='))?.slice(6) || 'origin/main';
const git = args => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
const sha = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
const activityTree = git(['rev-parse', `${sha}:activity`]);
const only = process.argv.find(arg => arg.startsWith('--only='))?.slice(7);
const previous = only ? JSON.parse(readFileSync(join(root, 'site/src/lib/captures.json'), 'utf8')) : null;
if (previous && previous.source.sha !== sha) throw new Error('Partial refresh requires the same source commit. Run a full refresh for a new revision.');
const scenes = [
  {name: 'inicio', route: '#home', ready: '#home-tasks'},
  {name: 'personal', route: '?private=personal', ready: 'a[href*="doc=doc-0"]', space: 'personal'},
  {name: 'invitacion', route: '?private=estudio', ready: '#space-access', space: 'estudio'},
  {name: 'documento', route: '#doc-lumen-doc-riesgos', ready: '.doc-body'},
  {name: 'calendario', route: '#planner', ready: '[aria-label="Vista de reuniones"]'},
  {name: 'tablero', route: '#kanban', ready: '[aria-label*="Abrir tarea"]'},
];
if (only && !scenes.some(scene => scene.name === only)) throw new Error(`Unknown scene: ${only}`);
const temp = mkdtempSync(join(tmpdir(), 'bardo-site-captures-'));
try {
  execFileSync('git', ['archive', '--output', join(temp, 'activity.tar'), sha, 'activity'], {cwd: root});
  execFileSync('tar', ['-xf', join(temp, 'activity.tar'), '-C', temp]);
} catch (error) { rmSync(temp, {recursive: true, force: true}); throw error; }
const {server} = await serveStatic(join(temp, 'activity'), 0);
const url = `http://127.0.0.1:${server.address().port}`;
const captures = previous?.captures || {};
const source = {ref, sha, activityTree, capturedAt: new Date().toISOString(), fixture: 'site/scripts/lumen-fixture.mjs', fixtureVersion: 'lumen-v1'};
let browser;
try {
  for (const scene of scenes) {
    if (only && scene.name !== only) continue;
    captures[scene.name] = {};
    for (const theme of ['light', 'dark']) {
      captures[scene.name][theme] = {};
      for (const device of ['desktop', 'mobile']) {
        browser = await launchBrowser();
        const seed = channelSeed(theme);
        if (scene.space) seed.globals = {};
        const context = await seededContext(browser, {device, theme, seed, clock: false});
        await context.clock.setFixedTime(new Date(NOW_ISO));
        const page = await context.newPage();
        await page.emulateMedia({reducedMotion: 'reduce'});
        const errors = collectErrors(page);
        page.setDefaultTimeout(10000);
        if (scene.space) await privateSpace(page, scene.space);
        await page.goto(url + '/' + scene.route);
        await page.locator(scene.ready).first().waitFor();
        if (scene.name === 'calendario') {
          await page.getByText('Calendario', {exact:true}).first().click();
          const panel = page.locator('.mc-panel');
          await panel.locator('.mc-content').waitFor();
          if (await panel.getAttribute('data-view') !== 'week') {
            if (device === 'mobile') {
              await panel.getByLabel('Período del calendario', {exact:true}).click();
              await page.getByRole('option', {name:'Semana', exact:true}).click();
            } else await panel.getByText('Semana', {exact:true}).click();
          }
          await page.locator('.mc-panel[data-view="week"] .mc-timed').first().waitFor();
        }
        if (scene.name === 'tablero') {
          await page.getByRole('button', {name:/Filtrar por proyecto/}).click();
          await page.getByRole('menuitemradio', {name:/Piloto móvil/}).click();
        }
        await page.mouse.move(1, 1);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(750);
        if (scene.name === 'calendario') {
          // The sample meetings don't overlap, so each one should fill its day column.
          const titles = page.locator('.mc-timed:visible strong');
          await titles.first().waitFor();
          const clipped = await titles.evaluateAll(items => items.filter(title =>
            !title.clientWidth || title.scrollWidth > title.clientWidth + 1
          ).map(title => title.textContent));
          if (clipped.length) throw new Error(`Clipped calendar titles on ${device}: ${clipped.join(', ')}`);
        }
        const actualTheme = await page.locator('html').getAttribute('data-theme');
        if (actualTheme !== theme) throw new Error(`Wrong theme: ${actualTheme}, expected ${theme}`);
        if (errors.length) throw new Error(errors.join('\n'));
        const path = `capturas/${sha.slice(0, 12)}/lumen-v1/${scene.name}/${device}-${theme}.webp`;
        const target = join(root, 'site/public', path);
        mkdirSync(dirname(target), {recursive: true});
        const png = join(temp, 'shot.png');
        await page.screenshot({path: png, animations: 'disabled', caret: 'hide'});
        execFileSync('cwebp', ['-quiet', '-lossless', '-z', '6', png, '-o', target]);
        const {viewport, deviceScaleFactor} = VIEWPORTS[device];
        captures[scene.name][theme][device] = {src: `/${path}`, width: viewport.width * deviceScaleFactor, height: viewport.height * deviceScaleFactor};
        console.log(`${scene.name} · ${device} · ${theme} · ${sha.slice(0, 7)}`);
        await context.close();
        await browser.close();
        browser = null;
      }
    }
  }
  mkdirSync(join(root, 'site/src/lib'), {recursive: true});
  writeFileSync(join(root, 'site/src/lib/captures.json'), `${JSON.stringify({source, captures}, null, 2)}\n`);
} finally {
  await browser?.close();
  await new Promise(done => server.close(done));
  rmSync(temp, {recursive: true, force: true});
}
