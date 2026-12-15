// Desde activity-app: node scripts/measure-release.mjs <build> [build de comparación]
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {preview} from 'vite';
import {chromium} from 'playwright';
import {PDFDocument} from 'pdf-lib';
import {localStarterState} from '../src/kanban/kanban-sync.js';
import {rebalancedKeys} from '../src/kanban/kanban-shared.js';

// BARDO_LOAD_WORKERS=6 simula seis compresiones concurrentes de fondo.
const background = Number(process.env.BARDO_LOAD_WORKERS ?? 0);
const mobileRate = Number(process.env.BARDO_MOBILE_CPU_RATE ?? 4);
const keyBudget = Number(process.env.BARDO_KEY_BUDGET_MS ?? 150);
if (!Number.isFinite(mobileRate) || mobileRate < 1 || !Number.isFinite(keyBudget) || keyBudget <= 0) {
  throw Error('La ralentización móvil debe ser al menos 1 y el límite de escritura debe ser positivo.');
}
if (!Number.isInteger(background) || background < 0 || background >= availableParallelism()) {
  throw Error('Indica un número entero de procesos de carga que deje al menos un procesador libre.');
}
const builds = process.argv.slice(2).map(dir => resolve(dir));
if (!builds.length) builds.push(resolve('../activity'));
const board = localStarterState();
board.board.columns.splice(2, 0, {id: 'review', name: 'Revisión', position: 2});
board.board.columns[3].position = 3;
const ranks = rebalancedKeys(324);
for (const [i, rank] of ranks.entries()) {
  const id = 'card-' + i;
  board.cards[id] = {id, number: i + 1, columnId: board.board.columns[i % 4].id,
    title: 'Preparar el documento de revisión ' + i, priority: 'normal', rank, subtasks: [], tagIds: []};
}
const docs = Array.from({length: 215}, (_, i) => ({
  id: 'doc' + i, title: 'Revisión ' + i, description: 'Acuerdos y siguientes pasos',
  updatedAt: '2026-09-01T00:00:00Z', createdAt: '2026-09-01T00:00:00Z',
  body: Array.from({length: i ? 24 : 378}, (_, j) =>
    '<p>Sección ' + j + ' del informe ' + i + '. <strong>Reunión</strong> y revisión de los resultados con el equipo.</p>').join(''),
}));
const pdf = await PDFDocument.create();
for (let i = 1; i <= 80; i++) pdf.addPage().drawText('Informe y acuerdos de la pagina ' + i);
const buffer = Buffer.from(await pdf.save());
const servers = [];
const workers = [];
const mobileKeys = builds.map(() => []);
const browser = await chromium.launch();
const painted = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
const now = page => page.evaluate(() => performance.now());
async function run(mobile, index) {
  const outDir = builds[index];
  const url = 'http://127.0.0.1:' + servers[index].httpServer.address().port;
  const page = await browser.newPage({isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? {width: 390, height: 844} : {width: 1280, height: 800}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const cpu = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  if (mobile) await cdp.send('Emulation.setCPUThrottlingRate', {rate: mobileRate});
  await page.addInitScript(({docs, board}) => {
    localStorage.setItem('bardo.docs.heroui.v1', JSON.stringify({version: 1, docs, deletedIds: []}));
    localStorage.setItem('bardo.kanban.board.v1', JSON.stringify(board));
    window.longTasks = [];
    new PerformanceObserver(list => window.longTasks.push(...list.getEntries().map(e => e.duration)))
      .observe({type: 'longtask'});
  }, {docs, board});
  const result = {index, profile: mobile ? 'mobile' : 'desktop', background};
  await page.goto(url + '/#home');
  await page.waitForSelector('#home-title');
  result.home = Math.round(await painted(page));
  await page.waitForLoadState('networkidle');
  const paths = await page.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname));
  result.jsGzip = [...new Set(paths.filter(p => p.endsWith('.js')))]
    .reduce((sum, path) => sum + gzipSync(readFileSync(outDir + path)).length, 0);
  result.fonts = paths.filter(p => p.endsWith('.woff2')).reduce((sum, p) => sum + readFileSync(outDir + p).length, 0);
  const route = async hash => page.evaluate(hash => { location.hash = hash; }, hash);
  const documentsStart = await now(page);
  await route('docs');
  const search = page.getByRole('searchbox', {name: 'Buscar documentos'});
  await search.focus();
  result.library = Math.round(await painted(page) - documentsStart);
  result.rows = await page.locator('.doc-row').count();
  let start = await now(page);
  await page.keyboard.insertText('sincoincidencias');
  await page.getByText('0 resultados', {exact: true}).waitFor();
  result.search = Math.round(await painted(page) - start);
  await route('edit-doc0');
  const body = page.locator('.editable-body');
  await body.locator('p').first().click();
  await painted(page);
  const keys = [];
  const typingStart = await cpu();
  for (const char of 'prueba') {
    start = await now(page);
    await page.keyboard.press(char);
    keys.push(Math.round(await painted(page) - start));
  }
  result.key = Math.max(...keys);
  result.keys = keys;
  result.typingCPU = Math.round((await cpu() - typingStart) * 1000);
  if (!await body.locator('p').first().evaluate(el => el.textContent.includes('prueba'))) throw Error('Falló la escritura');
  const boardStart = await now(page);
  await route('kanban');
  const add = page.getByRole('button', {name: 'Nueva tarea', exact: true});
  await add.waitFor();
  start = await now(page);
  result.board = Math.round(start - boardStart);
  await add.click();
  await page.getByPlaceholder('¿Qué hay que hacer?').waitFor();
  result.add = Math.round(await painted(page) - start);
  result.cards = await page.locator('.kanban-card').count();
  await page.keyboard.press('Escape');
  await route('docs');
  await search.waitFor();
  start = await now(page);
  await page.locator('input.library-file-input').setInputFiles({name:'Informe.pdf', mimeType:'application/pdf', buffer});
  await page.getByText(/acuerdos de la pagina 80/).last().waitFor({state:'attached'});
  result.pdf = Math.round(await painted(page) - start);
  if (result.rows !== 215 || result.cards !== 48) throw Error('Tamaño de carga inesperado');
  result.maxTask = Math.round(await page.evaluate(() => Math.max(0, ...window.longTasks)));
  await route('docs');
  await search.waitFor();
  await search.fill('');
  await page.locator('.doc-row').first().waitFor();
  await painted(page);
  result.scrollP95 = await page.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 61; i++) {
      const t = await new Promise(requestAnimationFrame);
      times.push(t);
      scrollTo(0, (30 - Math.abs(30 - i)) * 60);
    }
    if (document.documentElement.scrollHeight <= innerHeight) throw Error('La lista no permite scroll');
    return Math.round(times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b)[56]);
  });
  const cycle = async () => {
    for (const [hash, selector] of [['kanban', '.kanban-card'], ['planner', '.meetings-page-header'], ['home', '#home-title']]) {
      await route(hash);
      await page.waitForSelector(selector);
      await painted(page);
    }
  };
  await cycle();
  await cdp.send('HeapProfiler.collectGarbage');
  result.initialHeap = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  await cycle();
  await cycle();
  await cdp.send('HeapProfiler.collectGarbage');
  result.heap = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  await page.close();
  if (errors.length) throw Error(errors.join('\n'));
  if (mobile) mobileKeys[index].push(result.key);
  console.log(JSON.stringify(result));
}
try {
  for (const outDir of builds) {
    servers.push(await preview({build: {outDir}, preview: {host: '127.0.0.1', port: 0, open: false}}));
  }
  const session = await browser.newBrowserCDPSession();
  const {gpu} = await session.send('SystemInfo.getInfo');
  console.log(JSON.stringify({chromium: browser.version(), builds, mobileRate, keyBudget, renderer: gpu.auxAttributes?.glRenderer,
    compositing: gpu.featureStatus?.gpu_compositing, rasterization: gpu.featureStatus?.rasterization}));
  await session.detach();
  for (let i = 0; i < background; i++) {
    const worker = new Worker(new URL('./release-load.mjs', import.meta.url), {workerData: docs.slice(0, 25)});
    workers.push(worker);
    await once(worker, 'message');
  }
  for (let n = 0; n < 3; n++) {
    for (const mobile of [false, true]) {
      for (let i = 0; i < builds.length; i++) await run(mobile, (i + n) % builds.length);
    }
  }
  // Solo la última compilación es candidata. Una referencia lenta no la bloquea.
  const medians = mobileKeys.map(keys => [...keys].sort((a, b) => a - b)[1]);
  const passed = medians.at(-1) <= keyBudget;
  console.log(JSON.stringify({mobileKeys, medians, keyBudget, passed}));
  if (!passed) process.exitCode = 1;
} finally {
  await Promise.all(workers.map(worker => worker.terminate()));
  await browser.close();
  await Promise.all(servers.map(server => server.close()));
}
