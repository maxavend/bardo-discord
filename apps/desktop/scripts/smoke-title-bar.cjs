// Invocar con Node. La comprobación se ejecuta en Electron con un perfil desechable.
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {EventEmitter, once} = require('node:events');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {createServer} = require('node:http');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

async function smoke() {
  const {app, nativeTheme} = require('electron');
  const css = readFileSync(path.join(__dirname, '../../../activity-app/src/desktop/title-bar.css'), 'utf8');
  const candidate = process.env.BARDO_RC_DIR;
  let offline = false;
  const server = createServer((request, response) => {
    if (offline) return response.destroy();
    if (candidate && request.url !== '/title-bar-fixture') {
      const file = request.url === '/' ? 'index.html' : request.url.slice(1);
      const types = {html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png'};
      if (/^(?:index\.html|(?:assets\/)?[\w.-]+\.(?:js|css|woff2|svg|png))$/.test(file)) {
        try {
          const bytes = readFileSync(path.join(candidate, file));
          response.writeHead(200, {'Content-Type': types[path.extname(file).slice(1)]});
          response.end(bytes);
          return;
        } catch { /* El cliente debe detectar la ausencia del recurso. */ }
      }
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    response.end(`<!doctype html><html lang="es"><title>Bardo</title><style>
      body { margin: 0; } header { display: flex; align-items: center; height: 46px; }
      ${css}</style><header class="web-home-header"><button>Mi cuenta</button></header></html>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.BARDO_ORIGIN = 'http://127.0.0.1:' + server.address().port;

  // config.js lee el origen al importar la ventana.
  const {createMainWindow, navigateBardo} = await import('../src/main/window.js');
  const {registerIpc} = await import('../src/main/ipc.js');
  await app.whenReady();
  const win = await createMainWindow();
  const sessionManager = Object.assign(new EventEmitter(), {load: async () => {}, signedIn: false, user: null});
  registerIpc({getWindow: () => win, sessionManager});
  const read = js => win.webContents.executeJavaScript(js);
  const checkFrame = async label => {
    await read('Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))).then(() => true)');
    const image = (await win.webContents.capturePage()).resize({width: 128});
    assert.ok(!image.isEmpty(), label);
    const bitmap = image.toBitmap();
    assert.ok(bitmap.some((channel, i) => i % 4 !== 3 && Math.abs(channel - bitmap[i % 4]) > 25), label);
  };
  try {
    await win.loadURL(process.env.BARDO_ORIGIN + '/title-bar-fixture');
    assert.equal(typeof await read('window.bardoDesktop.recording.systemAudio'), 'boolean');
    const videoOnly = await win.webContents.executeJavaScript(`
      navigator.mediaDevices.getDisplayMedia({video: true, audio: false}).then(stream => {
        stream.getTracks().forEach(track => track.stop());
        return 'allowed';
      }, error => error.name)
    `, true);
    assert.ok(['AbortError', 'NotAllowedError'].includes(videoOnly), `Captura de solo pantalla: ${videoOnly}`);
    assert.equal(await read("getComputedStyle(document.documentElement,'::after').getPropertyValue('app-region')"), 'drag');
    assert.equal(await read('window.bardoDesktop.titleBar.version'), 1);
    assert.equal(await read('window.bardoDesktop.titleBar.ready()'), true);
    assert.equal(await read('document.documentElement.dataset.bardoTitlebar'), process.platform);
    assert.equal(await read('getComputedStyle(document.documentElement).borderTopWidth'), '0px');

    // Windows entrega la geometría a Chromium después de mostrar la ventana.
    const deadline = Date.now() + 8000;
    while (!await read('navigator.windowControlsOverlay?.visible') && Date.now() < deadline) await delay(50);
    const {width, area, button} = await read(`({
      width: innerWidth,
      area: navigator.windowControlsOverlay.getTitlebarAreaRect().toJSON(),
      button: document.querySelector('header button').getBoundingClientRect().toJSON(),
    })`);
    assert.ok(area.width > 0 && area.height > 0, JSON.stringify(area));
    if (process.platform === 'darwin') {
      assert.ok(area.left > 0, 'Los controles macOS deben ocupar el extremo izquierdo');
    } else {
      assert.ok(area.right < width, 'Los controles Windows deben ocupar el extremo derecho');
    }
    assert.ok(button.left >= area.left && button.right <= area.right, 'La cuenta debe quedar fuera de los controles nativos');
    assert.equal(await read("getComputedStyle(document.querySelector('header')).getPropertyValue('app-region')"), 'drag');
    assert.equal(await read("getComputedStyle(document.querySelector('button')).getPropertyValue('app-region')"), 'no-drag');
    await read("document.querySelector('button').focus()");
    assert.equal(await read('document.activeElement.tagName'), 'BUTTON');
    await read("window.bardoDesktop.setTheme('dark')");
    assert.equal(nativeTheme.themeSource, 'dark');

    const cycles = Number(process.env.BARDO_SMOKE_CYCLES || 1);
    assert.ok(Number.isSafeInteger(cycles) && cycles > 0 && cycles <= 30);
    const crashes = [];
    app.on('child-process-gone', (_, info) => {
      if (info.type === 'GPU' && info.reason !== 'clean-exit') crashes.push(info.reason);
    });
    win.webContents.on('render-process-gone', (_, info) => crashes.push(info.reason));
    for (let cycle = 0; cycle < cycles; cycle++) {
      if (cycles > 1) win.setSize(cycle % 2 ? 960 : 1180, cycle % 2 ? 640 : 740);
      if (candidate) {
        await win.loadURL(process.env.BARDO_ORIGIN);
        const ready = () => read(`Array.from(document.querySelectorAll('button')).some(button =>
          button.innerText.includes('Continuar con Discord') && button.offsetWidth > 0 && !button.disabled)`);
        const limit = Date.now() + 12000;
        while (!await ready() && Date.now() < limit) await delay(100);
        assert.ok(await ready(), 'La candidata debe permitir iniciar sesión');
        assert.equal(await read('document.documentElement.dataset.bardoTitlebar'), process.platform);
        await checkFrame('Falta el fotograma del acceso a Discord');
      }
      // La caída del servidor debe activar la recuperación del proceso principal.
      offline = true;
      // Chromium también emite did-finish-load por su página de error.
      const fallback = new Promise(resolve => {
        function onLoad() {
          if (!win.webContents.getURL().startsWith('file:')) return;
          win.webContents.off('did-finish-load', onLoad);
          resolve();
        }
        win.webContents.on('did-finish-load', onLoad);
      });
      assert.equal(await navigateBardo(win, process.env.BARDO_ORIGIN + '/title-bar-fixture'), false);
      await fallback;
      assert.ok(win.webContents.getURL().startsWith('file:'));
      assert.equal(await read('window.bardoDesktop.titleBar.ready()'), false);
      assert.equal(await read("document.querySelector('#retry').innerText"), 'Reintentar');
      // Verificar también el fotograma de la pantalla de recuperación antes de cerrar.
      await checkFrame('La pantalla de recuperación debe renderizarse');
      offline = false;
      const restored = once(win.webContents, 'did-finish-load');
      await read("document.querySelector('#retry').click()");
      await restored;
      assert.equal(win.webContents.getURL(), process.env.BARDO_ORIGIN + '/title-bar-fixture');
      assert.equal(await read("document.querySelector('button').innerText"), 'Mi cuenta');
      assert.deepEqual(crashes, [], 'Se interrumpió el renderizado');
    }
    console.log(JSON.stringify({cycles, electron: process.versions.electron, chromium: process.versions.chrome,
      compositing: app.getGPUFeatureStatus().gpu_compositing, candidate: Boolean(candidate)}));
    console.log(`Barra nativa verificada en ${process.platform}. Área libre de ${area.width} × ${area.height}.`);
  } finally {
    if (!win.isDestroyed()) {
      const closed = once(win, 'closed');
      win.close();
      await closed;
    }
    server.close();
  }
}

if (process.versions.electron) {
  smoke().then(() => require('electron').app.quit(), error => {
    console.error(error);
    require('electron').app.exit(1);
  });
} else {
  const profile = mkdtempSync(path.join(tmpdir(), 'bardo-titlebar-'));
  try {
    const child = spawnSync(require('electron'), [`--user-data-dir=${profile}`, __filename], {
      stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8',
      timeout: 45_000 + 10_000 * (Number(process.env.BARDO_SMOKE_CYCLES) || 1), killSignal: 'SIGKILL',
    });
    if (child.stderr) process.stderr.write(child.stderr);
    if (child.error) throw child.error;
    assert.doesNotMatch(child.stderr, /Invalid mailbox|SharedImageManager::ProduceOverlay.*non-existent mailbox/i,
      'El compositor de Electron perdió una imagen durante la navegación');
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}
