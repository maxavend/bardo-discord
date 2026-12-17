// Personas y roles de Discord para Reuniones: mismo modelo que
// activity-app/src/planner/PlannerMemberPicker.jsx (que no se puede importar:
// trae componentes web). Directorio del canal + búsqueda en el servidor
// (/api/discord/members) + invitados guardados por canal. EQUIPO: planner.
import { useEffect, useRef, useState } from 'react';

import { channelFetch } from '@/core';

export const DISCORD_PALETTES = ['#5865F2', '#57F287', '#FEE75C', '#EB459E', '#00A8FC', '#ED4245', '#9B59B6', '#E67E22'];

export interface PlannerMember {
  id: string;
  type: 'user';
  username?: string;
  globalName: string;
  tag: string;
  avatar?: string | null;
  avatarColor?: string;
  roles?: string[];
  inCall?: boolean;
  isMe?: boolean;
}

export interface PlannerRole {
  id: string;
  type: 'role';
  name: string;
  tag: string;
  color: string;
  memberCount: number | null;
}

type Globals = Record<string, any>;
const g = globalThis as unknown as Globals;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Misma clave que la web: invitados por servidor, canal y persona. */
export function customParticipantsKey() {
  if (!g.__BARDO_PRODUCTION__) return 'bardo_discord_custom_participants';
  return `bardo_discord_custom_participants@${g.__BARDO_GUILD_ID__}:${g.__BARDO_CHANNEL_ID__}:${g.__BARDO_USER__?.id}`;
}

export function getSavedCustomParticipants(): PlannerMember[] {
  try {
    const raw = storage()?.getItem(customParticipantsKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(item => typeof item?.tag === 'string') : [];
  } catch {
    return [];
  }
}

export function saveCustomParticipant(item: PlannerMember) {
  try {
    const list = getSavedCustomParticipants();
    if (!list.some(existing => existing.tag.toLowerCase() === item.tag.toLowerCase())) {
      storage()?.setItem(customParticipantsKey(), JSON.stringify([...list, item]));
    }
  } catch {
    // Sin almacenamiento: el invitado vale solo para esta selección.
  }
}

/** Color de una persona o rol por nombre: el mismo nombre se ve igual en todas partes. */
export function memberColor(label = '') {
  return DISCORD_PALETTES[[...String(label)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % DISCORD_PALETTES.length];
}

/** Personas y roles del canal abierto (contexto del canal + yo + invitados). */
export function getAllDiscordEntities(): { members: PlannerMember[]; roles: PlannerRole[] } {
  const context = g.__bardoChannelContext || null;
  const custom = getSavedCustomParticipants();
  let members: PlannerMember[] = [];
  let roles: PlannerRole[] = [];

  if (context) {
    roles = (context.roles || []).map((role: any) => ({
      id: role.id,
      type: 'role' as const,
      name: role.name,
      tag: role.tag || `@${role.name}`,
      color: role.color || '#5865F2',
      memberCount: Number.isFinite(role.memberCount) ? role.memberCount : null,
    }));
    members = (context.members || []).map((member: any, index: number) => ({
      id: member.id,
      type: 'user' as const,
      username: member.username,
      globalName: member.globalName || member.username,
      tag: member.tag || `@${member.globalName || member.username}`,
      avatar: member.avatar,
      roles: member.roles || [],
      avatarColor: DISCORD_PALETTES[index % DISCORD_PALETTES.length],
    }));
  }

  const user = g.__BARDO_USER__;
  if (user && !members.some(member => member.id === user.id)) {
    members.unshift({
      id: user.id,
      type: 'user',
      username: user.username,
      globalName: user.global_name || user.username,
      tag: `@${user.global_name || user.username}`,
      avatar: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null,
      avatarColor: '#5865F2',
      isMe: true,
    });
  }

  custom.forEach(item => {
    if (!members.some(member => member.tag.toLowerCase() === item.tag.toLowerCase())) members.push(item);
  });
  return { members, roles };
}

/** El directorio completo del canal ya está cargado: se busca en local. */
export function hasCompleteDirectory() {
  return Boolean(g.__bardoChannelContext?.memberDirectory?.complete);
}

/** Una persona del directorio por nombre visible, @tag o usuario (sin mayúsculas). */
export function findMemberByName(name: string, members = getAllDiscordEntities().members): PlannerMember | null {
  const key = String(name || '').trim().replace(/^@/, '').toLowerCase();
  if (!key) return null;
  return members.find(member => [member.globalName, member.username, member.tag?.replace(/^@/, '')]
    .some(value => String(value || '').toLowerCase() === key)) || null;
}

/** «Ana, Pedro» ↔ lista: quienes facilitan. */
export function splitPeople(value = '') {
  return String(value || '').split(',').map(name => name.trim().replace(/^@/, '')).filter(Boolean);
}

/** Participantes de la reunión: «@Ana @Diseño» (o palabras sueltas). */
export function parseMentions(mentions = ''): string[] {
  if (!mentions) return [];
  const matches = mentions.match(/@[^@\n\r\t,]+/g);
  if (matches && matches.length > 0) return matches.map(match => match.trim()).filter(Boolean);
  return mentions.split(/\s+/).map(match => match.trim()).filter(Boolean);
}

/** Participantes o responsables de un bloque o tema: «Ana, Pedro y Sofía». */
export function splitPresenters(value = ''): string[] {
  return String(value || '')
    .split(/(?:,|\s+y\s+|\s+and\s+|\s*\+\s*)/i)
    .map(name => name.trim().replace(/^@/, ''))
    .filter(Boolean);
}

/** Persona cuyo nombre contiene (o es contenido por) el texto, como en la agenda web. */
export function looseMemberMatch(name: string, members: PlannerMember[]) {
  const key = name.toLowerCase();
  return members.find(member => member.globalName.toLowerCase().includes(key) || member.tag.toLowerCase().includes(key)) || null;
}

/** Claves de selección («@Nombre») de una lista de nombres. */
export function selectionKeys(names: string[], entities = getAllDiscordEntities()) {
  const all = [...entities.members, ...entities.roles];
  return new Set(names.map(tag => {
    const found = all.find(item => {
      const label = ((item as PlannerMember).globalName || (item as PlannerRole).name || '').toLowerCase();
      return item.tag.toLowerCase() === tag.toLowerCase() || `@${label}` === tag.toLowerCase() || label === tag.toLowerCase();
    });
    return found ? found.tag : tag.startsWith('@') ? tag : `@${tag}`;
  }));
}

/** Claves → nombres visibles («@Ana» → «Ana»), como guarda la web en bloques y temas. */
export function namesFromKeys(keys: string[], entities = getAllDiscordEntities()) {
  const all = [...entities.members, ...entities.roles];
  return keys.map(key => {
    const found = all.find(item => {
      const label = ((item as PlannerMember).globalName || (item as PlannerRole).name || '').toLowerCase();
      return item.tag.toLowerCase() === key.toLowerCase() || label === key.replace(/^@/, '').toLowerCase();
    });
    return found ? ((found as PlannerMember).globalName || (found as PlannerRole).name) : key.replace(/^@/, '');
  });
}

/** Alterna una clave en una selección múltiple (misma regla que SearchableParticipantMenu). */
export function toggleSelection(selected: Set<string>, tag: string): string[] {
  let clean = tag.trim();
  if (!clean.startsWith('@')) clean = `@${clean}`;
  const lower = clean.toLowerCase();
  const isSelected = [...selected].some(key => key.toLowerCase() === lower || `@${key.toLowerCase()}` === lower);
  const next = new Set([...selected].map(key => (key.startsWith('@') ? key : `@${key}`)));
  if (isSelected) {
    for (const key of [...next]) if (key.toLowerCase() === lower) next.delete(key);
  } else {
    next.add(clean);
  }
  return [...next];
}

/** Invitado nuevo (no está en Discord): se recuerda en este canal. */
export function createGuest(name: string): PlannerMember | null {
  const raw = name.trim().replace(/^@/, '');
  if (!raw) return null;
  return {
    id: `custom-${Date.now().toString(36)}`,
    type: 'user',
    globalName: raw,
    username: raw.toLowerCase().replace(/\s+/g, '.'),
    tag: `@${raw}`,
    avatarColor: memberColor(raw),
  };
}

export function roleHint(role: PlannerRole) {
  if (role.memberCount === null || role.memberCount === undefined) return role.tag;
  return role.memberCount === 1 ? '1 persona' : `${role.memberCount} personas`;
}

/** Ruta de búsqueda de personas del servidor (2 a 100 letras). */
export function memberSearchPath(search: string) {
  return `/api/discord/members?query=${encodeURIComponent(search)}`;
}

interface DirectoryResult {
  search: string;
  scope: string;
  members: PlannerMember[];
  error?: boolean;
  message?: string;
  truncated?: boolean;
}

/** Directorio de personas con búsqueda en Discord: misma lógica que useDiscordDirectory de la web. */
export function useDiscordDirectory(query: string, active = true) {
  const [result, setResult] = useState<DirectoryResult | null>(null);
  const [retry, setRetry] = useState(0);
  const retryAt = useRef(0);
  const search = query.trim().replace(/^@/, '');
  const production = Boolean(g.__BARDO_PRODUCTION__);
  const complete = hasCompleteDirectory();
  const scope = production ? `${g.__BARDO_GUILD_ID__}:${g.__BARDO_CHANNEL_ID__}:${g.__BARDO_USER__?.id}` : 'local';

  useEffect(() => {
    if (!production || complete || !active || search.length < 2 || search.length > 100) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await channelFetch(memberSearchPath(search), { signal: controller.signal, retry: false });
        const payload = await response.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!response.ok) {
          const wait = Math.max(Number(payload.retryAfterMs) || 0, Number(response.headers.get('Retry-After')) * 1000 || 0);
          retryAt.current = Date.now() + wait;
          setResult({
            search, scope, members: [], error: true,
            message: wait ? `Discord está ocupado. Inténtalo de nuevo en ${Math.ceil(wait / 1000)} segundos.` : (payload.message || 'No se pudo buscar en Discord. Inténtalo de nuevo o agrega a la persona como invitada.'),
          });
          return;
        }
        setResult({ ...payload, search, scope });
      } catch {
        if (!controller.signal.aborted) setResult({ search, scope, members: [], error: true, message: 'No se pudo conectar con Discord. Inténtalo de nuevo o agrega a la persona como invitada.' });
      }
    }, Math.max(300, retryAt.current - Date.now()));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [production, complete, active, search, scope, retry]);

  const entities = getAllDiscordEntities();
  const current = result?.search === search && result?.scope === scope ? result : null;
  const byId = new Map(entities.members.map(member => [member.id, member]));
  for (const [index, member] of (current?.members || []).entries()) {
    byId.set(member.id, { ...member, avatarColor: DISCORD_PALETTES[index % DISCORD_PALETTES.length], ...byId.get(member.id) });
  }
  const message = !production || complete ? '' : search.length < 2
    ? 'Escribe al menos 2 letras.'
    : search.length > 100 ? 'La búsqueda admite hasta 100 caracteres.'
      : !current ? 'Buscando en Discord…'
        : current.message || (current.truncated ? 'Hay más coincidencias. Escribe un nombre más completo.' : 'Puede que no todas tengan acceso a este canal.');
  return {
    roles: entities.roles,
    members: [...byId.values()],
    message,
    failed: Boolean(current?.error),
    retry: () => {
      setResult(null);
      setRetry(value => value + 1);
    },
  };
}
