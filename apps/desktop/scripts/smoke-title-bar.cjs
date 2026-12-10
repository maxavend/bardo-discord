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
  const server = createServer((_request, response) => {
    response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    response.end(`<!doctype html><html lang="es"><title>Bardo</title><style>
      body { margin: 0; } header { display: flex; align-items: center; height: 46px; }
      ${css}</style><header class="web-home-header"><button>Mi cuenta</button></header></html>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.BARDO_ORIGIN = 'http://127.0.0.1:' + server.address().port;

  // config.js lee el origen al importar la ventana.
  const {createMainWindow} = await import('../src/main/window.js');
  const {registerIpc} = await import('../src/main/ipc.js');
  await app.whenReady();
  const win = await createMainWindow();
  registerIpc({getWindow: () => win, sessionManager: new EventEmitter()});
  const read = js => win.webContents.executeJavaScript(js);
  try {
    await win.loadURL(process.env.BARDO_ORIGIN);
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

    await win.loadFile(path.join(__dirname, '../static/offline.html'));
    assert.equal(await read('window.bardoDesktop.titleBar.ready()'), false);
    assert.equal(await read("document.querySelector('#retry').innerText"), 'Reintentar');
    console.log(`Barra nativa verificada en ${process.platform}. Área libre de ${area.width} × ${area.height}.`);
  } finally {
    win.destroy();
    server.close();
  }
}

if (process.versions.electron) {
  smoke().then(() => require('electron').app.exit(0), error => {
    console.error(error);
    require('electron').app.exit(1);
  });
} else {
  const profile = mkdtempSync(path.join(tmpdir(), 'bardo-titlebar-'));
  try {
    const child = spawnSync(require('electron'), [`--user-data-dir=${profile}`, __filename], {
      stdio: 'inherit', timeout: 45_000, killSignal: 'SIGKILL',
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}
