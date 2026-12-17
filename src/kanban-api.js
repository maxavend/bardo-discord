// API de Tareas (Kanban): un tablero por canal. Misma autenticación y alcance
// que Reuniones (sesión de Bardo + permiso de ver el canal en Discord).
import {DISCORD_CLIENT_ID, requireDocsSession} from './discord-auth.js';
import {
  DISCORD_PERMISSION,
  canUserViewChannel,
  createDiscordPermissionChecker,
  discordUnavailableResponse,
  isDiscordUnavailableError,
} from './discord-permissions.js';
import {apiError, json} from './docs-api.js';
import {documentHasChannelAccess, loadSpaceDocument} from './db.js';
import {canEditPrivateSpace, privateMembers} from './private-members.js';
import {
  DEFAULT_KANBAN_COLUMNS,
  KANBAN_LIMITS,
  KANBAN_PRIORITIES,
  KANBAN_TAG_COLORS,
  generateKeyBetween,
  isIsoDate,
  normalizeIdList,
  normalizeSubtasks,
} from '../activity-app/src/kanban/kanban-shared.js';
import {
  addKanbanColumn,
  addKanbanProject,
  addKanbanTag,
  claimKanbanThread,
  countActiveKanbanCards,
  countKanbanCardsInColumn,
  deleteKanbanColumn,
  deleteKanbanProject,
  deleteKanbanTag,
  ensureKanbanBoard,
  finishKanbanThread,
  insertKanbanCard,
  listArchivedKanbanCards,
  listKanbanCards,
  listKanbanCardsBySource,
  loadKanbanBoard,
  loadKanbanCard,
  loadKanbanCardOwner,
  loadKanbanStructure,
  moveKanbanCard,
  patchKanbanCard,
  rankForPosition,
  rebalanceKanbanColumn,
  releaseKanbanThreadClaim,
  renameKanbanColumn,
  reorderKanbanColumns,
  setKanbanCardArchived,
  setKanbanDoneColumn,
  updateKanbanProject,
  updateKanbanTag,
} from './kanban-db.js';
import {notifyAssignment, notifyBulkAssignment} from './kanban-notify.js';
import {
  createPublicThread,
  getChannel,
  postChannelMessage,
  startThreadFromMessage,
} from './discord-bot.js';
import {buildKanbanThreadStarterPayload, kanbanThreadName} from './components.js';

const PREFIX = '/api/kanban';
export const MAX_KANBAN_JSON_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const THREAD_CHANNEL_TYPES = new Set([0, 5]);
const CARD_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const DISCORD_ID_PATTERN = /^\d{5,32}$/;

const methodNotAllowed = () => apiError(405, 'method_not_allowed', 'Esta acción no está disponible.');
const cardNotFound = () => apiError(404, 'not_found', 'Esta tarea ya no existe en este canal.');

export function parseKanbanRoute(pathname) {
  if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`)) return null;
  const parts = pathname.slice(PREFIX.length).split('/').filter(Boolean);
  let decoded;
  try {
    decoded = parts.map(part => decodeURIComponent(part));
  } catch {
    return {invalid: true};
  }
  const [resource, id, action, extra] = decoded;
  if (extra !== undefined) return {invalid: true};
  if (resource === 'board' && !id) return {resource};
  if (resource === 'cards') {
    if (!id) return {resource};
    if (id === 'bulk' && !action) return {resource, bulk: true};
    if (!action || ['move', 'archive', 'restore', 'thread', 'notify'].includes(action)) return {resource, id, action: action || null};
  }
  if (resource === 'columns') {
    if (!id) return {resource};
    if (id === 'reorder' && !action) return {resource, reorder: true};
    if (!action) return {resource, id};
  }
  if ((resource === 'tags' || resource === 'projects') && !action) return {resource, id: id || null};
  return {invalid: true};
}

async function readJsonBody(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    return {error: apiError(400, 'invalid_json', 'No se pudo leer la solicitud. Inténtalo de nuevo.')};
  }
  if (encoder.encode(text).byteLength > MAX_KANBAN_JSON_BYTES) {
    return {error: apiError(413, 'too_large', 'La tarea es demasiado larga para guardarla. Acorta la descripción o las subtareas.')};
  }
  if (!text.trim()) return {payload: {}};
  try {
    const payload = JSON.parse(text);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('not an object');
    return {payload};
  } catch {
    return {error: apiError(400, 'invalid_json', 'No se pudo leer la solicitud. Inténtalo de nuevo.')};
  }
}

function actorFrom(session) {
  return {id: session.userId, name: String(session.username || '').trim() || 'Alguien'};
}

function boardPayload(board, structure) {
  return {
    id: board.id,
    rev: board.rev,
    guildId: board.guildId,
    channelId: board.channelId,
    columns: structure.columns,
    tags: structure.tags,
    projects: structure.projects,
  };
}

async function freshBoardPayload(env, session) {
  const board = await loadKanbanBoard(env.DB, session.guildId, session.channelId);
  return boardPayload(board, await loadKanbanStructure(env.DB, board.id));
}

// ---------------------------------------------------------------------------
// Validación de campos

/**
 * Convierte el cuerpo en campos de tarjeta. `partial` (PATCH) solo incluye
 * los campos presentes. Devuelve {fields} o {error}.
 */
async function cardFieldsFromPayload(env, session, payload, structure, {partial}) {
  const fields = {};
  const has = key => Object.prototype.hasOwnProperty.call(payload, key);

  if (!partial || has('title')) {
    const title = String(payload.title ?? '').trim();
    if (!title) return {error: apiError(422, 'title_required', 'La tarea necesita un título.')};
    fields.title = title.slice(0, KANBAN_LIMITS.title);
  }
  if (has('description')) fields.description = String(payload.description ?? '').slice(0, KANBAN_LIMITS.description);
  if (has('priority')) {
    if (!KANBAN_PRIORITIES.includes(payload.priority)) return {error: apiError(422, 'invalid_priority', 'Elige una prioridad: baja, normal, alta o urgente.')};
    fields.priority = payload.priority;
  }
  if (has('dueDate')) {
    const dueDate = payload.dueDate || null;
    if (dueDate !== null && !isIsoDate(dueDate)) return {error: apiError(422, 'invalid_date', 'La fecha límite no es válida. Elige una fecha en el calendario.')};
    fields.dueDate = dueDate;
  }
  if (has('tagIds')) {
    const tagIds = normalizeIdList(payload.tagIds, KANBAN_LIMITS.tags);
    if (tagIds === null || tagIds === false) return {error: apiError(422, 'invalid_tags', `Una tarea puede tener hasta ${KANBAN_LIMITS.tags} etiquetas.`)};
    const known = new Set(structure.tags.map(tag => tag.id));
    fields.tagIds = tagIds.filter(id => known.has(id));
  }
  if (has('subtasks')) {
    const subtasks = normalizeSubtasks(payload.subtasks);
    if (subtasks === null) return {error: apiError(422, 'invalid_subtasks', 'No se pudieron guardar las subtareas. Revísalas e inténtalo de nuevo.')};
    if (subtasks === false) return {error: apiError(422, 'subtask_limit', `Una tarea puede tener hasta ${KANBAN_LIMITS.subtasks} subtareas.`)};
    fields.subtasks = subtasks;
  }
  if (has('docIds')) {
    const docIds = normalizeIdList(payload.docIds, KANBAN_LIMITS.docs);
    if (docIds === null) return {error: apiError(422, 'invalid_docs', 'No se pudieron guardar los documentos enlazados. Inténtalo de nuevo.')};
    if (docIds === false) return {error: apiError(422, 'doc_limit', `Puedes enlazar hasta ${KANBAN_LIMITS.docs} documentos.`)};
    for (const docId of docIds) {
      if (session.privateSpace) {
        if (!(await loadSpaceDocument(env.DB, session.privateSpace, session.userId, docId, {onlyId: true}))) {
          return {error: apiError(422, 'doc_not_in_space', 'Elige un documento disponible en este espacio.')};
        }
      } else if (!(await documentHasChannelAccess(env.DB, docId, session.guildId, session.channelId))) {
        return {error: apiError(422, 'doc_not_in_channel', 'Ese documento no está compartido en este canal. Elige otro.')};
      }
    }
    fields.docIds = docIds;
  }
  if (has('projectId')) {
    const projectId = payload.projectId ? String(payload.projectId) : null;
    // Como con las etiquetas: si otra persona lo eliminó entretanto, no es un error.
    fields.projectId = projectId && structure.projects.some(project => project.id === projectId) ? projectId : null;
  }
  if (has('assigneeId')) {
    const assigneeId = payload.assigneeId ? String(payload.assigneeId).trim() : '';
    if (!assigneeId) {
      fields.assignee = null;
    } else if (session.privateSpace) {
      const {members: [person]} = await privateMembers(env.DB, session, {id: assigneeId});
      if (!person) return {error: apiError(422, 'assignee_no_access', 'Elige a una persona de este espacio.')};
      fields.assignee = {id: person.id, name: person.globalName};
    } else {
      if (!DISCORD_ID_PATTERN.test(assigneeId)) return {error: apiError(422, 'invalid_assignee', 'Elige a un miembro del servidor.')};
      const name = String(payload.assigneeName ?? '').trim().slice(0, KANBAN_LIMITS.assigneeName) || 'Miembro';
      fields.assignee = {id: assigneeId, name};
    }
  }
  return {fields};
}

/** Quien recibe una tarea debe poder ver el canal: el MD no puede filtrar tareas privadas. */
async function assigneeAccessError(env, session, assignee) {
  if (session.privateSpace || !assignee || String(assignee.id) === String(session.userId)) return null;
  const canView = await createDiscordPermissionChecker(env, session.guildId, assignee.id).canViewChannel(session.channelId);
  return canView ? null : apiError(422, 'assignee_no_access', 'Esa persona no puede ver este canal. Elige a alguien que sí pueda.');
}

function defaultColumnId(structure) {
  return (structure.columns.find(column => !column.isDone) || structure.columns[0])?.id || null;
}

function columnName(structure, columnId) {
  return structure.columns.find(column => column.id === columnId)?.name || null;
}

// ---------------------------------------------------------------------------
// Capacidades del bot en el canal (hilos y avisos)

const PERMISSION_NAMES = {
  VIEW_CHANNEL: 'Ver canal',
  SEND_MESSAGES: 'Enviar mensajes',
  CREATE_PUBLIC_THREADS: 'Crear hilos públicos',
  SEND_MESSAGES_IN_THREADS: 'Enviar mensajes en hilos',
};

export async function botChannelState(env, session) {
  const channel = await getChannel(env, session.channelId);
  const channelType = channel.ok ? Number(channel.data?.type ?? 0) : null;
  let permissions = 0n;
  try {
    const botUserId = env.DISCORD_APPLICATION_ID || DISCORD_CLIENT_ID;
    permissions = await createDiscordPermissionChecker(env, session.guildId, botUserId).computeChannelPermissions(session.channelId);
  } catch (error) {
    if (isDiscordUnavailableError(error)) throw error;
  }
  const missing = name => (permissions & DISCORD_PERMISSION[name]) !== DISCORD_PERMISSION[name];
  const threadPermissions = ['VIEW_CHANNEL', 'SEND_MESSAGES', 'CREATE_PUBLIC_THREADS', 'SEND_MESSAGES_IN_THREADS'];
  return {
    channelType,
    threadsSupported: channelType !== null && THREAD_CHANNEL_TYPES.has(channelType),
    canPostMessages: !missing('VIEW_CHANNEL') && !missing('SEND_MESSAGES'),
    missingThreadPermissions: threadPermissions.filter(missing).map(name => PERMISSION_NAMES[name]),
  };
}

async function capabilities(env, session) {
  if (session.privateSpace) {
    return {threadsSupported: false, canCreateThreads: false, canPostMessages: false, missingPermissions: []};
  }
  try {
    const state = await botChannelState(env, session);
    return {
      threadsSupported: state.threadsSupported,
      canCreateThreads: state.threadsSupported && state.missingThreadPermissions.length === 0,
      canPostMessages: state.canPostMessages,
      missingPermissions: state.missingThreadPermissions,
    };
  } catch {
    return {threadsSupported: false, canCreateThreads: false, canPostMessages: false, missingPermissions: [], unknown: true};
  }
}

// ---------------------------------------------------------------------------
// Handlers

// Los enlaces de una tarea no dan permiso para ver el documento. Filtramos
// también las respuestas de conflicto, las archivadas y los reintentos.
async function linkedDocumentAccess(db, session, ids) {
  const {results} = await db.prepare(`SELECT d.document_id, a.role
    FROM private_space_documents d LEFT JOIN private_document_access a
      ON a.space_id = d.space_id AND a.document_id = d.document_id AND a.user_id = ?
    WHERE d.space_id = ? AND d.document_id IN (SELECT value FROM json_each(?))`)
    .bind(session.userId, session.privateSpace.id, JSON.stringify(ids)).all();
  return new Map(results.map(row => [row.document_id, row.role]));
}

async function cardsJson(env, session, payload, status = 200) {
  if (session.privateSpace && session.privateSpace.id !== 'personal') {
    const cards = payload.card ? [payload.card] : payload.cards || [...(payload.created || []), ...(payload.existing || [])];
    const ids = [...new Set(cards.flatMap(card => card.docIds))];
    if (ids.length) {
      const access = await linkedDocumentAccess(env.DB, session, ids);
      for (const card of cards) card.docIds = card.docIds.filter(id => access.get(id));
    }
  }
  return json(payload, status);
}

// Un lector no crea el tablero ni siquiera al abrirlo por primera vez.
async function boardForSession(env, session) {
  if (session.privateSpace && !canEditPrivateSpace(session.privateSpace)) {
    return loadKanbanBoard(env.DB, session.guildId, session.channelId);
  }
  return ensureKanbanBoard(env.DB, session.guildId, session.channelId, session.userId);
}

async function handleBoard(request, url, env, session) {
  if (request.method !== 'GET') return methodNotAllowed();
  const board = await boardForSession(env, session);
  const sinceParam = url.searchParams.get('since');
  const since = sinceParam !== null && /^\d+$/.test(sinceParam) ? Number(sinceParam) : null;
  const wantsCapabilities = url.searchParams.get('capabilities') === '1';
  if (!board) {
    const columns = DEFAULT_KANBAN_COLUMNS.map((column, position) => ({...column, position, id: `empty-${position}`}));
    return json({
      board: {id: session.channelId, guildId: session.guildId, channelId: session.channelId,
        rev: 0, columns, tags: [], projects: []},
      cards: [], full: true, ...(wantsCapabilities ? {capabilities: await capabilities(env, session)} : {}),
    });
  }

  if (since !== null && since === board.rev && !wantsCapabilities) return json({unchanged: true, rev: board.rev});

  const full = since === null || since > board.rev;
  const [structure, cards] = await Promise.all([
    loadKanbanStructure(env.DB, board.id),
    listKanbanCards(env.DB, board.id, {sinceRev: full ? null : since}),
  ]);
  return cardsJson(env, session, {
    board: boardPayload(board, structure),
    cards,
    full,
    ...(wantsCapabilities ? {capabilities: await capabilities(env, session)} : {}),
  });
}

async function createCard(request, env, ctx, session, board, structure) {
  const body = await readJsonBody(request);
  if (body.error) return body.error;
  const payload = body.payload;

  const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : crypto.randomUUID();
  if (!CARD_ID_PATTERN.test(id)) return apiError(422, 'invalid_id', 'No se reconoce esa tarea. Recarga el tablero e inténtalo de nuevo.');
  const owner = await loadKanbanCardOwner(env.DB, id);
  if (owner && owner !== board.id) return apiError(409, 'exists', 'Ya existe una tarea con ese identificador en otro canal.');
  if (owner) return cardsJson(env, session, {card: await loadKanbanCard(env.DB, board.id, id)});

  if (await countActiveKanbanCards(env.DB, board.id) >= KANBAN_LIMITS.activeCards) {
    return apiError(422, 'board_full', `El tablero llegó al máximo de ${KANBAN_LIMITS.activeCards} tareas activas. Archiva las que ya no necesites para crear más.`);
  }

  const parsed = await cardFieldsFromPayload(env, session, payload, structure, {partial: false});
  if (parsed.error) return parsed.error;
  const accessError = await assigneeAccessError(env, session, parsed.fields.assignee);
  if (accessError) return accessError;

  const columnId = payload.columnId && structure.columns.some(column => column.id === payload.columnId)
    ? payload.columnId
    : defaultColumnId(structure);
  const {rank} = await rankForPosition(env.DB, board.id, columnId, {
    afterId: payload.afterId || null,
    beforeId: payload.beforeId || null,
  });

  const {card, created} = await insertKanbanCard(env.DB, board, {...parsed.fields, id, columnId, rank}, session.userId);
  if (created && card.assignee && session.canSendMessages) {
    ctx.waitUntil(notifyAssignment(env, {board, card, actor: actorFrom(session), columnName: columnName(structure, columnId)}));
  }
  return cardsJson(env, session, {card}, created ? 201 : 200);
}

async function createCardsBulk(request, env, ctx, session, board, structure) {
  if (request.method !== 'POST') return methodNotAllowed();
  const body = await readJsonBody(request);
  if (body.error) return body.error;
  const {source, cards: items} = body.payload;
  const sessionId = source?.type === 'planner' ? String(source.sessionId || '').trim().slice(0, 128) : '';
  if (!sessionId) return apiError(422, 'invalid_source', 'No se encontró la reunión de origen. Ábrela de nuevo e inténtalo otra vez.');
  if (!Array.isArray(items) || !items.length) return apiError(422, 'no_cards', 'Elige al menos un acuerdo.');
  if (items.length > 30) return apiError(422, 'too_many_cards', 'Puedes crear hasta 30 tareas a la vez.');
  if (await countActiveKanbanCards(env.DB, board.id) + items.length > KANBAN_LIMITS.activeCards) {
    return apiError(422, 'board_full', `El tablero llegó al máximo de ${KANBAN_LIMITS.activeCards} tareas activas. Archiva las que ya no necesites para crear más.`);
  }

  const prefix = `planner:${sessionId}:`;
  const columnId = body.payload.columnId && structure.columns.some(column => column.id === body.payload.columnId)
    ? body.payload.columnId
    : defaultColumnId(structure);

  const prepared = [];
  const checkedAssignees = new Set();
  for (const item of items) {
    const sourceRef = String(item?.sourceRef || '');
    if (!sourceRef.startsWith(prefix) || sourceRef.length > 300) return apiError(422, 'invalid_source', 'Uno de los acuerdos no pertenece a esta reunión. Cierra la ventana e inténtalo de nuevo.');
    const parsed = await cardFieldsFromPayload(env, session, item, structure, {partial: false});
    if (parsed.error) return parsed.error;
    const assignee = parsed.fields.assignee;
    if (assignee && !checkedAssignees.has(assignee.id)) {
      const accessError = await assigneeAccessError(env, session, assignee);
      if (accessError) return accessError;
      checkedAssignees.add(assignee.id);
    }
    prepared.push({...parsed.fields, sourceRef});
  }

  let {rank} = await rankForPosition(env.DB, board.id, columnId);
  const created = [];
  const existing = [];
  for (const fields of prepared) {
    const result = await insertKanbanCard(env.DB, board, {...fields, id: crypto.randomUUID(), columnId, rank}, session.userId);
    (result.created ? created : existing).push(result.card);
    if (result.created) rank = generateKeyBetween(rank, null);
  }
  if (created.length && session.canSendMessages) {
    const sessionTitle = String(body.payload.sessionTitle || '').trim().slice(0, 200) || null;
    ctx.waitUntil(notifyBulkAssignment(env, {board, cards: created, actor: actorFrom(session), sessionTitle}));
  }
  return cardsJson(env, session, {created, existing}, created.length ? 201 : 200);
}

async function patchCard(request, env, ctx, session, board, structure, card) {
  const body = await readJsonBody(request);
  if (body.error) return body.error;
  const payload = body.payload;
  if (card.archivedAt) return cardsJson(env, session, {error: 'archived', message: 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».', card}, 410);

  const baseVersion = Number.isInteger(payload.baseVersion) ? payload.baseVersion : null;
  if (baseVersion !== null && baseVersion !== card.version) {
    return cardsJson(env, session, {error: 'conflict', message: 'Otra persona cambió esta tarea al mismo tiempo. Revisa sus cambios e inténtalo de nuevo.', card}, 409);
  }
  const parsed = await cardFieldsFromPayload(env, session, payload, structure, {partial: true});
  if (parsed.error) return parsed.error;
  const fields = parsed.fields;
  // Al modificar los enlaces visibles, conservar los ocultos para esta persona.
  if (fields.docIds && card.docIds.length && session.privateSpace && session.privateSpace.id !== 'personal') {
    const access = await linkedDocumentAccess(env.DB, session, card.docIds);
    fields.docIds.push(...card.docIds.filter(id => access.get(id) === null));
    if (fields.docIds.length > KANBAN_LIMITS.docs) {
      return apiError(422, 'doc_limit', `Puedes enlazar hasta ${KANBAN_LIMITS.docs} documentos.`);
    }
  }
  const assigneeChanged = 'assignee' in fields && (fields.assignee?.id || null) !== (card.assignee?.id || null);
  if (assigneeChanged) {
    const accessError = await assigneeAccessError(env, session, fields.assignee);
    if (accessError) return accessError;
  }

  const written = await patchKanbanCard(env.DB, board.id, card.id, fields, baseVersion ?? card.version, session.userId);
  const refreshed = await loadKanbanCard(env.DB, board.id, card.id);
  if (!written) {
    if (!refreshed) return cardNotFound();
    if (refreshed.archivedAt) return cardsJson(env, session, {error: 'archived', message: 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».', card: refreshed}, 410);
    return cardsJson(env, session, {error: 'conflict', message: 'Otra persona cambió esta tarea al mismo tiempo. Revisa sus cambios e inténtalo de nuevo.', card: refreshed}, 409);
  }
  if (assigneeChanged && refreshed.assignee && session.canSendMessages) {
    ctx.waitUntil(notifyAssignment(env, {board, card: refreshed, actor: actorFrom(session), columnName: columnName(structure, refreshed.columnId)}));
  }
  return cardsJson(env, session, {card: refreshed});
}

async function moveCard(request, env, session, board, structure, card) {
  if (request.method !== 'POST') return methodNotAllowed();
  const body = await readJsonBody(request);
  if (body.error) return body.error;
  if (card.archivedAt) return cardsJson(env, session, {error: 'archived', message: 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».', card}, 410);
  const {columnId, afterId = null, beforeId = null} = body.payload;
  if (!structure.columns.some(column => column.id === columnId)) {
    return cardsJson(env, session, {error: 'column_not_found', message: 'Esa columna ya no existe.', card}, 404);
  }
  const {rank, needsRebalance} = await rankForPosition(env.DB, board.id, columnId, {afterId, beforeId, excludeCardId: card.id});
  const moved = await moveKanbanCard(env.DB, board.id, card.id, columnId, rank, session.userId);
  if (!moved) {
    const refreshed = await loadKanbanCard(env.DB, board.id, card.id);
    return refreshed ? cardsJson(env, session, {error: 'archived', message: 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».', card: refreshed}, 410) : cardNotFound();
  }
  if (needsRebalance) await rebalanceKanbanColumn(env.DB, board.id, columnId, session.userId);
  return cardsJson(env, session, {card: await loadKanbanCard(env.DB, board.id, card.id)});
}

async function archiveCard(request, env, session, board, card, archived) {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!archived && card.archivedAt
    && await countActiveKanbanCards(env.DB, board.id) >= KANBAN_LIMITS.activeCards) {
    return apiError(422, 'board_full', `El tablero llegó al máximo de ${KANBAN_LIMITS.activeCards} tareas activas. Archiva las que ya no necesites para crear más.`);
  }
  await setKanbanCardArchived(env.DB, board.id, card.id, archived, session.userId);
  return cardsJson(env, session, {card: await loadKanbanCard(env.DB, board.id, card.id)});
}

async function openThread(request, env, ctx, session, board, card) {
  if (request.method !== 'POST') return methodNotAllowed();
  if (card.threadId) return json({card});
  if (card.archivedAt) return apiError(410, 'archived', 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».', {card});

  if (!session.canSendMessages) {
    return apiError(403, 'send_forbidden', 'Necesitas permiso para escribir en este canal para abrir un hilo.');
  }
  const state = await botChannelState(env, session);
  if (!state.threadsSupported) {
    return apiError(409, 'threads_unsupported', 'Los hilos solo se pueden crear en canales de texto, no en canales de voz ni dentro de otro hilo.');
  }
  if (state.missingThreadPermissions.length) {
    return apiError(403, 'bot_missing_permissions',
      `Bardo necesita estos permisos en el canal: ${state.missingThreadPermissions.join(', ')}. Pídeselos a quien administra el servidor.`,
      {missing: state.missingThreadPermissions});
  }

  // The bot creates the thread and posts its first message on this person's
  // behalf. Its own permissions cannot replace the person's permissions.
  const actorPermissions = await createDiscordPermissionChecker(
    {...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0}, session.guildId, session.userId,
  ).computeChannelPermissions(session.channelId).catch(error => {
    if (isDiscordUnavailableError(error)) throw error;
    return 0n;
  });
  const required = DISCORD_PERMISSION.VIEW_CHANNEL | DISCORD_PERMISSION.SEND_MESSAGES
    | DISCORD_PERMISSION.CREATE_PUBLIC_THREADS | DISCORD_PERMISSION.SEND_MESSAGES_IN_THREADS;
  if ((actorPermissions & required) !== required) {
    return apiError(403, 'thread_forbidden', 'Necesitas permiso para crear hilos públicos y escribir en ellos en este canal.');
  }

  if (!(await claimKanbanThread(env.DB, board.id, card.id))) {
    return json({card: await loadKanbanCard(env.DB, board.id, card.id)}, 202);
  }

  const name = kanbanThreadName(card);
  let result = card.messageId ? await startThreadFromMessage(env, board.channelId, card.messageId, name) : null;
  // El mensaje original pudo borrarse o ya tener un hilo: crea uno independiente.
  if (!result || (!result.ok && result.status !== 429 && result.code !== 'missing_permissions')) {
    result = await createPublicThread(env, board.channelId, name);
  }
  if (!result.ok) {
    await releaseKanbanThreadClaim(env.DB, board.id, card.id);
    if (result.code === 'rate_limited' || result.code === 'discord_unavailable') {
      return apiError(503, 'discord_unavailable', 'Discord no pudo crear el hilo. Inténtalo de nuevo en unos segundos.',
        {retryAfterMs: result.retryAfterMs || 2000});
    }
    if (result.code === 'missing_permissions') {
      return apiError(403, 'bot_missing_permissions', 'Bardo no tiene permiso para crear hilos en este canal. Pídeselo a quien administra el servidor.', {missing: []});
    }
    return apiError(502, 'thread_failed', 'No se pudo crear el hilo de esta tarea. Inténtalo de nuevo en unos segundos.');
  }

  const threadId = result.data?.id;
  await finishKanbanThread(env.DB, board.id, card.id, threadId);
  // Mencionar suma a quien recibe la tarea y a quien abrió el hilo.
  ctx.waitUntil(postChannelMessage(env, threadId, buildKanbanThreadStarterPayload({card, actorId: session.userId}))
    .catch(error => console.error('Kanban thread starter failed', error)));
  return json({card: await loadKanbanCard(env.DB, board.id, card.id)});
}

async function retryNotice(request, env, ctx, session, board, structure, card) {
  if (request.method !== 'POST') return methodNotAllowed();
  if (!card.assignee) return apiError(422, 'no_assignee', 'Esta tarea no tiene responsable a quien avisar.');
  if (!session.canSendMessages) return apiError(403, 'send_forbidden', 'Necesitas permiso para escribir en este canal para avisar.');
  const assigneeError = await assigneeAccessError({...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0}, session, card.assignee);
  if (assigneeError) return assigneeError;
  ctx.waitUntil(notifyAssignment(env, {
    board, card, actor: actorFrom(session), columnName: columnName(structure, card.columnId), retry: true,
  }));
  return json({card}, 202);
}

async function handleCards(route, request, url, env, ctx, session) {
  const board = await boardForSession(env, session);
  if (!board) return route.id ? cardNotFound() : json({cards: []});
  const structure = await loadKanbanStructure(env.DB, board.id);

  if (route.bulk) return createCardsBulk(request, env, ctx, session, board, structure);

  if (!route.id) {
    if (request.method === 'POST') return createCard(request, env, ctx, session, board, structure);
    if (request.method !== 'GET') return methodNotAllowed();
    const source = url.searchParams.get('source');
    if (source) {
      if (!/^planner:[^:]{1,128}$/.test(source)) return apiError(400, 'invalid_source', 'No se encontró la reunión de origen.');
      return cardsJson(env, session, {cards: await listKanbanCardsBySource(env.DB, board.id, `${source}:`)});
    }
    if (url.searchParams.get('archived') === '1') return cardsJson(env, session, {cards: await listArchivedKanbanCards(env.DB, board.id)});
    return cardsJson(env, session, {cards: await listKanbanCards(env.DB, board.id)});
  }

  const card = await loadKanbanCard(env.DB, board.id, route.id);
  if (!card) return cardNotFound();

  switch (route.action) {
    case null:
      if (request.method === 'GET') return cardsJson(env, session, {card});
      if (request.method === 'PATCH') return patchCard(request, env, ctx, session, board, structure, card);
      return methodNotAllowed();
    case 'move': return moveCard(request, env, session, board, structure, card);
    case 'archive': return archiveCard(request, env, session, board, card, true);
    case 'restore': return archiveCard(request, env, session, board, card, false);
    case 'thread': return openThread(request, env, ctx, session, board, card);
    case 'notify': return retryNotice(request, env, ctx, session, board, structure, card);
    default: return methodNotAllowed();
  }
}

/** Id propuesto por la Activity (UI optimista): null si no vino, false si es inválido. */
function clientId(value) {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' && CARD_ID_PATTERN.test(value) ? value : false;
}

function cleanColumnName(value) {
  const name = String(value ?? '').trim().slice(0, KANBAN_LIMITS.columnName);
  return name || null;
}

async function handleColumns(route, request, url, env, session) {
  const board = await ensureKanbanBoard(env.DB, session.guildId, session.channelId, session.userId);
  const {columns} = await loadKanbanStructure(env.DB, board.id);

  if (route.reorder) {
    if (request.method !== 'POST') return methodNotAllowed();
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const order = Array.isArray(body.payload.order) ? body.payload.order.map(String) : [];
    const known = columns.map(column => column.id);
    if (order.length !== known.length || new Set(order).size !== order.length || !order.every(id => known.includes(id))) {
      return apiError(409, 'columns_changed', 'Otra persona cambió las columnas. Revisa el tablero e inténtalo de nuevo.', {board: await freshBoardPayload(env, session)});
    }
    await reorderKanbanColumns(env.DB, board.id, order, session.userId);
    return json({board: await freshBoardPayload(env, session)});
  }

  if (!route.id) {
    if (request.method !== 'POST') return methodNotAllowed();
    if (columns.length >= KANBAN_LIMITS.columns) {
      return apiError(422, 'column_limit', `El tablero puede tener hasta ${KANBAN_LIMITS.columns} columnas.`);
    }
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const name = cleanColumnName(body.payload.name);
    if (!name) return apiError(422, 'name_required', 'La columna necesita un nombre.');
    const requestedId = clientId(body.payload.id);
    if (requestedId === false) return apiError(422, 'invalid_id', 'No se reconoce esa columna. Recarga el tablero e inténtalo de nuevo.');
    if (requestedId && columns.some(column => column.id === requestedId)) {
      return json({board: await freshBoardPayload(env, session), columnId: requestedId});
    }
    let id;
    try {
      id = await addKanbanColumn(env.DB, board.id, name, session.userId, requestedId || undefined);
    } catch (error) {
      if (isUniqueError(error)) return apiError(409, 'exists', 'Ese identificador ya está en uso.');
      throw error;
    }
    return json({board: await freshBoardPayload(env, session), columnId: id}, 201);
  }

  const column = columns.find(item => item.id === route.id);
  if (!column) return apiError(404, 'column_not_found', 'Esa columna ya no existe.', {board: await freshBoardPayload(env, session)});

  if (request.method === 'PATCH') {
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const {payload} = body;
    if ('name' in payload) {
      const name = cleanColumnName(payload.name);
      if (!name) return apiError(422, 'name_required', 'La columna necesita un nombre.');
      await renameKanbanColumn(env.DB, board.id, column.id, name, session.userId);
    }
    if (payload.isDone === true && !column.isDone) await setKanbanDoneColumn(env.DB, board.id, column.id, session.userId);
    if (payload.isDone === false && column.isDone) {
      return apiError(422, 'done_required', 'El tablero siempre necesita una columna «Hecho». Para cambiarla, marca otra columna como «Hecho».');
    }
    return json({board: await freshBoardPayload(env, session)});
  }

  if (request.method === 'DELETE') {
    if (column.isDone) return apiError(422, 'done_required', 'No puedes eliminar la columna «Hecho». Primero marca otra columna como «Hecho».');
    if (columns.length <= 1) return apiError(422, 'last_column', 'El tablero necesita al menos una columna.');
    const moveTo = url.searchParams.get('moveTo');
    const hasCards = await countKanbanCardsInColumn(env.DB, board.id, column.id) > 0;
    const target = columns.find(item => item.id === moveTo && item.id !== column.id);
    if (hasCards && !target) return apiError(422, 'move_target_required', 'Elige a qué columna mover las tareas de esta columna.');
    await deleteKanbanColumn(env.DB, board.id, column.id, hasCards ? target.id : null, session.userId);
    return json({board: await freshBoardPayload(env, session)});
  }

  return methodNotAllowed();
}

// Etiquetas y proyectos son la misma pieza: nombre + color, a nivel de tablero.
const LABEL_KINDS = {
  tags: {
    code: 'tag',
    idKey: 'tagId',
    maxItems: KANBAN_LIMITS.tags,
    maxName: KANBAN_LIMITS.tagName,
    add: addKanbanTag,
    update: updateKanbanTag,
    remove: deleteKanbanTag,
    text: {
      nameRequired: 'La etiqueta necesita un nombre.',
      invalidColor: 'Elige uno de los colores disponibles para la etiqueta.',
      exists: 'Ya existe una etiqueta con ese nombre.',
      limit: `El tablero puede tener hasta ${KANBAN_LIMITS.tags} etiquetas.`,
      invalidId: 'No se reconoce esa etiqueta. Recarga el tablero e inténtalo de nuevo.',
      notFound: 'Esa etiqueta ya no existe.',
    },
  },
  projects: {
    code: 'project',
    idKey: 'projectId',
    maxItems: KANBAN_LIMITS.projects,
    maxName: KANBAN_LIMITS.projectName,
    add: addKanbanProject,
    update: updateKanbanProject,
    remove: deleteKanbanProject,
    text: {
      nameRequired: 'El proyecto necesita un nombre.',
      invalidColor: 'Elige uno de los colores disponibles para el proyecto.',
      exists: 'Ya existe un proyecto con ese nombre.',
      limit: `El tablero puede tener hasta ${KANBAN_LIMITS.projects} proyectos.`,
      invalidId: 'No se reconoce ese proyecto. Recarga el tablero e inténtalo de nuevo.',
      notFound: 'Ese proyecto ya no existe.',
    },
  },
};

function cleanLabel(kind, payload, {partial}) {
  const label = {};
  if (!partial || 'name' in payload) {
    const name = String(payload.name ?? '').trim().slice(0, kind.maxName);
    if (!name) return {error: apiError(422, 'name_required', kind.text.nameRequired)};
    label.name = name;
  }
  if (!partial || 'color' in payload) {
    const color = payload.color ?? 'gray';
    if (!KANBAN_TAG_COLORS.includes(color)) return {error: apiError(422, 'invalid_color', kind.text.invalidColor)};
    label.color = color;
  }
  return {label};
}

function isUniqueError(error) {
  return /UNIQUE constraint failed/i.test(String(error?.message || error));
}

async function handleLabels(resource, route, request, env, session) {
  const kind = LABEL_KINDS[resource];
  const board = await ensureKanbanBoard(env.DB, session.guildId, session.channelId, session.userId);
  const items = (await loadKanbanStructure(env.DB, board.id))[resource];
  const duplicate = () => apiError(409, `${kind.code}_exists`, kind.text.exists);

  if (!route.id) {
    if (request.method !== 'POST') return methodNotAllowed();
    if (items.length >= kind.maxItems) return apiError(422, `${kind.code}_limit`, kind.text.limit);
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const parsed = cleanLabel(kind, body.payload, {partial: false});
    if (parsed.error) return parsed.error;
    const requestedId = clientId(body.payload.id);
    if (requestedId === false) return apiError(422, 'invalid_id', kind.text.invalidId);
    if (requestedId && items.some(item => item.id === requestedId)) {
      return json({board: await freshBoardPayload(env, session), [kind.idKey]: requestedId});
    }
    try {
      const id = await kind.add(env.DB, board.id, parsed.label, session.userId, requestedId || undefined);
      return json({board: await freshBoardPayload(env, session), [kind.idKey]: id}, 201);
    } catch (error) {
      if (isUniqueError(error)) return duplicate();
      throw error;
    }
  }

  if (!items.some(item => item.id === route.id)) return apiError(404, `${kind.code}_not_found`, kind.text.notFound);
  if (request.method === 'PATCH') {
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const parsed = cleanLabel(kind, body.payload, {partial: true});
    if (parsed.error) return parsed.error;
    try {
      await kind.update(env.DB, board.id, route.id, parsed.label, session.userId);
    } catch (error) {
      if (isUniqueError(error)) return duplicate();
      throw error;
    }
    return json({board: await freshBoardPayload(env, session)});
  }
  if (request.method === 'DELETE') {
    await kind.remove(env.DB, board.id, route.id, session.userId);
    return json({board: await freshBoardPayload(env, session)});
  }
  return methodNotAllowed();
}

async function routeKanbanApi(request, url, env, ctx) {
  const route = parseKanbanRoute(url.pathname);
  if (!route) return null;
  if (route.invalid) return apiError(404, 'invalid_route', 'Esta dirección de Tareas no existe. Vuelve al tablero desde Bardo.');

  const auth = await requireDocsSession(request, env);
  if (auth.error) return auth.error;
  const {session} = auth;
  if (!session.guildId || !session.channelId) return apiError(403, 'channel_required', 'Abre Bardo desde un canal de Discord.');
  if (session.privateSpace) {
    if (request.method === 'GET' && !['cards', 'board'].includes(route.resource)) return methodNotAllowed();
    if (request.method !== 'GET' && !canEditPrivateSpace(session.privateSpace)) {
      return apiError(403, 'forbidden', 'Solo puedes consultar las tareas de este espacio.');
    }
    if (route.action === 'thread' || route.action === 'notify') {
      return apiError(403, 'discord_only', 'Los hilos y los avisos solo están disponibles en Discord.');
    }
    session.canSendMessages = false;
  } else {
    if (!(await canUserViewChannel(env, session.guildId, session.userId, session.channelId))) {
      return apiError(403, 'forbidden', 'No tienes acceso a este canal en Discord.');
    }
    // Avisos, menciones e hilos los publica el bot: solo para quien puede escribir aquí.
    session.canSendMessages = await createDiscordPermissionChecker(env, session.guildId, session.userId)
      .canSendMessages(session.channelId);
  }

  if (route.resource === 'board') return handleBoard(request, url, env, session);
  if (route.resource === 'cards') return handleCards(route, request, url, env, ctx, session);
  if (route.resource === 'columns') return handleColumns(route, request, url, env, session);
  return handleLabels(route.resource, route, request, env, session);
}

export async function handleKanbanApi(request, url, env, ctx = {waitUntil: () => {}}) {
  try {
    return await routeKanbanApi(request, url, env, ctx);
  } catch (error) {
    if (isDiscordUnavailableError(error)) return discordUnavailableResponse(error);
    throw error;
  }
}
