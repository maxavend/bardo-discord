import { requireDocsSession } from './discord-auth.js';
import {decodeHistoryCursor, encodeHistoryCursor} from './history-cursor.js';
import { documentAccessForSession, documentRoleForSession, roleCanWrite, sessionCanAccessDocument } from './document-access.js';
import { BARDO_OPEN_PREFIX, normalizeDocumentId } from './document-id.js';
import { buildDocumentPayload, EDIT_DOC_TARGET_PREFIX } from './components.js';
import { extractDocumentTitle, paginateMarkdown } from './pagination.js';
import {
  adoptLegacyDocumentsForGuild,
  archiveDocument,
  restoreDocument,
  deleteDocumentPermanently,
  cacheNormalizedDocument,
  documentExists,
  grantDocumentChannelAccessStatement,
  grantDocumentGuildAccessStatement,
  hasAnyDocumentGuildAccess,
  insertDocumentStatement,
  insertPersonalDocumentStatement,
  insertSpaceDocumentStatement,
  isUniqueConstraintError,
  listDocumentChannelAccess,
  countDocumentScope,
  listDocumentScope,
  listPersonalDocuments,
  loadDocument,
  loadPersonalDocument,
  movePersonalDocumentToChannel,
  movePersonalDocumentToSpace,
  PERSONAL_LINK_ACCESS,
  recordPersonalDocumentVisit,
  setPersonalDocumentLinkAccess,
  loadDocumentSource,
  loadPlannerSession,
  loadPlannerSessionOwner,
  loadRecentDocsLaunchIntent,
  deleteDocsLaunchIntent,
  LAUNCH_TARGET_PREFIX,
  updateDocumentContent,
} from './db.js';
import {
  createDiscordPermissionChecker,
  discordUnavailableResponse,
  isDiscordUnavailableError,
} from './discord-permissions.js';
import { createExportToken, exportLinksConfigured, normalizeExportFormat } from './export-token.js';
import { canEditPrivateSpace } from './private-members.js';
import { identifySpace } from './private-access.js';
import { loadKanbanCardScope } from './kanban-db.js';

const DOCS_API_PREFIX = '/api/docs';
export const MAX_DOCUMENT_BYTES = 1_800_000;
const encoder = new TextEncoder();

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function apiError(status, error, message, extra = {}) {
  return json({ error, ...(message ? { message } : {}), ...extra }, status);
}

const methodNotAllowed = () => apiError(405, 'method_not_allowed', 'Esta acción no está disponible.');

/**
 * `access` (opcional) describe el espacio: sin él, el documento es del canal.
 * Para los personales: `role` ('owner', 'editor', 'viewer') y el enlace.
 */
export function serialize(document, access = null) {
  const personal = access?.personal || document.personal || null;
  return {
    id: document.id,
    space: personal ? 'personal' : 'channel',
    role: access?.role || document.role || (personal ? null : 'channel'),
    linkAccess: personal ? personal.linkAccess : null,
    ownerId: personal ? personal.ownerId : null,
    title: document.title || 'Sin título',
    description: document.description || '',
    markdown: document.originalMarkdown || '',
    sourceName: document.sourceName || null,
    sourceType: document.sourceType || 'markdown',
    sourceMime: document.sourceMime || null,
    importStatus: document.importStatus || 'ready',
    hasSource: Boolean(document.hasSource),
    createdAt: document.createdAt,
    updatedAt: document.updatedAt || document.createdAt,
    archivedAt: document.archivedAt || null,
    archived: Boolean(document.archivedAt),
    createdBy: document.createdBy || null,
    createdByName: document.createdByName || null,
    updatedByName: document.updatedByName || null,
  };
}

function sessionDisplayName(session) {
  return String(session?.username || '').trim() || 'Usuario de Bardo';
}

function launchDocumentId(request) {
  const customId = request.headers.get('x-bardo-custom-id')?.trim() || '';
  if (!customId.startsWith(BARDO_OPEN_PREFIX)) return null;
  return normalizeDocumentId(customId);
}

/**
 * A new `updatedAt` that is strictly later than the stored one, so the next
 * optimistic-concurrency check can never confuse two consecutive saves made in
 * the same millisecond.
 */
function nextUpdatedAt(previous) {
  const now = Date.now();
  const previousMs = Date.parse(previous || '') || 0;
  return new Date(Math.max(now, previousMs + 1)).toISOString();
}

function normalizeEditorPayload(payload, existing = null) {
  const title = String(payload?.title ?? existing?.title ?? 'Sin título').trim().slice(0, 200) || 'Sin título';
  const description = String(payload?.description ?? existing?.description ?? '').trim().slice(0, 1000);
  const markdown = String(payload?.markdown ?? existing?.originalMarkdown ?? '').trim();

  if (!markdown) return { error: 'content_required', message: 'El contenido del documento es obligatorio.', status: 400 };
  if (encoder.encode(markdown).byteLength > MAX_DOCUMENT_BYTES) {
    return { error: 'too_large', message: 'El documento supera el máximo de 1,8 MB de texto. Divídelo en documentos más cortos.', status: 413 };
  }

  const extracted = extractDocumentTitle(markdown, title);
  const pages = paginateMarkdown(extracted.body || markdown).slice(0, 1);

  return {
    title,
    description,
    originalMarkdown: markdown,
    pages: pages.length ? pages : [markdown.slice(0, 3500)],
  };
}

function parsePath(pathname) {
  if (pathname === DOCS_API_PREFIX || pathname === `${DOCS_API_PREFIX}/`) return { collection: true };
  if (!pathname.startsWith(`${DOCS_API_PREFIX}/`)) return null;

  const rest = pathname.slice(DOCS_API_PREFIX.length + 1);
  const [encodedId, action, extra] = rest.split('/');
  if (!encodedId || extra) return null;
  if (action && !['source', 'normalize', 'message', 'restore', 'permanent', 'export-link', 'sharing', 'move'].includes(action)) return null;

  try {
    const id = normalizeDocumentId(decodeURIComponent(encodedId));
    return id ? { collection: false, id, action: action || null } : null;
  } catch {
    return null;
  }
}

async function readJson(request) {
  try {
    return { payload: await request.json() };
  } catch {
    return { error: apiError(400, 'invalid_json', 'No pudimos leer la solicitud. Inténtalo de nuevo.') };
  }
}

async function soleAuthenticatedGuild(env) {
  try {
    const row = await env.DB
      .prepare('SELECT COUNT(DISTINCT guild_id) AS guild_count, MIN(guild_id) AS guild_id FROM docs_sessions')
      .first();
    return Number(row?.guild_count || 0) === 1 ? row.guild_id || null : null;
  } catch {
    return null;
  }
}

// Once any document has a guild ACL the legacy adoption can never apply again,
// so remember it per database binding and stop probing on every request.
const legacyAdoptionSettled = new WeakSet();

async function adoptLegacyLibraryIfSafe(env, session) {
  if (!env.DB || !session?.guildId || legacyAdoptionSettled.has(env.DB)) return false;

  try {
    if (await hasAnyDocumentGuildAccess(env.DB)) {
      legacyAdoptionSettled.add(env.DB);
      return false;
    }

    const onlyGuild = await soleAuthenticatedGuild(env);
    if (!onlyGuild || onlyGuild !== session.guildId) return false;

    await adoptLegacyDocumentsForGuild(env.DB, session.guildId, session.userId || null);
    legacyAdoptionSettled.add(env.DB);
    return true;
  } catch {
    return false;
  }
}

function roleFromPersonal(personal, session) {
  if (!personal) return 'channel';
  if (personal.ownerId === String(session.userId)) return 'owner';
  return personal.linkAccess === 'edit' ? 'editor' : 'viewer';
}

/**
 * `write`: además de abrirlo, puede cambiarlo. `owner`: solo quien es dueño de
 * un documento personal (los del canal siguen las reglas de siempre).
 */
async function requireDocumentAccess(env, documentId, session, { write = false, owner = false } = {}) {
  const {role, personal} = await documentAccessForSession(env, session, documentId) || {};
  if (!role) return { error: apiError(403, 'forbidden', session.privateSpace
    ? 'No tienes acceso a este documento.' : 'Este documento no está compartido en este canal de Discord.') };
  if (write && !roleCanWrite(role)) {
    return { error: apiError(403, 'read_only', 'Puedes leer este documento, pero no editarlo.') };
  }
  if (owner && role !== 'owner' && role !== 'channel') {
    return { error: apiError(403, 'owner_only', 'Solo quien administra el espacio o es dueño del documento personal puede hacer esto.') };
  }
  const document = await loadDocument(env.DB, documentId);
  if (!document) return { error: apiError(404, 'not_found', 'Este documento ya no existe o fue eliminado.') };
  const spaceId = personal ? 'personal' : session.privateSpace?.id;
  const scope = spaceId ? {spaceId, userId: session.userId} : null;
  return { document, role, personal, scope };
}

const serializeAccess = access => serialize(access.document, access);

const canAddToSpace = space => space && space.id !== 'personal' && canEditPrivateSpace(space);
const deniedSpaceWrite = () => apiError(403, 'forbidden', 'No tienes permiso para hacer este cambio en el espacio.');

async function sessionCanViewCurrentChannel(env, session) {
  if (!session?.channelId) return false;
  if (session.privateSpace) return true;
  return createDiscordPermissionChecker(env, session.guildId, session.userId)
    .canViewChannel(session.channelId);
}

const PLANNER_SESSION_TARGET_PREFIX = 'planner-session:';
const KANBAN_CARD_TARGET_PREFIX = 'kanban-card:';

/**
 * Un destino de lanzamiento que la sesión puede abrir: compartido en su canal o
 * un documento personal suyo o con el enlace activo. Quien abre un documento
 * personal ajeno lo guarda en «Compartidos contigo». `write` exige poder editar.
 */
async function documentOpenableBySession(env, session, documentId, { write = false } = {}) {
  if (!documentId) return false;
  const personal = await loadPersonalDocument(env.DB, documentId);
  if (!personal) {
    if (session.privateSpace) {
      const role = await documentRoleForSession(env, session, documentId);
      return Boolean(role) && (!write || roleCanWrite(role));
    }
    const channels = await listDocumentChannelAccess(env.DB, documentId, session.guildId);
    return channels.includes(session.channelId);
  }
  const role = personal.ownerId === String(session.userId)
    ? 'owner'
    : { read: 'viewer', edit: 'editor' }[personal.linkAccess] || null;
  if (!role || (role !== 'owner' && personal.archived) || (write && !roleCanWrite(role))) return false;
  if (role !== 'owner') await recordPersonalDocumentVisit(env.DB, documentId, session.userId);
  return true;
}

/**
 * An explicit destination (a shared link or a button, custom_id
 * `bardo:open:…`) that exists in this server but not in the session's channel:
 * returns its kind ("doc", "meeting" or "task") so the Activity can say the
 * person has no access. Never says where it lives, and anything from another
 * server, or that no longer exists, is not reported as denied.
 */
async function deniedLaunchKind(env, session, requested) {
  if (!requested || requested === 'home' || requested === 'docs' || requested.startsWith(LAUNCH_TARGET_PREFIX)) return null;
  if (requested.startsWith(PLANNER_SESSION_TARGET_PREFIX)) {
    const owner = await loadPlannerSessionOwner(env.DB, requested.slice(PLANNER_SESSION_TARGET_PREFIX.length));
    return owner?.guildId === session.guildId && owner.channelId !== session.channelId ? 'meeting' : null;
  }
  if (requested.startsWith(KANBAN_CARD_TARGET_PREFIX)) {
    const scope = await loadKanbanCardScope(env.DB, requested.slice(KANBAN_CARD_TARGET_PREFIX.length));
    return scope?.guildId === session.guildId && scope.channelId !== session.channelId ? 'task' : null;
  }
  if (requested.startsWith('kanban') || requested.startsWith('planner') || requested.startsWith('new-doc')) return null;
  const documentId = requested.startsWith(EDIT_DOC_TARGET_PREFIX) ? requested.slice(EDIT_DOC_TARGET_PREFIX.length) : requested;
  // Un documento personal con el enlace desactivado se niega igual que uno de
  // otro canal. Con enlace de lectura, «editar» lo abre en el lector.
  const personal = await loadPersonalDocument(env.DB, documentId);
  if (personal) {
    if (personal.ownerId === String(session.userId)) return null;
    return personal.archived || personal.linkAccess === 'none' ? 'doc' : null;
  }
  if (session.privateSpace) return await sessionCanAccessDocument(env, session, documentId) ? null : 'doc';
  const channels = await listDocumentChannelAccess(env.DB, documentId, session.guildId);
  return channels.length && !channels.includes(session.channelId) ? 'doc' : null;
}

/**
 * Where the Activity should land: an open document (`contextDocumentId`)
 * and/or a destination (`launchTarget`: "planner", "new-doc:<título>",
 * "edit:<docId>", ...). Edit targets also return their document, and are only
 * honoured when the document is shared with the session's channel.
 */
async function resolveLaunchContext(request, env, session) {
  const requested = launchDocumentId(request);
  const launchDenied = await deniedLaunchKind(env, session, requested);
  // A link to something this person cannot open lands on Home with a notice;
  // it must not fall back to an older intent and open something else instead.
  if (launchDenied) return { contextDocumentId: null, launchTarget: 'home', launchDenied };
  const none = { contextDocumentId: null, launchTarget: null };
  const intent = session.privateSpace ? null : await loadRecentDocsLaunchIntent(env.DB, session.userId, session.guildId);
  // /bardo deliberately resets the destination, including a stale custom_id
  // retained by a reused Discord Activity instance. A later document click
  // replaces this same per-user intent before launching.
  if (intent?.documentId === `${LAUNCH_TARGET_PREFIX}home` && intent.channelId === session.channelId) {
    await deleteDocsLaunchIntent(env.DB, session.userId, session.guildId, intent.documentId);
    return {contextDocumentId: null, launchTarget: 'home'};
  }

  if (requested?.startsWith(EDIT_DOC_TARGET_PREFIX)) {
    const documentId = requested.slice(EDIT_DOC_TARGET_PREFIX.length);
    if (await documentOpenableBySession(env, session, documentId, { write: true })) {
      // The click also stored this target as a one-shot intent; consume it so
      // a later launch from the app launcher doesn't reopen the editor.
      if (!session.privateSpace) await deleteDocsLaunchIntent(env.DB, session.userId, session.guildId, `${LAUNCH_TARGET_PREFIX}${requested}`);
      return { contextDocumentId: documentId, launchTarget: requested };
    }
    if (await documentOpenableBySession(env, session, documentId)) return { contextDocumentId: documentId, launchTarget: null };
  } else if (requested && !requested.startsWith(LAUNCH_TARGET_PREFIX) && !requested.startsWith('kanban')) {
    if (await documentOpenableBySession(env, session, requested)) return { contextDocumentId: requested, launchTarget: null };
  }

  // Some Discord mobile clients launch the Activity without forwarding the
  // originating custom_id, and slash commands never have one. The interaction
  // handler stores a short-lived intent for this exact user/guild/channel,
  // which is safe to use as a fallback.
  if (!intent?.documentId || (intent.channelId && intent.channelId !== session.channelId)) return none;

  if (intent.documentId.startsWith(LAUNCH_TARGET_PREFIX)) {
    await deleteDocsLaunchIntent(env.DB, session.userId, session.guildId, intent.documentId);
    const target = intent.documentId.slice(LAUNCH_TARGET_PREFIX.length) || null;
    if (target?.startsWith(EDIT_DOC_TARGET_PREFIX)) {
      const documentId = target.slice(EDIT_DOC_TARGET_PREFIX.length);
      return await documentOpenableBySession(env, session, documentId, { write: true })
        ? { contextDocumentId: documentId, launchTarget: target }
        : none;
    }
    return { contextDocumentId: null, launchTarget: target };
  }

  if (await documentOpenableBySession(env, session, intent.documentId)) {
    return { contextDocumentId: intent.documentId, launchTarget: null };
  }
  return none;
}

async function handleSource(route, request, env, session) {
  if (request.method !== 'GET') return methodNotAllowed();
  const access = await requireDocumentAccess(env, route.id, session);
  if (access.error) return access.error;
  const source = await loadDocumentSource(env.DB, route.id);
  if (!source) return apiError(404, 'source_not_found', 'El archivo original ya no está disponible.');

  return new Response(source.bytes, {
    status:200,
    headers:{
      'Content-Type': source.mime,
      'Content-Length': String(source.bytes.byteLength),
      'Content-Disposition':'attachment',
      'Content-Security-Policy':'sandbox',
      'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff',
    },
  });
}

/**
 * Stores the client-side conversion of a pending PDF/DOCX import. Only valid
 * while the import is pending: a late or repeated normalization answers 409
 * with the current document instead of overwriting later edits.
 */
export async function normalizeDocumentImport(env, session, document, payload, access = null) {
  if (!access && session.privateSpace) {
    access = await requireDocumentAccess(env, document.id, session, {write: true});
    if (access.error) return access.error;
  }
  if (document.importStatus !== 'pending') {
    return apiError(409, 'already_normalized', 'Este documento ya fue importado.', { document: serialize(document, access) });
  }

  const markdown = typeof payload?.markdown === 'string' ? payload.markdown.trim() : '';
  if (!markdown) return apiError(400, 'content_required', 'Falta el contenido normalizado.');
  if (encoder.encode(markdown).byteLength > MAX_DOCUMENT_BYTES) {
    return apiError(413, 'too_large', 'El archivo importado supera el máximo de 1,8 MB de texto. Divídelo en partes más pequeñas.');
  }

  const {body} = extractDocumentTitle(markdown, document.title);
  const pages = paginateMarkdown(body || markdown).slice(0, 1);
  if (!pages.length) return apiError(400, 'content_required', 'El documento importado está vacío.');

  const written = await cacheNormalizedDocument(env.DB, document.id, markdown, pages, {
    scope: access?.scope,
    updatedAt: nextUpdatedAt(document.updatedAt),
    updatedBy: session.userId,
    updatedByName: sessionDisplayName(session),
  });
  if (!written && access?.scope) {
    access = await requireDocumentAccess(env, document.id, session, {write: true});
    if (access.error) return access.error;
  }
  const current = await loadDocument(env.DB, document.id);
  if (!written) {
    return apiError(409, 'already_normalized', 'Este documento ya fue importado.', { document: serialize(current, access) });
  }
  return json({ok:true, document:serialize(current, access)});
}

async function handleNormalize(route, request, env, session) {
  if (request.method !== 'POST') return methodNotAllowed();
  const access = await requireDocumentAccess(env, route.id, session, { write: true });
  if (access.error) return access.error;

  const body = await readJson(request);
  if (body.error) return body.error;
  return normalizeDocumentImport(env, session, access.document, body.payload, access);
}

async function handleMessage(route, request, env, session) {
  if (request.method !== 'POST') return methodNotAllowed();
  if (session.privateSpace) return apiError(403, 'private_space', 'Este espacio es privado. Comparte el enlace del documento.');
  if (!session.channelId) return apiError(403, 'channel_required', 'Abre Bardo desde un canal de Discord.');

  const botToken = String(env.DISCORD_TOKEN || '').trim();
  if (!botToken) return apiError(503, 'bot_not_configured', 'Bardo no está configurado para compartir en el canal. Avisa a quien administra el bot.');

  const access = await requireDocumentAccess(env, route.id, session);
  if (access.error) return access.error;
  if (access.personal) {
    return apiError(409, 'personal_document', 'Este documento es personal. Llévalo a este canal o comparte su enlace.');
  }
  if (!(await createDiscordPermissionChecker(env, session.guildId, session.userId).canSendMessages(session.channelId))) {
    return apiError(403, 'send_forbidden', 'Necesitas permiso para escribir en este canal para compartir aquí.');
  }

  // Agenda of a meeting: the card also opens the meeting, if it is in this channel.
  const text = await request.text().catch(() => '');
  let plannerSessionId = null;
  try {
    const raw = text ? JSON.parse(text)?.plannerSessionId : null;
    plannerSessionId = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 128) : null;
  } catch {
    return apiError(400, 'invalid_json', 'No pudimos leer la solicitud. Inténtalo de nuevo.');
  }
  const meeting = plannerSessionId
    ? await loadPlannerSession(env.DB, plannerSessionId, session.guildId, session.channelId)
    : null;

  const discordFetch = env.DISCORD_FETCH || fetch;
  const response = await discordFetch(`https://discord.com/api/v10/channels/${encodeURIComponent(session.channelId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${botToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(buildDocumentPayload(access.document, {
      documentId: route.id,
      attribution: `Compartido por ${sessionDisplayName(session)}`,
      meetingId: meeting?.id || null,
    })),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Discord publish failed', response.status, detail.slice(0, 500));
    if (response.status === 429 || response.status >= 500) {
      return apiError(503, 'discord_unavailable', 'Discord está ocupado en este momento. Inténtalo de nuevo en unos segundos.', { retryAfterMs: 2000 });
    }
    return apiError(response.status === 403 ? 403 : 502, 'publish_failed', 'Bardo no pudo compartir el documento en este canal.');
  }

  const message = await response.json().catch(() => null);
  return json({ok:true, messageId:message?.id || null});
}

/**
 * Short-lived signed download link, so the Activity can open the export in the
 * system browser (downloads inside the Discord iframe are unreliable).
 */
async function handleExportLink(route, request, url, env, session) {
  if (request.method !== 'POST') return methodNotAllowed();
  const access = await requireDocumentAccess(env, route.id, session);
  if (access.error) return access.error;

  const body = await readJson(request);
  if (body.error) return body.error;
  const format = normalizeExportFormat(body.payload?.format);
  if (!format) {
    return apiError(400, 'invalid_format', 'Elige un formato de descarga válido: Markdown, Word o PDF.');
  }
  if (!exportLinksConfigured(env)) {
    return apiError(503, 'export_unavailable', 'Las descargas no están configuradas en Bardo. Avisa a quien administra Bardo.');
  }

  const { token, expiresAt } = await createExportToken(env, {
    docId: route.id, format, userId: session.userId, guildId: session.guildId, channelId: session.channelId,
  });
  const origin = String(env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '') || url.origin;
  const exportUrl = `${origin}/api/documents/${encodeURIComponent(route.id)}/export?format=${format}&t=${encodeURIComponent(token)}`;
  return json({ url: exportUrl, expiresAt });
}

const historyTime = (doc, archived) => archived ? doc.archivedAt : doc.updatedAt || doc.createdAt;
const descendingText = (left, right) => left < right ? 1 : left > right ? -1 : 0;

// No scoped/history request consumes a Discord launch intent or appends a pinned
// launch document: either would change the requested search or cursor boundary.
async function handleList(request, url, env, session) {
  const params = url.searchParams;
  const archived = params.get('archived') === '1' || params.get('status') === 'archived';
  const summary = params.get('summary') === '1';
  const paged = ['space', 'limit', 'q', 'cursor'].some(key => params.has(key));
  const space = params.get('space') ?? 'all';
  const query = (params.get('q') || '').trim();
  const limit = paged ? Number(params.get('limit') ?? 25) : params.get('initial') === '1' ? 25 : 150;
  if (!['channel', 'personal', 'all'].includes(space) || !Number.isInteger(limit) || limit < 1 || limit > 150 || query.length > 200) {
    return apiError(400, 'invalid_page', 'Revisa los filtros del historial de documentos.');
  }
  const scope = ['docs', session.userId, session.guildId, session.channelId, space, archived, query];
  let after;
  try { after = decodeHistoryCursor(params.get('cursor'), scope); }
  catch { return apiError(400, 'invalid_cursor', 'Vuelve a abrir el historial para actualizar la lista.'); }
  const canViewChannel = space !== 'personal' && await sessionCanViewCurrentChannel(
    {...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0}, session,
  );
  if (space === 'channel' && !canViewChannel) return apiError(403, 'forbidden', 'Ya no tienes acceso a este canal de Discord.');

  const {contextDocumentId, launchTarget, launchDenied = null} = paged || archived || !canViewChannel
    ? {contextDocumentId: null, launchTarget: null}
    : await resolveLaunchContext(request, env, session);
  const listOptions = {archived, summary, after, query, limit: paged ? limit + 1 : limit};
  const [channelDocuments, personalDocuments, counts] = await Promise.all([
    canViewChannel ? listDocumentScope(env.DB, {...session, space: 'channel'}, listOptions) : [],
    space !== 'channel' ? listPersonalDocuments(env.DB, session.userId, listOptions) : [],
    paged && space !== 'all' && !after && params.get('counts') === '1' ? countDocumentScope(env.DB, {...session, space}) : null,
  ]);
  const documents = [
    ...channelDocuments.map(document => serialize(document)),
    ...personalDocuments.map(document => serialize(document, {
      role: roleFromPersonal(document.personal, session), personal: document.personal,
    })),
  ].sort((a, b) => descendingText(historyTime(a, archived), historyTime(b, archived)) || descendingText(a.id, b.id));

  if (paged) {
    const hasMore = documents.length > limit;
    const page = documents.slice(0, limit);
    const last = page.at(-1);
    return json({documents: page, nextCursor: hasMore ? encodeHistoryCursor(scope, historyTime(last, archived), last.id) : null, ...(counts && {counts})});
  }

  if (contextDocumentId && !documents.some(document => document.id === contextDocumentId)) {
    const context = await requireDocumentAccess(env, contextDocumentId, session);
    if (context.document && !context.document.archivedAt) documents.unshift(serializeAccess(context));
  }

  return json({
    documents,
    canViewChannel,
    contextDocumentId,
    launchTarget,
    launchDenied,
    guildId: session.guildId,
    user: sessionUser(session),
  });
}

function sessionUser(session) {
  return {
    id: session.userId,
    username: session.username,
    avatar: session.avatar,
  };
}

async function handleCreate(request, env, session) {
  const body = await readJson(request);
  if (body.error) return body.error;
  const payload = body.payload;

  const requestedId = typeof payload?.id === 'string' && payload.id.trim()
    ? normalizeDocumentId(payload.id.trim())
    : null;

  const normalized = normalizeEditorPayload(payload);
  if (normalized.error) return apiError(normalized.status || 400, normalized.error, normalized.message);

  // Un documento personal es de quien lo crea y no necesita canal.
  const space = session.privateSpace;
  const isPersonal = space?.id === 'personal' || payload?.space === 'personal';
  if (!isPersonal && space && !canAddToSpace(space)) return deniedSpaceWrite();
  if (!isPersonal && (!session.channelId || !(await sessionCanViewCurrentChannel(env, session)))) {
    return apiError(403, 'channel_required', 'Necesitas acceso a este canal de Discord para crear documentos.');
  }

  const existsResponse = async () => {
    // Only reveal the existing document when the caller may read it.
    const existing = await requireDocumentAccess(env, requestedId, session);
    return apiError(409, 'exists', 'Ya existe un documento con ese identificador.', existing.document ? { document: serializeAccess(existing) } : {});
  };

  if (requestedId && await documentExists(env.DB, requestedId)) return existsResponse();

  const documentId = requestedId || crypto.randomUUID();
  const now = new Date().toISOString();
  const displayName = sessionDisplayName(session);

  try {
    await env.DB.batch([
      insertDocumentStatement(env.DB, documentId, {
        ...normalized,
        sourceName: null,
        createdAt: now,
        createdBy: session.userId,
        createdByName: displayName,
        updatedAt: now,
        updatedBy: session.userId,
        updatedByName: displayName,
      }),
      ...(isPersonal
        ? [insertPersonalDocumentStatement(env.DB, documentId, String(session.userId), now)]
        : space ? [insertSpaceDocumentStatement(env.DB, documentId, space.id, session.userId)]
        : [
          grantDocumentGuildAccessStatement(env.DB, documentId, session.guildId, session.userId),
          grantDocumentChannelAccessStatement(env.DB, documentId, session.guildId, session.channelId, session.userId),
        ]),
    ]);
  } catch (error) {
    if (requestedId && isUniqueConstraintError(error)) return existsResponse();
    if (!isPersonal && space && !canAddToSpace(await identifySpace(env.DB, space.id, session.userId))) return deniedSpaceWrite();
    throw error;
  }

  const created = await loadDocument(env.DB, documentId);
  const personal = isPersonal ? { ownerId: String(session.userId), linkAccess: 'none' } : null;
  return json({ document: serialize(created, {role: personal ? 'owner' : space?.role, personal}) }, 201);
}

async function handleUpdate(route, request, env, session, access) {
  const existing = access.document;
  const serializeCurrent = document => serialize(document, access);
  const body = await readJson(request);
  if (body.error) return body.error;
  const payload = body.payload;

  if (existing.importStatus === 'pending') {
    return apiError(409, 'import_pending', 'Bardo todavía está importando este archivo. Espera unos segundos e inténtalo de nuevo.', {
      document: serializeCurrent(existing),
    });
  }

  const baseUpdatedAt = typeof payload?.baseUpdatedAt === 'string' && payload.baseUpdatedAt.trim()
    ? payload.baseUpdatedAt.trim()
    : null;
  if (baseUpdatedAt && baseUpdatedAt !== existing.updatedAt) {
    return apiError(409, 'conflict', 'Otra persona guardó cambios en este documento al mismo tiempo.', { document: serializeCurrent(existing) });
  }

  const normalized = normalizeEditorPayload(payload, existing);
  if (normalized.error) return apiError(normalized.status || 400, normalized.error, normalized.message);

  const written = await updateDocumentContent(env.DB, route.id, {
    ...normalized,
    updatedAt: nextUpdatedAt(existing.updatedAt),
    updatedBy: session.userId,
    updatedByName: sessionDisplayName(session),
  }, { baseUpdatedAt: baseUpdatedAt || existing.updatedAt, scope: access.scope });

  if (!written && access.scope) {
    const latest = await requireDocumentAccess(env, route.id, session, {write: true});
    if (latest.error) return latest.error;
  }

  const current = await loadDocument(env.DB, route.id);
  if (!written) {
    // Someone saved (or an import started) between our read and our write.
    const code = current?.importStatus === 'pending' ? 'import_pending' : 'conflict';
    return apiError(409, code, 'Otra persona guardó cambios en este documento al mismo tiempo.', { document: current ? serializeCurrent(current) : null });
  }
  return json({ document: serializeCurrent(current) });
}

async function handlePermanentDelete(route, env, session, access) {
  const existing = access.document;
  if (!existing.archivedAt) {
    return apiError(409, 'not_archived', 'Archiva el documento antes de eliminarlo definitivamente.');
  }
  if (access.personal && access.role !== 'owner') {
    return apiError(403, 'forbidden', 'Solo quien creó el documento puede eliminarlo definitivamente.');
  }

  const isAuthor = existing.createdBy && String(existing.createdBy) === String(session.userId);
  const canModerate = isAuthor || access.role === 'owner' || await createDiscordPermissionChecker(env, session.guildId, session.userId)
    .canModerateDocuments(session.channelId);
  if (!canModerate) {
    return apiError(403, 'forbidden', 'Solo quien creó el documento o quien modera el canal puede eliminarlo definitivamente.');
  }

  const deleted = await deleteDocumentPermanently(env.DB, route.id, access.scope);
  if (!deleted) return apiError(409, 'not_archived', 'Alguien restauró este documento, así que no se eliminó.');
  return json({ ok: true, deleted: true, id: route.id });
}

/** Quién más puede abrir un documento personal con su enlace. */
async function handleSharing(route, request, env, session) {
  if (request.method !== 'PATCH' && request.method !== 'PUT') return methodNotAllowed();
  const access = await requireDocumentAccess(env, route.id, session, { owner: true });
  if (access.error) return access.error;
  if (!access.personal) return apiError(409, 'not_personal', 'Solo los documentos personales tienen enlace propio.');

  const body = await readJson(request);
  if (body.error) return body.error;
  const linkAccess = body.payload?.linkAccess;
  if (!PERSONAL_LINK_ACCESS.includes(linkAccess)) {
    return apiError(400, 'invalid_link_access', 'Elige quién puede abrir el enlace: solo tú, cualquiera para leer o cualquiera para editar.');
  }
  if (!(await setPersonalDocumentLinkAccess(env.DB, route.id, String(session.userId), linkAccess))) {
    return apiError(409, 'not_personal', 'Este documento ya no es personal.');
  }
  const personal = await loadPersonalDocument(env.DB, route.id);
  return json({ document: serialize(access.document, { role: 'owner', personal }) });
}

/** Lleva un documento personal al canal actual: desde ahí es del canal. */
async function handleMove(route, request, env, session) {
  if (request.method !== 'POST') return methodNotAllowed();
  const access = await requireDocumentAccess(env, route.id, session, { owner: true });
  if (access.error) return access.error;
  if (!access.personal) return apiError(409, 'not_personal', 'Este documento ya está en un canal.');
  if (!session.channelId || !(await sessionCanViewCurrentChannel(env, session))) {
    return apiError(403, 'channel_required', 'Necesitas acceso a este canal de Discord para llevar documentos aquí.');
  }
  if (session.privateSpace) {
    if (!canAddToSpace(session.privateSpace)) return deniedSpaceWrite();
    const moved = await movePersonalDocumentToSpace(env.DB, route.id, session.userId, session.privateSpace.id);
    if (!moved) return deniedSpaceWrite();
    return json({document: serialize(access.document, {role: session.privateSpace.role})});
  }
  const moved = await movePersonalDocumentToChannel(env.DB, route.id, String(session.userId), session.guildId, session.channelId);
  if (!moved) return apiError(409, 'not_personal', 'Este documento ya no es personal.');
  return json({ document: serialize(await loadDocument(env.DB, route.id)) });
}

async function routeDocsApi(request, url, env) {
  const route = parsePath(url.pathname);
  if (!route) return null;

  const auth = await requireDocsSession(request, env);
  if (auth.error) return auth.error;
  const { session } = auth;

  // Legacy Bardo stored documents before guild ACL existed. If production has
  // never assigned any document and every authenticated session points at the
  // same guild, that guild is the only safe legacy owner. This restores the
  // existing library once, without making documents globally readable.
  if (!session.privateSpace) await adoptLegacyLibraryIfSafe(env, session);

  if (!route.collection && route.action === 'source') return handleSource(route, request, env, session);
  if (!route.collection && route.action === 'normalize') return handleNormalize(route, request, env, session);
  if (!route.collection && route.action === 'message') return handleMessage(route, request, env, session);
  if (!route.collection && route.action === 'export-link') return handleExportLink(route, request, url, env, session);
  if (!route.collection && route.action === 'sharing') return handleSharing(route, request, env, session);
  if (!route.collection && route.action === 'move') return handleMove(route, request, env, session);

  if (route.collection && request.method === 'GET') return handleList(request, url, env, session);
  if (route.collection && request.method === 'POST') return handleCreate(request, env, session);
  if (route.collection) return methodNotAllowed();

  // Archivar, restaurar y eliminar: en un documento personal, solo quien es dueño.
  const managing = route.action === 'restore' || route.action === 'permanent' || request.method === 'DELETE';
  const writing = request.method === 'PATCH' || request.method === 'PUT';
  const access = await requireDocumentAccess(request.method === 'GET' ? {...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0} : env, route.id, session, { write: writing || managing, owner: managing });
  if (access.error) return access.error;
  const existing = access.document;
  if (session.privateSpace && !route.action && request.method === 'HEAD') {
    return new Response(null, {headers: {'Cache-Control': 'private, no-store', 'X-Bardo-Doc-Role': access.role}});
  }
  const serializeWithAccess = document => serialize(document, access);

  if (route.action === 'restore') {
    if (request.method !== 'POST') return methodNotAllowed();
    if (!await restoreDocument(env.DB, route.id, access.scope)) return deniedSpaceWrite();
    // Restoring bumps updated_at; return the row so clients refresh their
    // baseUpdatedAt and the next PATCH is not a false conflict.
    const restored = await loadDocument(env.DB, route.id);
    return json({ ok: true, restored: true, id: route.id, document: restored ? serializeWithAccess(restored) : null });
  }

  if (route.action === 'permanent') {
    if (request.method !== 'DELETE') return methodNotAllowed();
    return handlePermanentDelete(route, env, session, access);
  }

  if (request.method === 'GET') {
    // Quien abre un documento personal ajeno lo vuelve a encontrar en su lista.
    if (access.personal && access.role !== 'owner') {
      await recordPersonalDocumentVisit(env.DB, route.id, session.userId);
    }
    return json(serializeAccess(access));
  }

  if (writing) {
    return handleUpdate(route, request, env, session, access);
  }

  if (request.method === 'DELETE') {
    const written = await archiveDocument(
      env.DB,
      route.id,
      nextUpdatedAt(existing.updatedAt),
      session.userId,
      sessionDisplayName(session),
      access.scope,
    );
    if (!written) return deniedSpaceWrite();
    const archived = await loadDocument(env.DB, route.id);
    return json({ ok: true, archived: true, id: route.id, document: archived ? serializeWithAccess(archived) : null });
  }

  return methodNotAllowed();
}

export async function handleDocsApi(request, url, env) {
  try {
    return await routeDocsApi(request, url, env);
  } catch (error) {
    if (isDiscordUnavailableError(error)) return discordUnavailableResponse(error);
    throw error;
  }
}
