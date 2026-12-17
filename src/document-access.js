import {listDocumentChannelAccess, loadPersonalDocument, privateDocumentRole} from './db.js';
import {createDiscordPermissionChecker} from './discord-permissions.js';
import {privateSpaceId} from './private-access.js';

/**
 * Qué puede hacer la sesión con un documento:
 * - 'channel': está compartido en el canal de la sesión y la persona ve el canal.
 * - 'owner': documento personal propio o espacio privado que administra.
 * - 'editor' / 'viewer': permiso del espacio, del documento o del enlace personal.
 * - null: no puede abrirlo.
 * Un documento personal nunca se abre por canal, aunque alguien comparta su id.
 */
export async function documentAccessForSession(env, session, documentId) {
  if (!env?.DB || !session?.guildId || !session?.userId || !documentId) return null;

  const personal = await loadPersonalDocument(env.DB, documentId);
  if (personal) {
    if (personal.ownerId === String(session.userId)) return {role: 'owner', personal};
    if (personal.archived) return null;
    if (personal.linkAccess === 'edit') return {role: 'editor', personal};
    if (personal.linkAccess === 'read') return {role: 'viewer', personal};
    return null;
  }

  if (!session.channelId) return null;
  // Un enlace de descarga firmado trae los identificadores originales, no el
  // rol de entonces: al descargar también se comprueba el acceso vigente.
  const spaceId = session.privateSpace?.id || privateSpaceId(session);
  if (spaceId) {
    const role = spaceId === 'personal' ? null : await privateDocumentRole(env.DB, spaceId, session.userId, documentId);
    return role ? {role, personal: null} : null;
  }
  const channelIds = await listDocumentChannelAccess(env.DB, documentId, session.guildId);
  if (!channelIds.includes(session.channelId)) return null;

  const checker = createDiscordPermissionChecker(env, session.guildId, session.userId);
  return (await checker.canViewChannel(session.channelId)) ? {role: 'channel', personal: null} : null;
}

export async function documentRoleForSession(env, session, documentId) {
  return (await documentAccessForSession(env, session, documentId))?.role || null;
}

/** Puede cambiar el contenido (todos menos quien solo lee). */
export const roleCanWrite = role => role === 'channel' || role === 'owner' || role === 'editor';

export async function sessionCanAccessDocument(env, session, documentId) {
  return Boolean(await documentRoleForSession(env, session, documentId));
}

export async function filterDocumentsBySessionAccess(env, session, documents) {
  if (!session?.channelId || !Array.isArray(documents) || !documents.length) return [];
  const checker = createDiscordPermissionChecker(env, session.guildId, session.userId);
  // Every candidate is checked against the same current Discord channel. Do
  // the remote permission lookup once, then apply the local ACL in memory.
  if (!(await checker.canViewChannel(session.channelId))) return [];
  return documents.filter(document => (document.accessChannels || []).includes(session.channelId));
}
