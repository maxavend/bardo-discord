// Demo: OAuth de la app (/oauth/token, /oauth/revoke), /api/app/* y
// /api/discord/* (contexto del canal y directorio de personas).
// Rota el refresh y detecta repeticiones como el servidor real, para que la
// renovación de una sola vez (single-flight) se pueda probar.
import { parseQuery, splitUrl } from '@/core/query';
import { DAY, DEMO_GUILDS, DEMO_MEMBERS, DEMO_ROLES, DEMO_TIME_ZONE, DEMO_USER, demoChannel, demoGuild } from './seed';
import { fail, ok, route, type DemoRequest } from './router';

const ACCESS_TTL_S = 3600;

const state = {
  codes: new Set<string>(),
  access: new Set<string>(),
  refresh: new Map<string, { used: boolean }>(),
  channelTokens: new Map<string, { guildId: string; channelId: string; expiresAt: number }>(),
  revoked: false,
  counter: 0,
};

export function resetDemoAuth() {
  state.codes.clear();
  state.access.clear();
  state.refresh.clear();
  state.channelTokens.clear();
  state.revoked = false;
}

// Solo para el registro de Llavero de la demo. El servidor en memoria se
// pierde al cerrar iOS, pero un token ya rotado nunca se vuelve a habilitar.
export function restoreDemoSession(saved: { refreshToken: string; user: { id: string } | null }) {
  if (saved?.user?.id !== DEMO_USER.id || !/^demo_rt_[a-z0-9]+_[0-9]+$/.test(saved.refreshToken)) return;
  if (!state.revoked && !state.refresh.has(saved.refreshToken)) {
    state.refresh.set(saved.refreshToken, { used: false });
  }
}

const next = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${(state.counter += 1)}`;

function issueTokens() {
  const access = next('demo_at');
  const refresh = next('demo_rt');
  state.access.add(access);
  state.refresh.set(refresh, { used: false });
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: 'bardo:read bardo:write bardo:share bardo:app' };
}

/** Lo que hace la hoja de Discord en modo demo: aprueba al instante. */
export async function demoOpenAuthSession(url: string, redirectUri: string) {
  const { query } = splitUrl(url);
  const code = next('demo_code');
  state.codes.add(code);
  const origin = url.slice(0, url.indexOf('/oauth/authorize'));
  return { type: 'success' as const, url: `${redirectUri}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(query.state || '')}&iss=${encodeURIComponent(origin)}` };
}

function form(request: DemoRequest): Record<string, string> {
  return typeof request.body === 'string' ? parseQuery(request.body) : request.body || {};
}

route('POST', '/oauth/token', request => {
  const body = form(request);
  if (body.grant_type === 'authorization_code') {
    if (!state.codes.delete(body.code) || !body.code_verifier) return fail(400, 'invalid_grant', 'El código no es válido.');
    state.revoked = false;
    return ok(issueTokens());
  }
  if (body.grant_type === 'refresh_token') {
    const entry = state.refresh.get(body.refresh_token);
    if (!entry || state.revoked) return fail(400, 'invalid_grant', 'La sesión terminó.');
    if (entry.used) {
      // Repetición: igual que el servidor, revoca toda la autorización.
      state.revoked = true;
      return fail(400, 'invalid_grant', 'La sesión terminó.');
    }
    entry.used = true;
    return ok(issueTokens());
  }
  return fail(400, 'unsupported_grant_type', 'Tipo de autorización no soportado.');
});

route('POST', '/oauth/revoke', () => {
  state.revoked = true;
  state.access.clear();
  state.channelTokens.clear();
  return ok(null, 200);
});

export function requireApp(request: DemoRequest) {
  return request.token && state.access.has(request.token) && !state.revoked;
}

route('GET', '/api/app/version', () => ok({
  api: 1,
  minDesktopVersion: '0.1.0',
  latestDesktopVersion: null,
  minMobileVersion: '0.1.0',
  latestMobileVersion: null,
}));

route('GET', '/api/app/me', request => {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  return ok({ user: DEMO_USER, expiresAt: new Date(Date.now() + 90 * DAY).toISOString(), scopes: ['bardo:read', 'bardo:write', 'bardo:share', 'bardo:app'] });
});

route('GET', '/api/app/channels', request => {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  const guildId = request.query.guild_id;
  if (guildId !== undefined) {
    const guild = demoGuild(guildId);
    return ok({ guilds: guild ? [guild] : [], truncated: false, partial: false });
  }
  const directoryOnly = request.query.directory === '1';
  const recent = new Set((request.query.recent || '').split(',').filter(Boolean));
  const guilds = DEMO_GUILDS.map(guild => (directoryOnly && !recent.has(guild.id) ? { ...guild, channels: null } : demoGuild(guild.id)!));
  return ok({ guilds, truncated: false, partial: false });
});

route('POST', '/api/app/channel-session', request => {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  const { guildId, channelId } = request.body || {};
  const found = typeof channelId === 'string' ? demoChannel(channelId) : null;
  if (!found || found.guild.id !== guildId) return fail(400, 'invalid_channel', 'Ese canal no es válido. Elige otro.');
  const token = next(`demo_ch_${channelId}`);
  const expiresAt = Date.now() + DAY;
  state.channelTokens.set(token, { guildId, channelId, expiresAt });
  return ok({ bardo_token: token, expires_at: new Date(expiresAt).toISOString(), guild_id: guildId, channel_id: channelId, user: DEMO_USER });
});

/** Canal del token, o null si no es válido (las rutas de contenido responden 401). */
export function demoChannelFor(request: DemoRequest) {
  const entry = request.token ? state.channelTokens.get(request.token) : null;
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry;
}

export const unauthorized = () => fail(401, 'unauthorized', 'Tu sesión venció. Vuelve a entrar a Bardo.');

route('GET', '/api/discord/channel-context', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  const found = demoChannel(entry.channelId)!;
  return ok({
    guildId: found.guild.id,
    channelId: found.channel.id,
    guildName: found.guild.name,
    channelName: found.channel.name,
    guildIcon: found.guild.icon,
    memberDirectory: { mode: 'list', complete: true },
    members: DEMO_MEMBERS,
    roles: DEMO_ROLES,
    permissions: { canView: true, canManage: true, isHost: true, isOwner: false },
    workspaceName: demoWorkspaceName(found.channel.id),
    timeZone: DEMO_TIME_ZONE,
    timeZoneSource: 'server',
  });
});

route('GET', '/api/discord/members', request => {
  if (!demoChannelFor(request)) return unauthorized();
  const query = (request.query.query || '').trim().toLowerCase();
  if (query.length < 2 || query.length > 100) return fail(400, 'invalid_query', 'Escribe entre 2 y 100 caracteres para buscar por nombre o apodo.');
  const members = DEMO_MEMBERS.filter(member => [member.username, member.globalName, member.nick].some(name => name?.toLowerCase().includes(query)));
  return ok({ members, truncated: false, available: true });
});

// Nombre propio del espacio (Ajustes → Espacio). Lo comparte demo/settings.ts.
const workspaceNames = new Map<string, string>();
export function demoWorkspaceName(channelId: string) {
  return workspaceNames.get(channelId) || null;
}
export function setDemoWorkspaceName(channelId: string, name: string | null) {
  if (name) workspaceNames.set(channelId, name);
  else workspaceNames.delete(channelId);
}

// Herramientas MCP autorizadas por la cuenta (forma de /api/web/connections).
// Mismas rutas que /api/app/connections del Worker.
const connections = [
  { id: 'grant-codex-1a2b3c4d', clientName: 'Codex', firstParty: false, scopes: ['bardo:read', 'bardo:write'], createdAt: new Date(Date.now() - 12 * DAY).toISOString(), lastUsedAt: new Date(Date.now() - 2 * DAY).toISOString() },
  { id: 'grant-claude-9f8e7d6c', clientName: 'Claude Code', firstParty: false, scopes: ['bardo:read'], createdAt: new Date(Date.now() - 3 * DAY).toISOString(), lastUsedAt: null },
];

route('GET', '/api/app/connections', request => {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  return ok({ connections });
});

route('DELETE', '/api/app/connections/:id', request => {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  const index = connections.findIndex(item => item.id === request.params.id);
  if (index < 0) return fail(404, 'not_found', 'Esta conexión ya no existe.');
  connections.splice(index, 1);
  return ok({ ok: true });
});
