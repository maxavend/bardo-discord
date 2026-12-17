// Adaptador de fetch para el código compartido de la web, que llama a rutas
// relativas como fetch('/api/docs'). Igual que production-launch-auth.js, las
// rutas de datos del canal pasan por channelFetch (origen + Bearer del canal);
// cualquier otra ruta relativa se completa con el origen de Bardo.
import { ORIGIN } from './config';
import { baseFetch, channelFetch } from './instance';

const DATA_PREFIXES = ['/api/docs', '/api/documents', '/api/planner', '/api/discord', '/api/kanban', '/api/settings'];

let installed = false;

function urlOf(input: unknown): string | null {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object' && 'url' in input) return String((input as { url: string }).url);
  return null;
}

export function isBardoDataPath(path: string) {
  return DATA_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`));
}

export function installSharedFetch() {
  if (installed) return;
  installed = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const raw = urlOf(input instanceof URL ? input.href : input);
    if (!raw) return original(input, init);
    const path = raw.startsWith('/') ? raw : raw.startsWith(`${ORIGIN}/`) ? raw.slice(ORIGIN.length) : null;
    if (path === null) return original(input, init);
    if (isBardoDataPath(path)) {
      // Lo que la web ya decidió (método, cuerpo, señal) se respeta; sin reintentos extra.
      return channelFetch(path, { ...init, body: init.body ?? undefined, retry: false });
    }
    return baseFetch()(`${ORIGIN}${path}`, init);
  }) as typeof fetch;
}
