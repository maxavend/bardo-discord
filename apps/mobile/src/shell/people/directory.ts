// Directorio de personas y roles de Discord para los selectores (la parte pura
// de planner/PlannerMemberPicker.jsx de la web). Lo usan Reuniones y Tareas:
// contexto del canal + participantes en vivo + la persona + invitados propios
// (guardados por servidor, canal y persona, con la misma clave de la web).
import { channelStore, userAvatarUrl, type ChannelContext, type BardoUser } from '@/core';
import { bardoEvents } from '@/core/events';
import { kv } from '@/storage/kv';

export const DISCORD_PALETTES = ['#5865F2', '#57F287', '#FEE75C', '#EB459E', '#00A8FC', '#ED4245', '#9B59B6', '#E67E22'];

export interface DirectoryMember {
  id: string;
  type: 'user';
  username: string;
  globalName: string;
  tag: string;
  avatar?: string | null;
  roles?: string[];
  avatarColor?: string;
  inCall?: boolean;
  isMe?: boolean;
}

export interface DirectoryRole {
  id: string;
  type: 'role';
  name: string;
  tag: string;
  color: string;
  memberCount: number | null;
}

export interface LiveParticipant {
  id: string;
  username?: string;
  globalName?: string;
  avatar?: string | null;
  avatarColor?: string;
}

// ---------------------------------------------------------------------------
// Participantes en vivo (window.__bardoLiveParticipants): los publica Reuniones
// o Voz mientras hay una sesión en curso.

let liveParticipants: LiveParticipant[] = [];

export function setLiveParticipants(list: LiveParticipant[]) {
  liveParticipants = Array.isArray(list) ? list : [];
  bardoEvents.emit('bardo-participants-change', liveParticipants);
}

export function getLiveParticipants() {
  return liveParticipants;
}

channelStore.onLeave(() => {
  liveParticipants = [];
});

// ---------------------------------------------------------------------------
// Invitados propios.

function customParticipantsKey() {
  const { session } = channelStore.getState();
  if (!session) return 'bardo_discord_custom_participants';
  return `bardo_discord_custom_participants@${session.guildId}:${session.channelId}:${session.user?.id}`;
}

export function getSavedCustomParticipants(): DirectoryMember[] {
  const parsed = kv.getJSON<unknown>(customParticipantsKey(), []);
  return Array.isArray(parsed) ? parsed.filter((item): item is DirectoryMember => typeof (item as DirectoryMember)?.tag === 'string') : [];
}

export function saveCustomParticipant(item: DirectoryMember) {
  const list = getSavedCustomParticipants();
  if (list.some(existing => existing.tag.toLowerCase() === item.tag.toLowerCase())) return;
  kv.setJSON(customParticipantsKey(), [...list, item]);
  bardoEvents.emit('bardo-participants-change', null);
}

/** Color de una persona o rol por su nombre: el mismo nombre se ve igual en todas partes. */
export function memberColor(label = '') {
  return DISCORD_PALETTES[[...String(label)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % DISCORD_PALETTES.length];
}

/** Invitado nuevo con el formato de la web. */
export function guestParticipant(name: string): DirectoryMember | null {
  const rawName = name.trim().replace(/^@/, '');
  if (!rawName) return null;
  return {
    id: `custom-${Date.now().toString(36)}`,
    type: 'user',
    globalName: rawName,
    username: rawName.toLowerCase().replace(/\s+/g, '.'),
    tag: `@${rawName}`,
    avatarColor: DISCORD_PALETTES[Math.abs(rawName.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0)) % DISCORD_PALETTES.length],
  };
}

export interface DirectorySources {
  context?: ChannelContext | null;
  user?: BardoUser | null;
  live?: LiveParticipant[];
  custom?: DirectoryMember[];
}

/** Personas y roles conocidos ahora (getAllDiscordEntities de la web). */
export function getAllDiscordEntities({
  context = channelStore.getState().context,
  user = channelStore.getState().session?.user ?? null,
  live = liveParticipants,
  custom = getSavedCustomParticipants(),
}: DirectorySources = {}): { members: DirectoryMember[]; roles: DirectoryRole[] } {
  let members: DirectoryMember[] = [];
  let roles: DirectoryRole[] = [];

  if (context) {
    roles = (context.roles || []).map(raw => {
      const r = raw as Record<string, any>;
      return {
        id: String(r.id),
        type: 'role',
        name: String(r.name ?? ''),
        tag: r.tag || `@${r.name}`,
        color: r.color || '#5865F2',
        memberCount: Number.isFinite(r.memberCount) ? r.memberCount : null,
      };
    });
    members = (context.members || []).map((raw, idx) => {
      const m = raw as Record<string, any>;
      return {
        id: String(m.id),
        type: 'user',
        username: m.username,
        globalName: m.globalName || m.username,
        tag: m.tag || `@${m.globalName || m.username}`,
        avatar: m.avatar ?? null,
        roles: (m.roles || []).map(String),
        avatarColor: DISCORD_PALETTES[idx % DISCORD_PALETTES.length],
      };
    });
  }

  live.forEach((p, idx) => {
    const existing = members.find(m => m.id === p.id || (p.username && m.username === p.username));
    if (existing) {
      existing.inCall = true;
      if (p.globalName) existing.globalName = p.globalName;
      if (p.avatar) existing.avatar = p.avatar;
    } else {
      const name = p.globalName || p.username || 'Miembro';
      members.unshift({
        id: p.id,
        type: 'user',
        username: p.username || name,
        globalName: name,
        tag: `@${name}`,
        avatar: p.avatar ?? null,
        avatarColor: p.avatarColor || DISCORD_PALETTES[idx % DISCORD_PALETTES.length],
        inCall: true,
      });
    }
  });

  if (user && !members.some(m => m.id === user.id)) {
    const name = user.global_name || user.username;
    members.unshift({
      id: user.id,
      type: 'user',
      username: user.username,
      globalName: name,
      tag: `@${name}`,
      avatar: userAvatarUrl(user),
      avatarColor: '#5865F2',
      isMe: true,
    });
  }

  custom.forEach(c => {
    if (!members.some(m => m.tag.toLowerCase() === c.tag.toLowerCase())) members.push(c);
  });

  return { members, roles };
}

/** El canal trae su lista completa: se busca localmente, sin ir a Discord. */
export function hasCompleteDirectory(context: ChannelContext | null = channelStore.getState().context) {
  return Boolean(context?.memberDirectory?.complete);
}

/** Una persona por nombre visible, @tag o usuario (sin distinguir mayúsculas). */
export function findMemberByName(name: string | null | undefined, members: DirectoryMember[] = getAllDiscordEntities().members) {
  const key = String(name || '').trim().replace(/^@/, '').toLowerCase();
  if (!key) return null;
  return members.find(member => [member.globalName, member.username, member.tag?.replace(/^@/, '')]
    .some(value => String(value || '').toLowerCase() === key)) || null;
}

/** «Ana, Pedro» ↔ lista; para quien facilita una reunión. */
export function splitPeople(value = '') {
  return String(value || '').split(',').map(name => name.trim().replace(/^@/, '')).filter(Boolean);
}

/** «@Ana @Equipo de diseño» → ['@Ana', '@Equipo de diseño']. */
export function parseMentionsToArray(mentions: string | null | undefined) {
  if (!mentions) return [];
  const matches = mentions.match(/@[^@\n\r\t,]+/g);
  if (matches && matches.length > 0) return matches.map(m => m.trim()).filter(Boolean);
  return mentions.split(/\s+/).map(m => m.trim()).filter(Boolean);
}

export function roleHint(role: DirectoryRole) {
  if (role.memberCount === null || role.memberCount === undefined) return role.tag;
  return role.memberCount === 1 ? '1 persona' : `${role.memberCount} personas`;
}

/** ¿El texto ya coincide con alguien o con un rol? (para ofrecer «Agregar como invitado»). */
export function hasExactMatch(query: string, members: DirectoryMember[], roles: DirectoryRole[]) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [...roles, ...members].some(entity => entity.tag.toLowerCase() === `@${q}`
    || entity.tag.toLowerCase() === q
    || ((entity as DirectoryMember).globalName || (entity as DirectoryRole).name || '').toLowerCase() === q);
}
