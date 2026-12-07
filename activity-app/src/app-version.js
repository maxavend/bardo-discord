// El HTML raíz de Bardo solo describe la aplicación. Comparar su entrypoint
// sin cookies permite distinguir un despliegue de una descarga interrumpida.
const RELOAD_KEY = 'bardo.stale-chunk-reload';
const RELOAD_WINDOW_MS = 30_000;
const ENTRY_PATH = /^\/assets\/index[.-][\w-]+\.js$/;
let lifetime = new AbortController();
let checking;
let failedAsset = null;

// WebKit puede recordar el fallo de un modulepreload incluso tras recargar.
// El evento del enlace identifica el archivo aunque import() no incluya su URL.
window.addEventListener('error', ({target}) => {
  if (!(target instanceof HTMLLinkElement) || !target.href || !['modulepreload', 'stylesheet'].includes(target.rel)) return;
  const url = new URL(target.href);
  if (url.origin === location.origin && /^\/assets\/[\w.-]+[.-][\w-]+\.(?:css|js)$/.test(url.pathname)) failedAsset = url.pathname;
}, true);

window.addEventListener('pagehide', () => lifetime.abort());
window.addEventListener('pageshow', event => {
  if (event.persisted) lifetime = new AbortController();
});

export const isLeavingPage = () => lifetime.signal.aborted;

export async function retryAssetAndReload() {
  const signal = lifetime.signal;
  if (failedAsset) {
    try {
      const response = await fetch(failedAsset, {
        cache: 'reload', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (response.ok) await response.arrayBuffer();
    } catch { /* También se puede recargar si la red sigue sin responder. */ }
  }
  if (!signal.aborted) window.location.reload();
}

function scriptEntry(page) {
  const src = page.querySelector('script[type="module"][src*="/assets/index"]')?.getAttribute('src');
  if (!src) return null;
  const url = new URL(src, location.origin);
  return url.origin === location.origin && ENTRY_PATH.test(url.pathname) ? url.pathname : null;
}

async function checkVersion() {
  const signal = lifetime.signal;
  try {
    const current = scriptEntry(document);
    if (!current || signal.aborted || document.hidden) return false;
    const last = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || 'null');
    // Las versiones anteriores guardaban solo la fecha (en milisegundos).
    if (Date.now() - Number(last?.at ?? last) < RELOAD_WINDOW_MS) return false;
    const response = await fetch('/', {
      cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: {Accept: 'text/html'}, signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return false;
    const next = scriptEntry(new DOMParser().parseFromString(await response.text(), 'text/html'));
    if (!next || next === current || next === last?.entry || signal.aborted || document.hidden) return false;
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({entry: next, at: Date.now()}));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

export function reloadIfVersionChanged() {
  checking ??= checkVersion().finally(() => { checking = null; });
  return checking;
}
