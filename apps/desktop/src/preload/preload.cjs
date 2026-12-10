// Preload de Bardo Desktop. Expone una API mínima en window.bardoDesktop.
// La página nunca recibe el refresh ni el token de acceso: solo pide acciones.
// El proceso main valida en cada llamada que la pide una página de Bardo.
const {contextBridge, ipcRenderer, webFrame} = require('electron');

async function call(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result?.ok) return result.value;
  const error = new Error(result?.message || 'Algo salió mal. Vuelve a intentarlo.');
  error.code = result?.code || 'failed';
  throw error;
}

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

function createTitleBar() {
  const platform = process.platform;
  if (window !== window.top || (platform !== 'darwin' && platform !== 'win32')) return null;

  // Una web anterior y la página local sin red conservan una zona de arrastre
  // propia. La web con cabecera integrada se hace cargo tras el handshake.
  const legacy = 'html:not([data-bardo-titlebar]):not([data-bardo-fullscreen])';
  window.addEventListener('DOMContentLoaded', () => {
    webFrame.insertCSS(`
      ${legacy} { border-top: 46px solid transparent; }
      ${legacy}::after {
        content: ""; position: fixed; z-index: 2147483647; inset: 0 0 auto;
        height: 46px; app-region: drag; background: var(--background, var(--bg, Canvas));
      }
      ${legacy} :is(.web-home-header, .doc-topbar) { top: 46px; }
    `);
  }, {once: true});
  ipcRenderer.on('bardo:window-fullscreen', (_event, fullscreen) => {
    document.documentElement?.toggleAttribute('data-bardo-fullscreen', fullscreen);
  });

  return Object.freeze({
    version: 1,
    platform,
    async ready() {
      const result = await ipcRenderer.invoke('bardo:title-bar-ready');
      if (!result?.ok || typeof result.value !== 'boolean' || !document.documentElement) return false;
      document.documentElement.toggleAttribute('data-bardo-fullscreen', result.value);
      document.documentElement.dataset.bardoTitlebar = platform;
      return true;
    },
  });
}

contextBridge.exposeInMainWorld('bardoDesktop', Object.freeze({
  version: 1,
  titleBar: createTitleBar(),
  recording: Object.freeze({
    systemAudio: process.argv.includes('--bardo-system-audio'),
    openSettings: source => call('bardo:audio-settings', source),
  }),
  info: () => call('bardo:info'),
  session: () => call('bardo:session'),
  signIn: () => call('bardo:sign-in'),
  cancelSignIn: () => call('bardo:cancel-sign-in'),
  reopenSignIn: () => call('bardo:reopen-sign-in'),
  signOut: () => call('bardo:sign-out'),
  api: (path, options) => call('bardo:api', path, options),
  setTheme: theme => call('bardo:set-theme', theme),
  openExternal: url => call('bardo:open-external', url),
  onCommand: callback => subscribe('bardo:command', callback),
  onSignInProgress: callback => subscribe('bardo:sign-in-progress', callback),
}));
