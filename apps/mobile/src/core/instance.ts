// Instancias de la app: sesión OAuth, canal abierto y channelFetch, conectadas a
// los módulos nativos (Llavero, ASWebAuthenticationSession, expo-crypto) o al
// backend de demostración. Importa desde aquí (o desde '@/core').
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';

import { demoFetch, demoOpenAuthSession, restoreDemoSession } from '@/demo';
import { createChannelFetch } from './channel-fetch';
import { createChannelStore } from './channel';
import { APP_SCOPES, CLIENT_ID, ORIGIN, REDIRECT_URI, isDemoMode, subscribeDemoMode } from './config';
import { bardoEvents } from './events';
import { withTimeout, type FetchLike } from './http';
import type { PkceCrypto } from './pkce';
import { SessionManager, type SavedSession, type SecretStore } from './session';

const REQUEST_TIMEOUT_MS = 20_000;

/** fetch real de la plataforma, guardado antes de instalar el adaptador. */
const platformFetch: FetchLike = globalThis.fetch.bind(globalThis) as FetchLike;

export function baseFetch(): FetchLike {
  return isDemoMode() ? (demoFetch as FetchLike) : platformFetch;
}

const nativeCrypto: PkceCrypto = {
  randomBytes: length => Crypto.getRandomBytes(length),
  async sha256(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
    return new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
  },
};

function keychainStore(demo: boolean): SecretStore {
  const key = demo ? 'bardo.mobile.session.demo.v1' : 'bardo.mobile.session.v1';
  const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
  return {
    async read() {
      const raw = await SecureStore.getItemAsync(key, options);
      if (!raw) return null;
      try {
        const saved = JSON.parse(raw) as SavedSession;
        if (demo) restoreDemoSession(saved);
        return saved;
      } catch {
        return null;
      }
    },
    async write(value) {
      await SecureStore.setItemAsync(key, JSON.stringify(value), options);
      return true;
    },
    async remove() {
      await SecureStore.deleteItemAsync(key, options);
    },
  };
}

let session: SessionManager | null = null;
const sessionListeners = new Set<(next: SessionManager) => void>();

function createSession(): SessionManager {
  const demo = isDemoMode();
  const manager = new SessionManager({
    origin: ORIGIN,
    clientId: CLIENT_ID,
    scope: APP_SCOPES,
    redirectUri: REDIRECT_URI,
    fetch: withTimeout(baseFetch(), REQUEST_TIMEOUT_MS),
    store: keychainStore(demo),
    crypto: nativeCrypto,
    openAuthSession: demo
      ? demoOpenAuthSession
      : (url, redirect) => WebBrowser.openAuthSessionAsync(url, redirect, { preferEphemeralSession: false }) as never,
    dismissAuthSession: demo ? undefined : () => WebBrowser.dismissAuthSession(),
  });
  manager.on('signed-out', reason => {
    channelStore.leave();
    bardoEvents.emit('bardo-signed-out', reason as 'expired' | 'signed_out');
  });
  return manager;
}

/** Sesión de la app (una por modo: real o demo). */
export function getSession(): SessionManager {
  session ||= createSession();
  return session;
}

export function onSessionReplaced(listener: (next: SessionManager) => void) {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

// Cambiar entre demo y real usa otro backend y otro Llavero: nueva sesión.
subscribeDemoMode(() => {
  channelStore.leave();
  session = createSession();
  sessionListeners.forEach(listener => listener(session!));
});

export const channelStore = createChannelStore({
  mint: (guildId, channelId) => getSession().api('channel-session', { method: 'POST', body: { guildId, channelId } }),
});

export const { channelFetch, channelJson } = createChannelFetch({
  origin: ORIGIN,
  fetch: (input, init) => baseFetch()(input, init),
  getToken: options => channelStore.getToken(options),
  onAccessLost: status => channelStore.markAccessLost(status),
});
