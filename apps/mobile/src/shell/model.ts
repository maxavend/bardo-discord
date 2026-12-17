// Lógica pura del shell (sin React Native ni UI): la usan las pantallas y las
// pruebas. Copia el comportamiento de la web en cada función.
import type { AppConnection, AppGuild, ChannelContentPayload, ChannelContext } from '@/core';

// ---------------------------------------------------------------------------
// Enlaces al abrir Bardo (?guild=&channel=&document=).

export interface LaunchRequest {
  guildId: string;
  channelId: string;
  target: string | null;
}

/** Lee guild/channel/document de los parámetros de la ruta raíz. */
export function launchRequestFromParams(params: Record<string, string | string[] | undefined>): LaunchRequest | null {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || '';
  const guildId = one(params.guild).trim();
  const channelId = one(params.channel).trim();
  if (!/^\d{1,25}$/.test(guildId) || !/^\d{1,25}$/.test(channelId)) return null;
  const target = one(params.document).trim();
  return { guildId, channelId, target: target && target.length <= 200 ? target : null };
}

export type LaunchNotice =
  | { kind: 'denied'; target: 'doc' | 'meeting' | 'task' }
  | { kind: 'archived'; id: string; title: string | null }
  | { kind: 'missing'; id: string };

const DENIED_NOUNS = { doc: 'este documento', meeting: 'esta reunión', task: 'esta tarea' } as const;

/** Textos de LaunchNoticeDialog (App.jsx). */
export function launchNoticeCopy(notice: LaunchNotice) {
  if (notice.kind === 'denied') {
    return {
      title: `No tienes acceso a ${DENIED_NOUNS[notice.target] || 'este enlace'}`,
      description: 'Bardo solo te muestra lo que puedes ver en Discord. Pídele a quien te envió el enlace que te dé acceso.',
    };
  }
  if (notice.kind === 'archived') {
    return { title: 'Este documento fue archivado', description: `«${notice.title || 'Sin título'}» está en Archivados.` };
  }
  return { title: 'Este documento ya no existe', description: 'Puede que lo hayan eliminado o que no esté compartido en este canal.' };
}

// ---------------------------------------------------------------------------
// Compartir (share-link.js).

export type ShareKind = 'doc' | 'meeting' | 'task';
const MAX_TITLE = 80;

export const SHARE_TARGETS: Record<ShareKind, (id: string) => string> = {
  doc: id => id,
  meeting: id => `planner-session:${id}`,
  task: id => `kanban-card:${id}`,
};

export const SHARE_MESSAGES: Record<ShareKind, (title: string) => string> = {
  doc: title => `Te comparto el documento «${title}» en Bardo.`,
  meeting: title => `Te comparto la reunión «${title}» en Bardo.`,
  task: title => `Te comparto la tarea «${title}» en Bardo.`,
};

export function shortTitle(title: string | null | undefined) {
  const clean = String(title || '').replace(/\s+/g, ' ').trim() || 'Sin título';
  return clean.length > MAX_TITLE ? `${clean.slice(0, MAX_TITLE - 1).trimEnd()}…` : clean;
}

// ---------------------------------------------------------------------------
// Espacio y perfil (workspace.js, UserMenu.jsx).

export interface WorkspaceInfo {
  customName: string | null;
  channelName: string | null;
  guildName: string | null;
  guildIcon: string | null;
  displayName: string;
  /** «#canal en Servidor» con nombre propio; si no, el servidor. */
  where: string | null;
}

export function workspaceInfo(context: ChannelContext | null): WorkspaceInfo {
  const customName = (context?.workspaceName as string | null | undefined) || null;
  const channelName = context?.channelName || null;
  const guildName = context?.guildName || null;
  const guildIcon = context?.guildId && context.guildIcon ? `https://cdn.discordapp.com/icons/${context.guildId}/${context.guildIcon}.png?size=64` : null;
  const where = customName && channelName ? `#${channelName}${guildName ? ` en ${guildName}` : ''}` : guildName;
  return { customName, channelName, guildName, guildIcon, displayName: customName || (channelName ? `#${channelName}` : 'Bardo'), where };
}

export interface Profile {
  name: string;
  username: string | null;
  avatar: string | null;
  role: { name: string; color: string | null } | null;
}

/** Tu nombre y avatar en este servidor y tu rol más alto, sin @everyone (readProfile). */
export function readProfile(user: { id: string; username: string; global_name?: string | null; avatar?: string | null } | null, context: ChannelContext | null): Profile | null {
  if (!user?.id) return null;
  const member = (context?.members || []).find(item => String(item.id) === String(user.id)) as { globalName?: string; avatar?: string | null; roles?: string[] } | undefined;
  const memberRoles = new Set((member?.roles || []).map(String));
  const role = (context?.roles || []).find(item => memberRoles.has(String(item.id)) && item.name !== '@everyone') as { name: string; color?: string | null } | undefined;
  const name = member?.globalName || user.global_name || user.username || 'Tú';
  return {
    name,
    username: user.username && user.username !== name ? user.username : null,
    avatar: member?.avatar || (user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null),
    role: role ? { name: role.name, color: role.color || null } : null,
  };
}

// ---------------------------------------------------------------------------
// Selector de servidores y canales (WebGate.jsx, ServerChannels.jsx).

export type GuildChannel = NonNullable<AppGuild['channels']>[number];
export type ChannelSummary = ChannelContentPayload['channels'][number];

const COUNTS: Array<['documents' | 'meetings' | 'tasks', string, string]> = [['documents', 'documento', 'documentos'], ['meetings', 'reunión', 'reuniones'], ['tasks', 'tarea', 'tareas']];
const dateFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

export const SESSION_EXPIRED_MESSAGE = 'Tu sesión venció. Vuelve a entrar para ver tus servidores.';
export const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es');
export const hasContent = (summary: ChannelSummary) => COUNTS.some(([key]) => Number(summary[key]) > 0);

export function summaryCounts(summary: ChannelSummary) {
  return COUNTS.filter(([key]) => Number(summary[key]) > 0).map(([key, singular, plural]) => `${summary[key]} ${summary[key] === 1 ? singular : plural}`);
}

export function updatedLabel(updatedAt: number | null) {
  return updatedAt ? `Actualizado el ${dateFormat.format(updatedAt)}` : null;
}

const hasNameAndId = (item: unknown): item is { id: string; name: string } =>
  typeof (item as { id?: unknown })?.id === 'string' && typeof (item as { name?: unknown })?.name === 'string';

export function usableGuild(guild: unknown): guild is AppGuild {
  const channels = (guild as AppGuild)?.channels;
  return hasNameAndId(guild) && (channels === null || (Array.isArray(channels) && channels.every(channel =>
    hasNameAndId(channel) && (channel.category == null || typeof channel.category === 'string'))));
}

/** Valida channel-content como la web (contadores enteros y fechas en ms). */
export function validChannelContent(payload: unknown, guildId: string): payload is ChannelContentPayload {
  const value = payload as ChannelContentPayload | null;
  return Boolean(value && value.guildId === guildId && Array.isArray(value.channels) && value.channels.every(item => typeof item?.id === 'string'
    && COUNTS.every(([key]) => Number.isSafeInteger(item[key]) && item[key] >= 0)
    && (item.updatedAt === null || (Number.isSafeInteger(item.updatedAt) && item.updatedAt > 0 && item.updatedAt <= 8640000000000000))));
}

/** Con contenido (más reciente primero), sin contenido y sin consultar. */
export function splitChannels(channels: GuildChannel[], data: Map<string, ChannelSummary> | null) {
  const populated = channels.filter(channel => data?.has(channel.id) && hasContent(data.get(channel.id)!))
    .sort((a, b) => (data!.get(b.id)!.updatedAt || 0) - (data!.get(a.id)!.updatedAt || 0));
  const empty = channels.filter(channel => data?.has(channel.id) && !hasContent(data.get(channel.id)!));
  const unknown = channels.filter(channel => !data?.has(channel.id));
  return { populated, empty, unknown };
}

/** Agrupa por categoría de Discord («Canales» si no tiene). */
export function byCategory(channels: GuildChannel[]) {
  const categories = new Map<string, GuildChannel[]>();
  for (const channel of channels) {
    const name = channel.category || 'Canales';
    categories.set(name, [...(categories.get(name) || []), channel]);
  }
  return [...categories.entries()];
}

// ---------------------------------------------------------------------------
// Conexiones de IA (WebConnectionsDialog.jsx).

export const SCOPE_LABELS: Record<string, string> = {
  'bardo:read': 'Leer',
  'bardo:write': 'Crear y editar',
  'bardo:share': 'Publicar y borrar',
  'bardo:app': 'Acceso desde la app de escritorio',
};

const connectionDateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });
export function formatConnectionDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : connectionDateFormat.format(date);
}

/** Si un cliente tiene varias autorizaciones, distingue sus filas (connectionDetails). */
export function connectionDetails(connections: AppConnection[]) {
  const names = new Map<string, number>();
  const dates = new Map<string, number>();
  const rows = connections.map(connection => {
    const created = formatConnectionDate(connection.createdAt);
    const key = JSON.stringify([connection.clientName, created]);
    names.set(connection.clientName, (names.get(connection.clientName) || 0) + 1);
    dates.set(key, (dates.get(key) || 0) + 1);
    return { connection, created, key };
  });
  return rows.map(({ connection, created, key }) => {
    const duplicate = (names.get(connection.clientName) || 0) > 1;
    const reference = duplicate && (!created || (dates.get(key) || 0) > 1) ? connection.id.slice(-8) : null;
    return { connection, created, reference, detail: duplicate ? [created, reference].filter(Boolean).join(' · ') : '' };
  });
}

// ---------------------------------------------------------------------------
// Personas: selección de menciones (SearchableParticipantMenu).

/** ¿La clave elegida («@Ana», «Ana») corresponde a esta persona o rol? */
export function keyMatches(key: string, entity: { tag: string; globalName?: string; name?: string }) {
  const k = key.toLowerCase();
  const label = (entity.globalName || entity.name || '').toLowerCase();
  return k === entity.tag.toLowerCase() || k === `@${label}` || k === label;
}

/** Agrega o quita una mención de la selección, sin duplicar «Ana» y «@Ana». */
export function toggleMention(selected: Iterable<string>, tag: string) {
  const clean = tag.trim().startsWith('@') ? tag.trim() : `@${tag.trim()}`;
  const keys = [...selected].map(key => (key.startsWith('@') ? key : `@${key}`));
  const lower = clean.toLowerCase();
  const exists = keys.some(key => key.toLowerCase() === lower);
  return exists ? keys.filter(key => key.toLowerCase() !== lower) : [...keys, clean];
}
