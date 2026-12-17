// Configuración de Bardo para iPhone. El origen es el mismo de la web y de
// Bardo Desktop (apps/desktop/src/main/config.js). /api/app/* y /oauth/* solo
// responden en ese origen exacto. Para el Worker local (wrangler dev) usa
// EXPO_PUBLIC_BARDO_ORIGIN=http://127.0.0.1:8787 (https o loopback, nada más).
import Constants from 'expo-constants';

import { kv } from '@/storage/kv';

export const PRODUCTION_ORIGIN = 'https://bardo-discord.bardo-discord.workers.dev';
export const CLIENT_ID = 'bardo_mobile';
export const APP_SCOPES = 'bardo:read bardo:write bardo:share bardo:app';
export const REDIRECT_URI = 'bardo://oauth/callback';
export const SCHEME = 'bardo';
/** Página de Discord para invitar al bot (la misma que muestra la web). */
export const INSTALL_URL = 'https://discord.com/oauth2/authorize?client_id=1539704001535156254';

function isLoopback(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Origen permitido, o lanza: la app nunca envía tokens a otro sitio. */
export function resolveOrigin(raw: string | undefined | null): string {
  const value = String(raw || '').trim() || PRODUCTION_ORIGIN;
  const match = /^(https?):\/\/([^/?#:]+|\[[^\]]+\])(?::(\d+))?\/?$/i.exec(value);
  if (!match) throw new Error(`EXPO_PUBLIC_BARDO_ORIGIN no es un origen válido: ${value}`);
  const [, protocol, host, port] = match;
  const scheme = protocol.toLowerCase();
  if (scheme !== 'https' && !(scheme === 'http' && isLoopback(host.toLowerCase()))) {
    throw new Error(`EXPO_PUBLIC_BARDO_ORIGIN debe ser https o loopback: ${value}`);
  }
  return `${scheme}://${host.toLowerCase()}${port ? `:${port}` : ''}`;
}

export const ORIGIN = resolveOrigin(process.env.EXPO_PUBLIC_BARDO_ORIGIN);

/** Versión de la app (app.json → version) para /api/app/version. */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

/** Enlaces que se abren en el navegador: solo http(s) (discord-links.js:8-12). */
export function isSafeExternalUrl(raw: string) {
  return /^https?:\/\//i.test(String(raw || ''));
}

// ---------------------------------------------------------------------------
// Modo demo: un backend falso dentro de la app (src/demo) con datos en español.
// Se activa con EXPO_PUBLIC_BARDO_DEMO=1 o, en builds de desarrollo, con el
// interruptor oculto de la pantalla de inicio de sesión (toca 5 veces el logo).

const DEMO_KEY = 'bardo.mobile.demo.v1';
const demoListeners = new Set<() => void>();

export const DEMO_FROM_ENV = process.env.EXPO_PUBLIC_BARDO_DEMO === '1';

export function isDemoMode(): boolean {
  if (DEMO_FROM_ENV) return true;
  return typeof __DEV__ !== 'undefined' && __DEV__ && kv.get(DEMO_KEY) === '1';
}

/** Solo en desarrollo. Cambiarlo cierra la sesión actual (otro backend). */
export function setDemoMode(on: boolean) {
  if (!__DEV__ || DEMO_FROM_ENV) return;
  if (on) kv.set(DEMO_KEY, '1');
  else kv.remove(DEMO_KEY);
  demoListeners.forEach(listener => listener());
}

export function subscribeDemoMode(listener: () => void) {
  demoListeners.add(listener);
  return () => demoListeners.delete(listener);
}
