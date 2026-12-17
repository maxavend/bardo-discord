// Cliente de /api/app/* (antes de entrar a un canal) con el contrato de
// activity-app/src/desktop/desktop-bridge.js: gateFetch devuelve un Response,
// así WebGate y ServerChannels se portan con la misma lógica.
import { ORIGIN } from './config';
import { jsonResponse } from './http';
import { getSession } from './instance';
import type { BardoUser } from './session';

export interface AppGuild {
  id: string;
  name: string;
  icon: string | null;
  channels: Array<{ id: string; name: string; type: number; category: string | null }> | null;
}

export interface ChannelsPayload {
  guilds: AppGuild[];
  truncated?: boolean;
  partial?: boolean;
}

export interface ChannelContentPayload {
  guildId: string;
  /** updatedAt: milisegundos (web-channel-content.js) o null. */
  channels: Array<{ id: string; documents: number; meetings: number; tasks: number; updatedAt: number | null }>;
}

export interface ChannelSessionPayload {
  bardo_token: string;
  expires_at: string;
  guild_id: string;
  channel_id: string;
  user: BardoUser;
}

export interface VersionPayload {
  api: number;
  minDesktopVersion?: string;
  latestDesktopVersion?: string | null;
  minMobileVersion?: string;
  latestMobileVersion?: string | null;
}

function abortError() {
  const error = new Error('La solicitud se canceló.');
  error.name = 'AbortError';
  return error;
}

/**
 * gateFetch('session' | 'me' | 'channels' | 'channel-content' | 'channel-session', …)
 * Sin conexión lanza TypeError, como un fetch fallido en el navegador.
 */
export async function gateFetch(path: string, { method = 'GET', query = null, body, signal }: {
  method?: string;
  query?: Record<string, string> | null;
  body?: unknown;
  signal?: AbortSignal;
} = {}): Promise<Response> {
  if (signal?.aborted) throw abortError();
  const session = getSession();
  const call = path === 'session'
    ? session.load().then(user => (session.signedIn && user
      ? { status: 200, body: { user } }
      : { status: 401, body: { error: 'auth_required' } }))
    : session.api(path, { method, query, body, signal });
  const aborted = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(abortError()), { once: true }));
  let result: { status: number; body: unknown };
  try {
    result = await Promise.race([call, aborted]);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new TypeError((error as Error)?.message || 'No pudimos conectar con Bardo.');
  }
  return jsonResponse(result.body, result.status);
}

export const appApi = {
  me: () => getSession().api<{ user: BardoUser; expiresAt: string; scopes: string[] }>('me'),
  channels: (query: { directory?: boolean; recent?: string[]; guildId?: string } = {}) =>
    getSession().api<ChannelsPayload>('channels', {
      query: {
        guild_id: query.guildId,
        directory: query.directory ? '1' : undefined,
        recent: query.recent?.length ? query.recent.join(',') : undefined,
      },
    }),
  channelContent: (guildId: string) => getSession().api<ChannelContentPayload>('channel-content', { query: { guild_id: guildId } }),
  channelSession: (guildId: string, channelId: string) =>
    getSession().api<ChannelSessionPayload>('channel-session', { method: 'POST', body: { guildId, channelId } }),
  version: () => getSession().version() as Promise<VersionPayload | null>,
  /** Herramientas MCP autorizadas por la cuenta (/api/app/connections; ver ConnectionsPayload). */
  connections: () => getSession().api<ConnectionsPayload>('connections'),
  revokeConnection: (id: string) => getSession().api<{ ok: boolean }>(`connections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export interface AppConnection {
  id: string;
  clientName: string;
  firstParty?: boolean;
  scopes: string[];
  createdAt: string | null;
  lastUsedAt: string | null;
}

export interface ConnectionsPayload {
  connections: AppConnection[];
}

/** Ícono de servidor de Discord (workspace.js), o null. */
export function guildIconUrl(guildId: string, icon: string | null | undefined, size = 64) {
  return icon ? `https://cdn.discordapp.com/icons/${guildId}/${icon}.png?size=${size}` : null;
}

/** Avatar de Discord, o null para usar iniciales. */
export function userAvatarUrl(user: Pick<BardoUser, 'id' | 'avatar'> | null | undefined, size = 64) {
  return user?.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${size}` : null;
}

/** Dirección web de un canal (web/web-session.js webChannelUrl) para compartir. */
export function webChannelUrl(guildId: string, channelId: string, target: string | null = null) {
  const params = [`guild=${encodeURIComponent(guildId)}`, `channel=${encodeURIComponent(channelId)}`];
  if (target) params.push(`document=${encodeURIComponent(target)}`);
  return `${ORIGIN}/?${params.join('&')}`;
}
