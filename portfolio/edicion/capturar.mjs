// La serie original y el calendario se capturan con sus respectivos builds.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchBrowser, seededContext, serveStatic} from '../lib.mjs';
import {buildPreviewSeed, VOICE_NOTES} from '../mock/preview-data.mjs';
import {NOW_ISO} from '../mock/data.mjs';
import {resolveMeetingTime} from '../../src/meeting-time.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = resolve(process.argv[2]);
const out = join(temp, 'serie');
const now = Date.parse(NOW_ISO);
const seed = buildPreviewSeed(now);
seed.storage['bardo.workspace.name.v1'] = 'Lumen · Producto';
const names = [
  'Escaneo de cédula',
  'Weekly de producto',
  'Texto de verificación',
  'Prueba de registro',
  'Pausar un cobro',
  'Acuerdo de la retro',
];
const doc = seed.storage['bardo.docs.heroui.v1'].docs.find((d) => d.id === 'lumen-doc-audio');
doc.updatedAt = new Date(now - 180000).toISOString();
doc.body = doc.body
  .replace('Hallazgo · Escaneo de cédula', names[0])
  .replace('Alternativas de texto para la verificación', names[2]);
const samples = [];
for (const {id, spoken} of VOICE_NOTES) {
  const path = join(temp, id);
  if (!existsSync(path + '.mp3')) {
    execFileSync('say', ['-v', 'Paulina', '-r', '165', '-o', path + '.aiff', spoken]);
    execFileSync('ffmpeg', ['-v', 'error', '-i', path + '.aiff', '-ac', '1', '-b:a', '64k', path + '.mp3']);
  }
  samples.push({id, name: names[samples.length], data: readFileSync(path + '.mp3', 'base64')});
}
async function prepare(page) {
  await page.route('**/seed.html', (route) =>
    route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Lumen</title>'}),
  );
  for (const module of ['planner/recording-storage.js', 'voice/waveform-cache.js', 'docs-storage.js']) {
    await page.route('**/' + module, (route) =>
      route.fulfill({path: join(root, 'activity-app/src', module), contentType: 'text/javascript'}),
    );
  }
  await page.goto(url + '/seed.html');
  await page.evaluate(
    async ({samples, now}) => {
      const {createRecordingStorage} = await import('/planner/recording-storage.js');
      const db = createRecordingStorage(indexedDB, 'personal:' + window.__BARDO_USER__.id);
      const decoder = new OfflineAudioContext(1, 1, 44100);
      for (const [i, {id, name, data}] of samples.entries()) {
        const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], {type: 'audio/mpeg'});
        const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
        await db.savePersonal({
          id,
          name,
          blob,
          durationMs: Math.round(audio.duration * 1000),
          sourcesLabel: 'Micrófono',
          createdAt: now - 600000 - i * 86400000,
          mimeType: blob.type,
        });
      }
    },
    {samples, now},
  );
}
const button = (el, name) => el.getByRole('button', {name});
async function scrollToBlock(page, title) {
  await page.evaluate((text) => {
    const dock = document.querySelector('[aria-label="Controles de la reunión en curso"]');
    const match = [...document.querySelectorAll('h2, h3, h4, strong, span, p, div')].find(
      (node) => node.children.length === 0 && node.textContent.trim() === text && !dock?.contains(node),
    );
    match?.scrollIntoView({block: 'center', behavior: 'instant'});
  }, title);
  await page.waitForTimeout(400);
}

async function scrollTop(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelectorAll('*').forEach((node) => {
      if (node.scrollTop > 0) node.scrollTop = 0;
    });
  });
  await page.waitForTimeout(300);
}

async function primary(page, label) {
  const dock = page.getByRole('region', {name: 'Controles de la reunión en curso'});
  await dock.getByRole('button', {name: new RegExp(label)}).click();
  await page.waitForTimeout(450);
}

async function addAgreement(page, text, owner, beforeSave) {
  const dock = page.getByRole('region', {name: 'Controles de la reunión en curso'});
  await dock.getByRole('button', {name: 'Más acciones de la reunión'}).click();
  await page.getByRole('menuitem', {name: 'Anotar acuerdo'}).click();
  const dialog = page.getByRole('dialog', {name: 'Nuevo acuerdo'});
  await dialog.getByLabel('Acuerdo').fill(text);
  await dialog.getByText('Elegir responsable').click();
  await page
    .getByRole('option', {name: new RegExp(owner)})
    .first()
    .click();
  await page.waitForTimeout(300);
  if (beforeSave) await beforeSave();
  await dialog.getByRole('button', {name: 'Guardar acuerdo'}).click();
  await dialog.waitFor({state: 'hidden'});
  await page.waitForTimeout(300);
}

function calendarSeed() {
  const copy = structuredClone(seed);
  const rows = copy.globals.__bardoChannelSessions;
  const titles = {
    'Seguimiento del piloto móvil': 'Seguimiento',
    'Crítica de diseño · Pagos recurrentes': 'Crítica de diseño',
    'Observaciones del test moderado': 'Test moderado',
  };
  for (const row of rows) row.title = titles[row.title] || row.title;
  for (const [day, startTime, title, hostName, targetDuration] of [
    [19, '12:00', 'Revisión de textos', 'Josefina Lagos', 60],
    [19, '14:00', 'Piloto móvil', 'Sofía Herrera', 60],
    [20, '09:00', 'Métricas del piloto', 'Ignacia Vera', 60],
    [21, '13:30', 'Pruebas de registro', 'Camila Rivas', 90],
    [22, '12:30', 'Escaneo de cédula', 'Diego Morales', 60],
    [23, '14:00', 'Retro del equipo', 'Tomás Fuentes', 60],
  ]) {
    const date = '2026-10-' + day, timeZone = 'America/Santiago';
    const id = 'lumen-' + date + '-' + startTime;
    rows.push({
      id, title, date, startTime, timeZone, targetDuration, hostName, status: 'scheduled',
      scheduledAt: resolveMeetingTime(date, startTime, timeZone).scheduledAt,
      updatedAt: NOW_ISO,
      blocks: [{id: id + '-1', title, type: 'block', durationMinutes: targetDuration,
        manualDuration: targetDuration, leader: hostName, subpoints: [], decisions: []}],
    });
  }
  return copy;
}
const flows = {
  async calendario({page, go, shot, mobile}) {
    await go('planner', '[aria-label="Vista de reuniones"]');
    await page.getByText('Calendario', {exact: true}).first().click();
    const panel = page.locator('.mc-panel');
    await panel.locator('.mc-toolbar').waitFor();
    for (const [view, label, scene] of [
      ['month', 'Mes', '30-mes'],
      ['week', 'Semana', '31-calendario'],
      ['day', 'Día', '32-dia'],
    ]) {
      if (await panel.getAttribute('data-view') !== view) {
        if (mobile) {
          await panel.getByLabel('Período del calendario', {exact: true}).click();
          await page.getByRole('option', {name: label, exact: true}).click();
        } else await panel.getByText(label, {exact: true}).first().click();
      }
      await page.locator('.mc-panel[data-view="' + view + '"] .mc-content').waitFor();
      await shot(scene);
    }
    await panel.locator('.mc-slot[data-time="10:00"]').press('Enter');
    await page.locator('#mc-title').fill('Pruebas del piloto móvil');
    await page.getByText(/Coincide con .*Weekly de producto/).waitFor();
    await page.locator('[aria-label="Horarios libres"]').waitFor();
    await shot('33-horario', true, mobile ? 1250 : 0);
  },
  async reunion({page, go, ff, shot, mobile}) {
    await go('planner-agenda', 'button');
    await button(page, 'Iniciar reunión').first().waitFor();
    await shot('00-agenda');
    await ff('24:30');
    await page.getByRole('button', {name: 'Iniciar reunión'}).first().click();
    const dock = page.getByRole('region', {name: 'Controles de la reunión en curso'});
    await dock.waitFor();
    await ff('03:20');
    await scrollTop(page);
    await shot('16-en-vivo-primer-tema');

    await primary(page, 'Siguiente tema');
    await ff('05:10');
    await primary(page, 'Siguiente bloque');
    await ff('07:45');
    await scrollToBlock(page, 'Onboarding v3: revisión del prototipo');
    await shot('17-en-vivo-bloque-activo');

    await addAgreement(page, 'Probar el reintento del escaneo con seis personas.', 'Camila Rivas', async () => {
      await shot('18-anotar-acuerdo', true);
    });
    await primary(page, 'Siguiente tema');
    await ff('06:30');
    await addAgreement(page, 'Aclarar que los datos se conservan al repetir la foto.', 'Josefina Lagos');
    await primary(page, 'Siguiente tema');
    await ff('04:40');
    await scrollToBlock(page, 'Aclarar que los datos se conservan al repetir la foto.');
    await shot('19-acuerdos-en-el-bloque');

    await dock.getByRole('button', {name: 'Más acciones de la reunión'}).click();
    await shot('20-acciones-en-vivo');
    await page.keyboard.press('Escape');

    await dock.getByRole('button', {name: 'Pausar reunión'}).click();
    await ff('02:00');
    await shot('21-reunion-en-pausa');
    await dock.getByRole('button', {name: 'Reanudar reunión'}).click();

    await primary(page, 'Siguiente bloque');
    await ff('09:00');
    await primary(page, 'Siguiente tema');
    await ff('08:20');
    await scrollToBlock(page, 'Métricas de activación');
    await shot('22-bloque-con-tiempo-excedido');
    await addAgreement(page, 'Medir cuántas personas retoman el registro.', 'Ignacia Vera');

    await primary(page, 'Siguiente bloque');
    await ff('06:10');
    await addAgreement(page, 'Compartir el acta en #producto antes de las 13:00.', 'Tomás Fuentes');

    await dock.getByRole('button', {name: 'Más acciones de la reunión'}).click();
    await page.getByRole('menuitem', {name: 'Terminar reunión'}).click();
    const finish = page.getByRole('dialog', {name: '¿Terminar la reunión?'});
    await finish.waitFor();
    await shot('23-confirmar-termino', true);
    await finish.getByRole('button', {name: 'Terminar reunión'}).click();

    await page.getByRole('button', {name: 'Guardar acta en Documentos'}).waitFor();
    await ff('00:06');
    await scrollTop(page);
    await shot('24-resumen');

    await page.getByRole('button', {name: /^Revisar acuerdos/}).click();
    const toCards = page.getByRole('dialog', {name: 'Revisar acuerdos'});
    await toCards.getByRole('list', {name: 'Acuerdos'}).waitFor();
    await page.waitForTimeout(500);
    await shot('26-acuerdos-a-tareas', true, mobile ? 1550 : 0);
    await toCards.getByRole('button', {name: /^Crear \d+ tareas?/}).click();
    await toCards.getByRole('button', {name: 'Ir a Tareas'}).waitFor();
    await shot('27-tareas-creadas', true);
    await page.keyboard.press('Escape');

    await page.getByRole('button', {name: 'Guardar acta en Documentos'}).click();
    await page.waitForURL(/#doc-/);
    await page.waitForTimeout(800);
    await shot('28-acta-en-documentos');

    await go('kanban', '[aria-label*="Abrir tarea"]');
    await ff('00:06');
    await shot('29-tablero-con-acuerdos');
  },
  async voz({page, go, shot}) {
    await go('voice', '.voice-list');
    await button(page, /Escaneo de cédula/)
      .first()
      .click();
    await page.locator('.voice-timeline[data-wave=true]').waitFor();
    await button(page, 'Avanzar 5 segundos').click();
    await shot('01-notas');
    if (await page.locator('.voice-list-pane').isVisible()) {
      await page.getByLabel('Buscar notas de voz').fill('escaneo');
      await page.waitForTimeout(450);
    }
    await button(page, 'Editar audio').click();
    const track = page.locator('.voice-timeline-track');
    await track.waitFor();
    await page.waitForTimeout(550);
    await track.evaluate((n) => n.scrollIntoView({block: 'center', behavior: 'instant'}));
    await page.waitForTimeout(400);
    const b = await track.boundingBox();

    await page.mouse.move(b.x + b.width * 0.17, b.y + b.height * 0.47);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.79, b.y + b.height * 0.47, {steps: 22});
    await page.mouse.up();
    await page.locator('.voice-timeline-track[data-partial=true]').waitFor();
    const name = page.getByLabel('Nombre del extracto');
    await name.fill('Reintentar sin perder los datos');
    await page.locator('.voice-note-title').click();
    await shot('02-recorte');
    await button(page, 'Guardar extracto').click();
    await page.locator('.voice-player').waitFor();
    await shot('03-extracto');
  },
  async docs({page, go, shot}) {
    await go('home', '#home-tasks');
    await shot('04-inicio');
    await go('docs', '.doc-row');
    await shot('05-canal');
    await page.locator('.docs-spaces a[href="#docs-personal"]').click();
    await page.locator('.docs-space-hint').waitFor();
    await shot('06-personal');
    await go('doc-lumen-doc-audio', '.doc-body bardo-voice-note audio');
    await shot('07-documento');
    await go('edit-lumen-doc-audio', '[contenteditable=true] bardo-voice-note');
    await shot('08-editor');
    await page
      .locator('[contenteditable=true] p')
      .filter({hasText: 'Las personas'})
      .first()
      .evaluate((element) => {
        element.closest('[contenteditable]').focus();
        const caret = document.createRange();
        caret.selectNodeContents(element);
        caret.collapse(false);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(caret);
      });
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await page.keyboard.type('/voice', {delay: 70});
    await page.getByRole('option', {name: 'Insertar nota de voz'}).waitFor();
    await shot('09-comando');
    await page.keyboard.press('Enter');
    const picker = page.getByRole('dialog', {name: 'Insertar nota de voz'});
    await button(picker, /Escaneo de cédula/)
      .first()
      .click();
    await picker.locator('.voice-timeline[data-wave=true]').waitFor();
    await button(picker, 'Avanzar 5 segundos').click();
    await shot('10-insertar', true);
    await button(picker, 'Editar audio').click();
    await picker.locator('.voice-timeline-track').waitFor();
    await page.waitForTimeout(500);
    const track = picker.locator('.voice-timeline-track');
    const b = await track.boundingBox();
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.45);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.75, b.y + b.height * 0.45, {steps: 15});
    await page.mouse.up();
    await picker.getByLabel('Nombre del extracto').fill('Reintento del escaneo');
    await picker.locator('.voice-note-title').click();
    await shot('25-edicion', true);
  },
  async tareas({page, go, shot}) {
    await go('kanban', '[aria-label*="Abrir tarea"]');
    await shot('11-tablero');
    await button(page, /Filtrar por proyecto/).click();
    await shot('12-proyectos');
    await page.getByRole('menuitemradio', {name: /Piloto móvil/}).click();
    await shot('13-piloto');
    await button(page, /Filtrar por proyecto/).click();
    await page.getByRole('menuitemradio', {name: /Onboarding v3/}).click();
    await shot('14-onboarding');
    await button(page, /Abrir tarea #15/).click();
    await page.getByRole('dialog', {name: /Tarea #15/}).waitFor();
    await shot('15-tarea', true, 1900);
  },
};
const {url, server} = await serveStatic(join(temp, 'activity'), Number(process.env.PORT || 4196));
async function run(flow, device, theme) {
  const browser = await launchBrowser();
  const mobile = device === 'mobile';
  const variant = (mobile ? 'movil' : 'escritorio') + '-' + (theme === 'dark' ? 'oscuro' : 'claro');
  const context = await seededContext(browser, {device, theme, seed: flow === 'calendario' ? calendarSeed() : seed, clock: false});
  let tick = now;
  await context.clock.setFixedTime(tick);
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  page.on('pageerror', (e) => console.error(e.message));
  await page.emulateMedia({reducedMotion: 'reduce'});
  const ff = async (t) => {
    tick += t.split(':').reduce((a, b) => a * 60 + Number(b), 0) * 1000;
    await context.clock.setFixedTime(tick);
  };
  async function go(hash, selector) {
    await page.goto(url + '/#' + hash);
    await page.locator(selector).first().waitFor({state: 'attached'});
    await page.waitForTimeout(420);
  }
  async function shot(scene, piece = false, height = 0) {
    await page.mouse.move(1, 1);
    await ff('00:05');
    await page.locator('.bardo-toaster > *').first().waitFor({state: 'hidden', timeout: 9000});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(680);
    const dir = join(out, scene);
    mkdirSync(dir, {recursive: true});
    const path = join(dir, variant);
    await page.screenshot({path: path + '.png', caret: 'hide', animations: 'disabled'});
    if (piece) {
      const viewport = page.viewportSize();
      if (height) {
        await page.setViewportSize({...viewport, height});
        await page.waitForTimeout(550);
      }
      const style = await page.addStyleTag({content: PIECE_CSS});
      await page
        .locator('[data-slot="dialog-content"]')
        .last()
        .screenshot({path: path + '-pieza.png', omitBackground: true});
      await style.evaluate((e) => e.remove());
      if (height) await page.setViewportSize(viewport);
    }
    console.log(variant, scene);
  }
  try {
    await prepare(page);
    await flows[flow]({page, go, shot, ff, mobile});
  } catch (e) {
    console.error(
      flow,
      variant,
      e.message.slice(0, 500),
      await page
        .locator('body')
        .innerText()
        .then((s) => s.slice(0, 700)),
    );
    await page.screenshot({path: join(temp, 'error-' + flow + '-' + variant + '.png')});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
const PIECE_CSS =
  'body>*:not(:has([data-slot$="dialog-content"])){display:none!important}[data-slot$="dialog-overlay"]{display:none!important}' +
  'html,body{background:transparent!important}html::before{display:none!important}[data-slot$="dialog-content"]{box-shadow:none!important}' +
  // Base UI keeps 1×1 native checkboxes just outside the dialog edge: invisible in the app, specks in a transparent piece.
  '[data-slot$="dialog-content"] input[type="checkbox"]{opacity:0!important}';
try {
  const selected = process.argv[3]?.split(',') || ['reunion', 'voz', 'docs', 'tareas'];
  const variants = process.argv[4]?.split(',') || ['desktop-dark', 'desktop-light', 'mobile-dark', 'mobile-light'];
  const jobs = selected.flatMap((flow) => variants.map((v) => [flow, ...v.split('-')]));
  async function worker() {
    while (jobs.length) await run(...jobs.shift());
  }
  await Promise.all([worker(), worker(), worker()]);
} finally {
  server.close();
}
