// Ventana principal. Carga la web de Bardo con las protecciones de Electron:
// contexto aislado, sandbox, sin Node en la página, navegación solo dentro de
// Bardo y solicitudes de audio solo para Bardo.
import {BrowserWindow, desktopCapturer, nativeTheme, screen, session, shell} from 'electron';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isAppUrl, isExternalWebUrl, ORIGIN} from './config.js';
import {readJson, writeJson} from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD = path.join(here, '../preload/preload.cjs');
const OFFLINE_PAGE = path.join(here, '../../static/offline.html');
const STATE_FILE = 'window-state.json';
const DEFAULT_SIZE = {width: 1280, height: 820};
// Fondos del arranque de Bardo: sin destello blanco antes de que cargue la web.
const BACKGROUND = {dark: '#16131c', light: '#fbfafc'};
const HAS_CAPTION_OVERLAY = process.platform === 'win32' || process.platform === 'darwin';
const [OS_MAJOR, OS_MINOR] = process.getSystemVersion().split('.').map(Number);
const HAS_SYSTEM_AUDIO = process.platform === 'win32'
  || (process.platform === 'darwin' && (OS_MAJOR > 14 || (OS_MAJOR === 14 && OS_MINOR >= 2)));

function windowsCaption() {
  return {
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#f5f3fa' : '#231f29',
    height: 46,
  };
}

let permissionsReady = false;

// Electron rechaza loadURL aunque did-fail-load ya esté recuperando la
// ventana. Dejar que el arranque y los enlaces continúen en ese caso.
export async function navigateBardo(window, url) {
  if (!window || window.isDestroyed()) return false;
  try {
    await window.loadURL(url);
    return true;
  } catch (error) {
    if (window.isDestroyed() || (isAppUrl(url) && error.code?.startsWith('ERR_'))) return false;
    throw error;
  }
}

/** Los permisos de captura se limitan al marco principal de Bardo. */
function configurePermissions() {
  if (permissionsReady) return;
  permissionsReady = true;
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen']);
  if (HAS_SYSTEM_AUDIO) allowed.add('display-capture');
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const fromBardo = Boolean(contents) && isAppUrl(details.requestingUrl || contents.getURL());
    const audioOnly = permission !== 'media' || !(details.mediaTypes || []).includes('video');
    const capture = permission === 'media' || permission === 'display-capture';
    callback(fromBardo && allowed.has(permission) && audioOnly && (!capture || details.isMainFrame));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const capture = permission === 'media' || permission === 'display-capture';
    const audioOnly = permission !== 'media' || details.mediaType !== 'video';
    return requestingOrigin === ORIGIN && allowed.has(permission) && audioOnly && (!capture || details.isMainFrame);
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const {frame, securityOrigin, userGesture, audioRequested, videoRequested} = request;
    if (!HAS_SYSTEM_AUDIO || !frame || frame !== frame.top || !isAppUrl(frame.url)
      || securityOrigin !== ORIGIN || !userGesture || !audioRequested || !videoRequested) {
      callback(null);
      return;
    }
    let display = null;
    try {
      // Chromium needs a display stream to acquire loopback. The renderer only encodes audio.
      const sources = await desktopCapturer.getSources({types: ['screen'], thumbnailSize: {width: 0, height: 0}});
      display = sources.find(source => source.display_id === String(screen.getPrimaryDisplay().id)) || sources[0];
    } catch {
      // Missing permission or display.
    }
    callback(display && !frame.detached && isAppUrl(frame.url) ? {video: display, audio: 'loopback'} : null);
  });
}

function visibleOn(bounds) {
  return screen.getAllDisplays().some(({workArea}) => (
    bounds.x < workArea.x + workArea.width && bounds.x + bounds.width > workArea.x
    && bounds.y < workArea.y + workArea.height && bounds.y + bounds.height > workArea.y
  ));
}

export async function createMainWindow({onNavigateOutside} = {}) {
  configurePermissions();
  const saved = await readJson(STATE_FILE, {});
  const bounds = saved?.bounds && visibleOn(saved.bounds) ? saved.bounds : DEFAULT_SIZE;

  const window = new BrowserWindow({
    ...bounds,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'Bardo',
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    autoHideMenuBar: process.platform === 'win32',
    ...(HAS_CAPTION_OVERLAY && {
      titleBarStyle: 'hidden',
      titleBarOverlay: process.platform === 'win32' ? windowsCaption() : true,
      ...(process.platform === 'darwin' && {trafficLightPosition: {x: 14, y: 16}}),
    }),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true,
      navigateOnDragDrop: false,
      additionalArguments: HAS_SYSTEM_AUDIO ? ['--bardo-system-audio'] : [],
    },
  });
  if (saved?.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());

  const remember = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    void writeJson(STATE_FILE, {bounds: window.isMaximized() ? (saved?.bounds || window.getBounds()) : window.getBounds(), maximized: window.isMaximized()});
  };
  let rememberTimer = null;
  const scheduleRemember = () => { clearTimeout(rememberTimer); rememberTimer = setTimeout(remember, 400); };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize']) window.on(event, scheduleRemember);
  window.on('close', remember);

  const {webContents} = window;
  if (HAS_CAPTION_OVERLAY) {
    // También al navegar o reintentar desde la pantalla local sin conexión.
    const syncFullscreen = () => webContents.send('bardo:window-fullscreen', window.isFullScreen());
    window.on('enter-full-screen', syncFullscreen);
    window.on('leave-full-screen', syncFullscreen);
    webContents.on('dom-ready', syncFullscreen);
  }
  const syncTheme = () => {
    window.setBackgroundColor(nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light);
    if (process.platform === 'win32') window.setTitleBarOverlay(windowsCaption());
  };
  nativeTheme.on('updated', syncTheme);
  window.once('closed', () => nativeTheme.off('updated', syncTheme));
  // Nuevas ventanas y enlaces externos van al navegador del sistema.
  webContents.setWindowOpenHandler(({url}) => {
    if (isAppUrl(url)) {
      void navigateBardo(window, url);
    } else if (isExternalWebUrl(url)) {
      void shell.openExternal(url);
    }
    return {action: 'deny'};
  });
  webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url) || url.startsWith('file:')) return;
    event.preventDefault();
    if (isExternalWebUrl(url)) onNavigateOutside?.(url);
  });
  webContents.on('will-redirect', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (isExternalWebUrl(url)) onNavigateOutside?.(url);
  });
  webContents.on('will-attach-webview', event => event.preventDefault());
  // Una navegación fallida aún puede estar terminando de componer su último
  // cuadro. Esperar el cierre de la carga antes de cambiar a la página local.
  // Una navegación más reciente cancela la recuperación anterior.
  let retry = null;
  const recover = () => {
    if (!retry || window.isDestroyed() || webContents.isLoadingMainFrame()) return;
    const url = retry;
    retry = null;
    void window.loadFile(OFFLINE_PAGE, {query: {retry: url}}).catch(error => {
      if (!window.isDestroyed() && error.code !== 'ERR_ABORTED') {
        console.error('No se pudo abrir la página sin conexión', error.code);
      }
    });
  };
  webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) retry = null;
  });
  webContents.on('did-stop-loading', recover);
  webContents.on('did-fail-load', (event, errorCode, description, url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || !isAppUrl(url)) return;
    retry = url;
    setImmediate(recover);
  });
  webContents.on('render-process-gone', (event, details) => {
    if (details.reason !== 'clean-exit') void navigateBardo(window, ORIGIN);
  });
  webContents.on('page-title-updated', (event, title) => {
    event.preventDefault();
    window.setTitle(title && !/\bBardo\b/.test(title) ? `${title} · Bardo` : title || 'Bardo');
  });

  return window;
}

export function setWindowTheme(window, theme) {
  if (window.isDestroyed()) return;
  nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system';
}
