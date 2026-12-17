// Canal abierto: token por canal (bardo_token de /api/app/channel-session, 24 h
// como máximo), contexto de Discord y canales recientes. Al cambiar de canal no
// hay recarga como en la web: leave() avisa a cada módulo (onLeaveChannel /
// evento bardo-channel-leave) para que vacíe su estado y no se mezclen canales.
import { useSyncExternalStore } from 'react';

import { docsScopeFor, setDocsStorageScope } from '@bardo/shared/docs-storage.js';
import { kv } from '@/storage/kv';
import { ApiError } from './errors';
import { bardoEvents } from './events';
import type { ApiResult, BardoUser } from './session';

/** Margen para renovar antes de que el servidor rechace el token. */
const TOKEN_MARGIN_MS = 60 * 1000;
const RECENT_KEY = 'bardo.web.channels.v1';
const MAX_RECENT = 5;
const WELCOME_KEY = 'bardo.mobile.welcome.v1';

export interface ChannelSession {
  guildId: string;
  channelId: string;
  token: string;
  /** ms epoch */
  expiresAt: number;
  user: BardoUser | null;
}

/** GET /api/discord/channel-context (production-bridge.js:263-272). */
export interface ChannelContext {
  guildId: string;
  channelId: string;
  guildName?: string | null;
  channelName?: string | null;
  guildIcon?: string | null;
  workspaceName?: string | null;
  members?: Array<Record<string, unknown>>;
  roles?: Array<Record<string, unknown>>;
  timeZone?: string | null;
  timeZoneSource?: string | null;
  /** list = directorio completo del canal; search = hay que buscar en Discord. */
  memberDirectory?: { mode: 'list' | 'search'; complete: boolean } | null;
  permissions?: { canView: boolean; canManage: boolean; isHost?: boolean; isOwner?: boolean } | null;
  [key: string]: unknown;
}

export interface ChannelState {
  session: ChannelSession | null;
  context: ChannelContext | null;
  /** 401/403 en una lectura del canal entero: el shell muestra el error. */
  accessLost: 401 | 403 | null;
}

type Mint = (guildId: string, channelId: string) => Promise<ApiResult<any>>;

export function createChannelStore({ mint, now = Date.now }: { mint: Mint; now?: () => number }) {
  let state: ChannelState = { session: null, context: null, accessLost: null };
  let reminting: Promise<string | null> | null = null;
  const listeners = new Set<() => void>();
  const leaveHooks = new Set<(previous: ChannelSession) => void>();

  const set = (patch: Partial<ChannelState>) => {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  };

  async function mintSession(guildId: string, channelId: string): Promise<ChannelSession> {
    const { status, body } = await mint(guildId, channelId);
    if (status < 200 || status >= 300 || !body?.bardo_token) {
      throw new ApiError(status, body, 'No pudimos abrir este canal. Inténtalo de nuevo.');
    }
    const expires = Date.parse(body.expires_at);
    return {
      guildId: String(body.guild_id || guildId),
      channelId: String(body.channel_id || channelId),
      token: String(body.bardo_token),
      expiresAt: Number.isNaN(expires) ? now() + 24 * 60 * 60 * 1000 : expires,
      user: body.user || null,
    };
  }

  const store = {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Abre (o cambia a) un canal. Lanza ApiError con status 400/401/403/429… */
    async open(guildId: string, channelId: string): Promise<ChannelSession> {
      const previous = state.session;
      const session = await mintSession(guildId, channelId);
      if (previous && (previous.channelId !== session.channelId || previous.guildId !== session.guildId || previous.user?.id !== session.user?.id)) {
        store.leave();
      }
      setDocsStorageScope(docsScopeFor(session.guildId, session.channelId, session.user?.id));
      set({ session, context: state.session?.channelId === session.channelId ? state.context : null, accessLost: null });
      return session;
    },

    /** Token del canal; renueva si vence o si `force` (tras un 401). Una sola renovación a la vez. */
    async getToken({ force = false }: { force?: boolean } = {}): Promise<string | null> {
      const current = state.session;
      if (!current) return null;
      if (!force && now() < current.expiresAt - TOKEN_MARGIN_MS) return current.token;
      reminting ||= (async () => {
        try {
          const next = await mintSession(current.guildId, current.channelId);
          if (state.session?.channelId === current.channelId) set({ session: next });
          return next.token;
        } catch (error) {
          if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
            set({ accessLost: error.status as 401 | 403 });
            bardoEvents.emit('bardo-channel-access-lost', error.status as 401 | 403);
            return null;
          }
          throw error;
        }
      })().finally(() => {
        reminting = null;
      });
      return reminting;
    },

    setContext(context: ChannelContext | null) {
      set({ context });
    },

    markAccessLost(status: 401 | 403) {
      if (state.accessLost === status) return;
      set({ accessLost: status });
      bardoEvents.emit('bardo-channel-access-lost', status);
    },

    /** Registra la limpieza de un módulo al dejar el canal. Devuelve la baja. */
    onLeave(hook: (previous: ChannelSession) => void) {
      leaveHooks.add(hook);
      return () => void leaveHooks.delete(hook);
    },

    leave() {
      const previous = state.session;
      if (!previous) return;
      for (const hook of [...leaveHooks]) {
        try {
          hook(previous);
        } catch (error) {
          if (__DEV__) console.warn('[channel] onLeave', error);
        }
      }
      bardoEvents.emit('bardo-channel-leave', { guildId: previous.guildId, channelId: previous.channelId });
      setDocsStorageScope(null);
      set({ session: null, context: null, accessLost: null });
    },
  };
  return store;
}

export type ChannelStore = ReturnType<typeof createChannelStore>;

export function useChannelState(store: ChannelStore): ChannelState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

// ---------------------------------------------------------------------------
// Canales recientes (misma clave y reglas que web/web-session.js:61-92).

export interface RecentChannel {
  guildId: string;
  channelId: string;
}

export function readRecentChannels(userId: string): RecentChannel[] {
  const saved = kv.getJSON<{ userId?: string; channels?: RecentChannel[] } | null>(RECENT_KEY, null);
  return saved?.userId === userId && Array.isArray(saved.channels)
    ? saved.channels.filter(item => typeof item?.guildId === 'string' && typeof item?.channelId === 'string').slice(0, MAX_RECENT)
    : [];
}

export function rememberChannel(userId: string, guildId: string, channelId: string) {
  const others = readRecentChannels(userId).filter(item => item.channelId !== channelId);
  kv.setJSON(RECENT_KEY, { userId, channels: [{ guildId, channelId }, ...others].slice(0, MAX_RECENT) });
}

export function forgetChannel(userId: string, channelId: string) {
  kv.setJSON(RECENT_KEY, { userId, channels: readRecentChannels(userId).filter(item => item.channelId !== channelId) });
}

/** La bienvenida se muestra una vez por persona y dispositivo. */
export function hasSeenWelcome(userId: string) {
  return kv.get(`${WELCOME_KEY}:${userId}`) === '1';
}

export function markWelcomeSeen(userId: string) {
  kv.set(`${WELCOME_KEY}:${userId}`, '1');
}
