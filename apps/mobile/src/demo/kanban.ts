// Demo de Tareas. EQUIPO: kanban.
// Las mismas rutas, códigos y formas de respuesta que src/kanban-api.js:
// tablero con rev y deltas (?since), tarjetas (CRUD, mover, archivar,
// restaurar, hilo, aviso, en bloque desde Reuniones), columnas, etiquetas y
// proyectos. Un tablero en memoria por canal.
import { generateKeyBetween as sharedKeyBetween, KANBAN_LIMITS, KANBAN_PRIORITIES, KANBAN_TAG_COLORS } from '@bardo/shared/kanban/kanban-shared.js';
import { DEMO_MEMBERS, DEMO_USER, topics, isoDay } from './seed';
import { demoChannelFor, unauthorized } from './app';
import { fail, ok, route, type DemoRequest } from './router';

type Json = Record<string, any>;

const keyBetween = (low: string | null, high: string | null): string => (sharedKeyBetween as (a: string | null, b: string | null) => string)(low, high);

interface DemoColumn { id: string; name: string; position: number; isDone: boolean }
interface DemoLabel { id: string; name: string; color: string }

interface DemoBoard {
  id: string;
  guildId: string;
  channelId: string;
  rev: number;
  nextNumber: number;
  columns: DemoColumn[];
  tags: DemoLabel[];
  projects: DemoLabel[];
  cards: Map<string, Json>;
}

const ACTIVE_CARDS_LIMIT = 500;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DISCORD_ID = /^\d{1,24}$/;

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${(counter += 1).toString(36)}`;

const ARCHIVED = 'Esta tarea está archivada. Puedes restaurarla desde «Tareas archivadas».';
const CONFLICT = 'Otra persona cambió esta tarea al mismo tiempo. Revisa sus cambios e inténtalo de nuevo.';
const BOARD_FULL = `El tablero llegó al máximo de ${ACTIVE_CARDS_LIMIT} tareas activas. Archiva las que ya no necesites para crear más.`;

function baseCard(board: DemoBoard | null, number: number, title: string, columnId: string, rank: string, extra: Json = {}): Json {
  const now = new Date().toISOString();
  return {
    id: `card-${number}`,
    number,
    columnId,
    rank,
    title,
    description: '',
    assignee: null,
    priority: 'normal',
    dueDate: null,
    tagIds: [],
    subtasks: [],
    docIds: [],
    projectId: null,
    sourceRef: null,
    messageId: null,
    threadId: null,
    threadPending: false,
    notifications: { channel: null, dm: null },
    version: 1,
    rev: board?.rev ?? 12,
    completedAt: null,
    archivedAt: null,
    createdAt: now,
    createdBy: DEMO_USER.id,
    updatedAt: now,
    updatedBy: DEMO_USER.id,
    ...extra,
  };
}

const ME = { id: DEMO_USER.id, name: 'Maxi' };
const CAMI = { id: '101', name: 'Cami' };
const DIEGO = { id: '102', name: 'Diego Fuentes' };

/** Tareas de ejemplo (también las usa Inicio a través de GET /api/kanban/board). */
function seedCards(): Json[] {
  const items: Array<[number, string, string, Json]> = [
    [14, 'Enviar el resumen de la investigación', 'doing', { assignee: ME, dueDate: isoDay(-2), priority: 'high', docIds: ['doc-investigacion'], tagIds: ['tag-research'], projectId: 'project-onboarding', subtasks: [{ id: 's1', text: 'Ordenar las notas', done: true }, { id: 's2', text: 'Escribir conclusiones', done: false }] }],
    [15, 'Revisar los textos del onboarding', 'todo', { assignee: ME, dueDate: isoDay(0), tagIds: ['tag-copy'], projectId: 'project-onboarding' }],
    [16, 'Preparar la demo para el equipo', 'review', { assignee: ME, dueDate: isoDay(2), priority: 'urgent', threadId: '7001' }],
    [17, 'Actualizar la guía de estilo con los ejemplos nuevos de la última revisión', 'todo', { assignee: ME, dueDate: isoDay(5), tagIds: ['tag-design', 'tag-copy'] }],
    [18, 'Planificar la retro del mes', 'todo', { assignee: ME, dueDate: isoDay(14), priority: 'low' }],
    [19, 'Ordenar el tablero', 'todo', { assignee: ME }],
    [20, 'Diseñar el ícono de la app', 'doing', { assignee: CAMI, dueDate: isoDay(1), tagIds: ['tag-design'], projectId: 'project-app' }],
    [22, 'Medir el tiempo de carga del tablero', 'todo', { assignee: DIEGO, projectId: 'project-app', description: 'Comparar con la versión web en el mismo canal.' }],
    [21, 'Publicar la beta', 'done', { assignee: ME, dueDate: isoDay(-5), completedAt: new Date().toISOString(), projectId: 'project-app' }],
  ];
  const ranks = new Map<string, string | null>();
  return items.map(([number, title, columnId, extra]) => {
    const rank = keyBetween(ranks.get(columnId) ?? null, null);
    ranks.set(columnId, rank);
    return baseCard(null, number, title, columnId, rank, extra);
  });
}

/** Compatibilidad: tareas iniciales del canal de demostración. */
export const demoCards = seedCards();

const boards = new Map<string, DemoBoard>();

function initialCards(channelId: string) {
  const topic = topics[channelId];
  if (!topic) return seedCards();
  return topic.slice(1).map((title, i) => baseCard(null, i + 1, title, i ? 'todo' : 'doing', 'a0', {
    id: 'card-' + channelId + '-' + (i + 1), assignee: i ? CAMI : ME,
    dueDate: isoDay(i + 1), docIds: ['plan-' + channelId],
  }));
}

export function channelCards(guildId: string, channelId: string) {
  return [...boardFor(guildId, channelId).cards.values()].filter(card => !card.archivedAt);
}

function boardFor(guildId: string, channelId: string): DemoBoard {
  let board = boards.get(channelId);
  if (!board) {
    board = {
      id: `board-${channelId}`,
      guildId,
      channelId,
      rev: 12,
      nextNumber: topics[channelId] ? 3 : 23,
      columns: [
        { id: 'todo', name: 'Por hacer', position: 0, isDone: false },
        { id: 'doing', name: 'En curso', position: 1, isDone: false },
        { id: 'review', name: 'En revisión', position: 2, isDone: false },
        { id: 'done', name: 'Hecho', position: 3, isDone: true },
      ],
      tags: [
        { id: 'tag-design', name: 'Diseño', color: 'purple' },
        { id: 'tag-copy', name: 'Textos', color: 'blue' },
        { id: 'tag-research', name: 'Investigación', color: 'green' },
      ],
      projects: [
        { id: 'project-app', name: 'App móvil', color: 'orange' },
        { id: 'project-onboarding', name: 'Onboarding', color: 'pink' },
      ],
      cards: new Map(initialCards(channelId).map(card => [card.id, card])),
    };
    boards.set(channelId, board);
  }
  return board;
}

export function otherTaskChannel(guildId: string, channelId: string, id: string) {
  return !boardFor(guildId, channelId).cards.has(id)
    && [...boards.values()].some(board => board.guildId === guildId && board.cards.has(id));
}

/** Vuelve al tablero inicial (pruebas). */
export function resetDemoKanban() {
  boards.clear();
}

function withBoard(handler: (request: DemoRequest, board: DemoBoard) => ReturnType<Parameters<typeof route>[2]>) {
  return (request: DemoRequest) => {
    const channel = demoChannelFor(request);
    if (!channel) return unauthorized();
    return handler(request, boardFor(channel.guildId, channel.channelId));
  };
}

function bump(board: DemoBoard) {
  board.rev += 1;
  return board.rev;
}

function touch(board: DemoBoard, card: Json) {
  card.version += 1;
  card.rev = bump(board);
  card.updatedAt = new Date().toISOString();
  card.updatedBy = DEMO_USER.id;
  return card;
}

const sortedColumns = (board: DemoBoard) => [...board.columns].sort((a, b) => a.position - b.position);

function boardPayload(board: DemoBoard) {
  return {
    id: board.id,
    rev: board.rev,
    guildId: board.guildId,
    channelId: board.channelId,
    columns: sortedColumns(board).map(column => ({ ...column })),
    tags: board.tags.map(tag => ({ ...tag })),
    projects: board.projects.map(project => ({ ...project })),
  };
}

const copy = (card: Json) => JSON.parse(JSON.stringify(card));
const active = (board: DemoBoard) => [...board.cards.values()].filter(card => !card.archivedAt);
const inColumn = (board: DemoBoard, columnId: string, exclude?: string) =>
  active(board).filter(card => card.columnId === columnId && card.id !== exclude).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.number - b.number));
const defaultColumn = (board: DemoBoard) => (sortedColumns(board).find(column => !column.isDone) || sortedColumns(board)[0])?.id || null;
const doneColumn = (board: DemoBoard) => board.columns.find(column => column.isDone)?.id || null;

function rankFor(board: DemoBoard, columnId: string, { afterId = null, beforeId = null }: { afterId?: string | null; beforeId?: string | null }, exclude?: string) {
  const list = inColumn(board, columnId, exclude);
  const after = afterId ? list.find(card => card.id === afterId) : null;
  const before = beforeId ? list.find(card => card.id === beforeId) : null;
  if (after || before) {
    const low = after ? after.rank : (list[list.indexOf(before!) - 1]?.rank ?? null);
    const high = before ? before.rank : (list[list.indexOf(after!) + 1]?.rank ?? null);
    try {
      return keyBetween(low, high);
    } catch {
      // Ranks fuera de orden: al final, como el rebalanceo del Worker.
    }
  }
  return keyBetween(list.at(-1)?.rank ?? null, null);
}

function cleanIds(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(String).filter(id => ID_PATTERN.test(id)))].slice(0, max);
}

/** cardFieldsFromPayload del Worker: valida y normaliza. */
function cardFields(board: DemoBoard, payload: Json, partial: boolean): { fields?: Json; error?: ReturnType<typeof fail> } {
  const fields: Json = {};
  const has = (key: string) => !partial || key in payload;
  if (has('title')) {
    const title = String(payload.title ?? '').trim();
    if (!title) return { error: fail(422, 'title_required', 'La tarea necesita un título.') };
    fields.title = title.slice(0, KANBAN_LIMITS.title);
  }
  if (has('description')) fields.description = String(payload.description ?? '').slice(0, KANBAN_LIMITS.description);
  if (has('priority')) {
    const priority = payload.priority ?? 'normal';
    if (!(KANBAN_PRIORITIES as string[]).includes(priority)) return { error: fail(422, 'invalid_priority', 'Elige una prioridad: baja, normal, alta o urgente.') };
    fields.priority = priority;
  }
  if (has('dueDate')) {
    const dueDate = payload.dueDate || null;
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return { error: fail(422, 'invalid_due_date', 'La fecha límite no es válida.') };
    fields.dueDate = dueDate;
  }
  if (has('tagIds')) fields.tagIds = cleanIds(payload.tagIds, KANBAN_LIMITS.tags).filter(id => board.tags.some(tag => tag.id === id));
  if (has('subtasks')) {
    const list = Array.isArray(payload.subtasks) ? payload.subtasks : [];
    fields.subtasks = list.slice(0, KANBAN_LIMITS.subtasks)
      .map((item: Json) => ({ id: String(item?.id || newId('subtask')), text: String(item?.text ?? '').trim().slice(0, KANBAN_LIMITS.subtaskText), done: Boolean(item?.done) }))
      .filter((item: Json) => item.text);
  }
  if (has('docIds')) fields.docIds = cleanIds(payload.docIds, KANBAN_LIMITS.docs);
  if (has('projectId')) {
    const projectId = payload.projectId ? String(payload.projectId) : null;
    fields.projectId = projectId && board.projects.some(project => project.id === projectId) ? projectId : null;
  }
  if (has('assigneeId')) {
    const assigneeId = payload.assigneeId ? String(payload.assigneeId).trim() : '';
    if (!assigneeId) fields.assignee = null;
    else {
      if (!DISCORD_ID.test(assigneeId)) return { error: fail(422, 'invalid_assignee', 'Elige a un miembro del servidor.') };
      fields.assignee = { id: assigneeId, name: String(payload.assigneeName ?? '').trim().slice(0, KANBAN_LIMITS.assigneeName) || 'Miembro' };
    }
  }
  return { fields };
}

/** Los avisos de asignación de la demo siempre «se envían». */
function notifyFields(card: Json) {
  if (!card.assignee) return;
  const isMember = DEMO_MEMBERS.some(member => member.id === card.assignee.id);
  card.notifications = {
    channel: { status: 'sent', errorCode: null },
    dm: card.assignee.id === DEMO_USER.id ? null : { status: isMember ? 'sent' : 'failed', errorCode: isMember ? null : 'dm_closed' },
  };
}

function applyCompletion(board: DemoBoard, card: Json) {
  const done = doneColumn(board);
  if (card.columnId === done) card.completedAt = card.completedAt || new Date().toISOString();
  else card.completedAt = null;
}

const cardNotFound = () => fail(404, 'card_not_found', 'Esa tarea ya no existe.');

// --- Tablero -----------------------------------------------------------------

route('GET', '/api/kanban/board', withBoard((request, board) => {
  const since = /^\d+$/.test(request.query.since || '') ? Number(request.query.since) : null;
  const wantsCapabilities = request.query.capabilities === '1';
  if (since !== null && since === board.rev && !wantsCapabilities) return ok({ unchanged: true, rev: board.rev });
  const full = since === null || since > board.rev;
  const cards = [...board.cards.values()].filter(card => (full ? !card.archivedAt : card.rev > since!)).map(copy);
  return ok({
    board: boardPayload(board),
    cards,
    full,
    ...(wantsCapabilities ? { capabilities: { threadsSupported: true, canCreateThreads: true, canPostMessages: true, missingPermissions: [] } } : {}),
  });
}));

// --- Tarjetas ----------------------------------------------------------------

route('GET', '/api/kanban/cards', withBoard((request, board) => {
  const source = request.query.source;
  if (source) {
    if (!/^planner:[^:]{1,128}$/.test(source)) return fail(400, 'invalid_source', 'No se encontró la reunión de origen.');
    return ok({ cards: [...board.cards.values()].filter(card => String(card.sourceRef || '').startsWith(`${source}:`)).map(copy) });
  }
  if (request.query.archived === '1') {
    return ok({ cards: [...board.cards.values()].filter(card => card.archivedAt).sort((a, b) => (a.archivedAt < b.archivedAt ? 1 : -1)).map(copy) });
  }
  return ok({ cards: active(board).map(copy) });
}));

route('POST', '/api/kanban/cards', withBoard((request, board) => {
  const payload: Json = request.body || {};
  const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : newId('card');
  if (!ID_PATTERN.test(id)) return fail(422, 'invalid_id', 'No se reconoce esa tarea. Recarga el tablero e inténtalo de nuevo.');
  const existing = board.cards.get(id);
  if (existing) return ok({ card: copy(existing) });
  if (active(board).length >= ACTIVE_CARDS_LIMIT) return fail(422, 'board_full', BOARD_FULL);
  const parsed = cardFields(board, payload, false);
  if (parsed.error) return parsed.error;
  const columnId = payload.columnId && board.columns.some(column => column.id === payload.columnId) ? payload.columnId : defaultColumn(board)!;
  const rank = rankFor(board, columnId, { afterId: payload.afterId || null, beforeId: payload.beforeId || null });
  const card = baseCard(board, board.nextNumber, parsed.fields!.title, columnId, rank, { ...parsed.fields, id, rev: bump(board), sourceRef: null });
  board.nextNumber += 1;
  applyCompletion(board, card);
  notifyFields(card);
  board.cards.set(id, card);
  return ok({ card: copy(card) }, 201);
}));

route('POST', '/api/kanban/cards/bulk', withBoard((request, board) => {
  const { source, cards: items, columnId: requested } = (request.body || {}) as Json;
  const sessionId = source?.type === 'planner' ? String(source.sessionId || '').trim().slice(0, 128) : '';
  if (!sessionId) return fail(422, 'invalid_source', 'No se encontró la reunión de origen. Ábrela de nuevo e inténtalo otra vez.');
  if (!Array.isArray(items) || !items.length) return fail(422, 'no_cards', 'Elige al menos un acuerdo.');
  if (items.length > 30) return fail(422, 'too_many_cards', 'Puedes crear hasta 30 tareas a la vez.');
  if (active(board).length + items.length > ACTIVE_CARDS_LIMIT) return fail(422, 'board_full', BOARD_FULL);
  const prefix = `planner:${sessionId}:`;
  const columnId = requested && board.columns.some(column => column.id === requested) ? requested : defaultColumn(board)!;
  const prepared: Json[] = [];
  for (const item of items) {
    const sourceRef = String(item?.sourceRef || '');
    if (!sourceRef.startsWith(prefix) || sourceRef.length > 300) return fail(422, 'invalid_source', 'Uno de los acuerdos no pertenece a esta reunión. Cierra la ventana e inténtalo de nuevo.');
    const parsed = cardFields(board, item, false);
    if (parsed.error) return parsed.error;
    prepared.push({ ...parsed.fields, sourceRef });
  }
  const created: Json[] = [];
  const existing: Json[] = [];
  for (const fields of prepared) {
    const found = [...board.cards.values()].find(card => card.sourceRef === fields.sourceRef);
    if (found) {
      existing.push(copy(found));
      continue;
    }
    const id = newId('card');
    const card = baseCard(board, board.nextNumber, fields.title, columnId, rankFor(board, columnId, {}), { ...fields, id, rev: bump(board) });
    board.nextNumber += 1;
    notifyFields(card);
    board.cards.set(id, card);
    created.push(copy(card));
  }
  return ok({ created, existing }, created.length ? 201 : 200);
}));

route('GET', '/api/kanban/cards/:id', withBoard((request, board) => {
  const card = board.cards.get(request.params.id);
  return card ? ok({ card: copy(card) }) : cardNotFound();
}));

route('PATCH', '/api/kanban/cards/:id', withBoard((request, board) => {
  const card = board.cards.get(request.params.id);
  if (!card) return cardNotFound();
  const payload: Json = request.body || {};
  if (card.archivedAt) return fail(410, 'archived', ARCHIVED, { card: copy(card) });
  const baseVersion = Number.isInteger(payload.baseVersion) ? payload.baseVersion : null;
  if (baseVersion !== null && baseVersion !== card.version) return fail(409, 'conflict', CONFLICT, { card: copy(card) });
  const parsed = cardFields(board, payload, true);
  if (parsed.error) return parsed.error;
  const assigneeChanged = 'assignee' in parsed.fields! && (parsed.fields!.assignee?.id || null) !== (card.assignee?.id || null);
  Object.assign(card, parsed.fields);
  if (assigneeChanged) notifyFields(card);
  touch(board, card);
  return ok({ card: copy(card) });
}));

function cardAction(path: string, handler: (request: DemoRequest, board: DemoBoard, card: Json) => ReturnType<typeof ok>) {
  route('POST', `/api/kanban/cards/:id/${path}`, withBoard((request, board) => {
    const card = board.cards.get(request.params.id);
    return card ? handler(request, board, card) : cardNotFound();
  }));
}

cardAction('move', (request, board, card) => {
  if (card.archivedAt) return fail(410, 'archived', ARCHIVED, { card: copy(card) });
  const { columnId, afterId = null, beforeId = null } = (request.body || {}) as Json;
  if (!board.columns.some(column => column.id === columnId)) return fail(404, 'column_not_found', 'Esa columna ya no existe.', { card: copy(card) });
  card.rank = rankFor(board, columnId, { afterId, beforeId }, card.id);
  card.columnId = columnId;
  applyCompletion(board, card);
  touch(board, card);
  return ok({ card: copy(card) });
});

cardAction('archive', (_request, board, card) => {
  card.archivedAt = card.archivedAt || new Date().toISOString();
  touch(board, card);
  return ok({ card: copy(card) });
});

cardAction('restore', (_request, board, card) => {
  if (card.archivedAt && active(board).length >= ACTIVE_CARDS_LIMIT) return fail(422, 'board_full', BOARD_FULL);
  card.archivedAt = null;
  if (!board.columns.some(column => column.id === card.columnId)) card.columnId = defaultColumn(board);
  touch(board, card);
  return ok({ card: copy(card) });
});

cardAction('thread', (_request, board, card) => {
  if (card.threadId) return ok({ card: copy(card) });
  if (card.archivedAt) return fail(410, 'archived', ARCHIVED, { card: copy(card) });
  card.threadId = String(7000 + card.number);
  card.threadPending = false;
  touch(board, card);
  return ok({ card: copy(card) });
});

cardAction('notify', (_request, board, card) => {
  if (!card.assignee) return fail(422, 'no_assignee', 'Esta tarea no tiene responsable a quien avisar.');
  notifyFields(card);
  touch(board, card);
  return ok({ card: copy(card) }, 202);
});

// --- Columnas ----------------------------------------------------------------

const cleanColumnName = (value: unknown) => String(value ?? '').trim().slice(0, KANBAN_LIMITS.columnName) || null;

route('POST', '/api/kanban/columns/reorder', withBoard((request, board) => {
  const order = Array.isArray(request.body?.order) ? (request.body.order as unknown[]).map(String) : [];
  const known = board.columns.map(column => column.id);
  if (order.length !== known.length || new Set(order).size !== order.length || !order.every(id => known.includes(id))) {
    return fail(409, 'columns_changed', 'Otra persona cambió las columnas. Revisa el tablero e inténtalo de nuevo.', { board: boardPayload(board) });
  }
  order.forEach((id, position) => {
    board.columns.find(column => column.id === id)!.position = position;
  });
  bump(board);
  return ok({ board: boardPayload(board) });
}));

route('POST', '/api/kanban/columns', withBoard((request, board) => {
  if (board.columns.length >= KANBAN_LIMITS.columns) return fail(422, 'column_limit', `El tablero puede tener hasta ${KANBAN_LIMITS.columns} columnas.`);
  const name = cleanColumnName(request.body?.name);
  if (!name) return fail(422, 'name_required', 'La columna necesita un nombre.');
  const requested = request.body?.id;
  if (requested && !ID_PATTERN.test(String(requested))) return fail(422, 'invalid_id', 'No se reconoce esa columna. Recarga el tablero e inténtalo de nuevo.');
  if (requested && board.columns.some(column => column.id === requested)) return ok({ board: boardPayload(board), columnId: requested });
  const id = requested ? String(requested) : newId('column');
  board.columns.push({ id, name, position: Math.max(-1, ...board.columns.map(column => column.position)) + 1, isDone: false });
  bump(board);
  return ok({ board: boardPayload(board), columnId: id }, 201);
}));

route('PATCH', '/api/kanban/columns/:id', withBoard((request, board) => {
  const column = board.columns.find(item => item.id === request.params.id);
  if (!column) return fail(404, 'column_not_found', 'Esa columna ya no existe.', { board: boardPayload(board) });
  const payload: Json = request.body || {};
  if ('name' in payload) {
    const name = cleanColumnName(payload.name);
    if (!name) return fail(422, 'name_required', 'La columna necesita un nombre.');
    column.name = name;
  }
  if (payload.isDone === true && !column.isDone) {
    board.columns.forEach(item => (item.isDone = item.id === column.id));
    for (const card of active(board)) {
      const before = card.completedAt;
      applyCompletion(board, card);
      if (before !== card.completedAt) touch(board, card);
    }
  }
  if (payload.isDone === false && column.isDone) {
    return fail(422, 'done_required', 'El tablero siempre necesita una columna «Hecho». Para cambiarla, marca otra columna como «Hecho».');
  }
  bump(board);
  return ok({ board: boardPayload(board) });
}));

route('DELETE', '/api/kanban/columns/:id', withBoard((request, board) => {
  const column = board.columns.find(item => item.id === request.params.id);
  if (!column) return fail(404, 'column_not_found', 'Esa columna ya no existe.', { board: boardPayload(board) });
  if (column.isDone) return fail(422, 'done_required', 'No puedes eliminar la columna «Hecho». Primero marca otra columna como «Hecho».');
  if (board.columns.length <= 1) return fail(422, 'last_column', 'El tablero necesita al menos una columna.');
  const cards = [...board.cards.values()].filter(card => card.columnId === column.id);
  const target = board.columns.find(item => item.id === request.query.moveTo && item.id !== column.id);
  if (cards.some(card => !card.archivedAt) && !target) return fail(422, 'move_target_required', 'Elige a qué columna mover las tareas de esta columna.');
  for (const card of cards) {
    if (!target) continue;
    card.rank = rankFor(board, target.id, {}, card.id);
    card.columnId = target.id;
    applyCompletion(board, card);
    touch(board, card);
  }
  board.columns = board.columns.filter(item => item.id !== column.id);
  sortedColumns(board).forEach((item, position) => (item.position = position));
  bump(board);
  return ok({ board: boardPayload(board) });
}));

// --- Etiquetas y proyectos ---------------------------------------------------

const LABEL_KINDS = {
  tags: {
    code: 'tag', idKey: 'tagId', maxItems: KANBAN_LIMITS.tags, maxName: KANBAN_LIMITS.tagName, cardKey: 'tagIds',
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
    code: 'project', idKey: 'projectId', maxItems: KANBAN_LIMITS.projects, maxName: KANBAN_LIMITS.projectName, cardKey: 'projectId',
    text: {
      nameRequired: 'El proyecto necesita un nombre.',
      invalidColor: 'Elige uno de los colores disponibles para el proyecto.',
      exists: 'Ya existe un proyecto con ese nombre.',
      limit: `El tablero puede tener hasta ${KANBAN_LIMITS.projects} proyectos.`,
      invalidId: 'No se reconoce ese proyecto. Recarga el tablero e inténtalo de nuevo.',
      notFound: 'Ese proyecto ya no existe.',
    },
  },
} as const;

for (const resource of ['tags', 'projects'] as const) {
  const kind = LABEL_KINDS[resource];
  const list = (board: DemoBoard) => board[resource];
  const clean = (payload: Json, partial: boolean): { label?: Partial<DemoLabel>; error?: ReturnType<typeof fail> } => {
    const label: Partial<DemoLabel> = {};
    if (!partial || 'name' in payload) {
      const name = String(payload.name ?? '').trim().slice(0, kind.maxName);
      if (!name) return { error: fail(422, 'name_required', kind.text.nameRequired) };
      label.name = name;
    }
    if (!partial || 'color' in payload) {
      const color = payload.color ?? 'gray';
      if (!(KANBAN_TAG_COLORS as string[]).includes(color)) return { error: fail(422, 'invalid_color', kind.text.invalidColor) };
      label.color = color;
    }
    return { label };
  };
  const duplicateOf = (board: DemoBoard, name: string | undefined, exceptId?: string) =>
    Boolean(name) && list(board).some(item => item.id !== exceptId && item.name.toLowerCase() === name!.toLowerCase());

  route('POST', `/api/kanban/${resource}`, withBoard((request, board) => {
    if (list(board).length >= kind.maxItems) return fail(422, `${kind.code}_limit`, kind.text.limit);
    const parsed = clean(request.body || {}, false);
    if (parsed.error) return parsed.error;
    const requested = request.body?.id;
    if (requested && !ID_PATTERN.test(String(requested))) return fail(422, 'invalid_id', kind.text.invalidId);
    if (requested && list(board).some(item => item.id === requested)) return ok({ board: boardPayload(board), [kind.idKey]: requested });
    if (duplicateOf(board, parsed.label!.name)) return fail(409, `${kind.code}_exists`, kind.text.exists);
    const id = requested ? String(requested) : newId(kind.code);
    list(board).push({ id, name: parsed.label!.name!, color: parsed.label!.color! });
    bump(board);
    return ok({ board: boardPayload(board), [kind.idKey]: id }, 201);
  }));

  route('PATCH', `/api/kanban/${resource}/:id`, withBoard((request, board) => {
    const item = list(board).find(entry => entry.id === request.params.id);
    if (!item) return fail(404, `${kind.code}_not_found`, kind.text.notFound);
    const parsed = clean(request.body || {}, true);
    if (parsed.error) return parsed.error;
    if (duplicateOf(board, parsed.label!.name, item.id)) return fail(409, `${kind.code}_exists`, kind.text.exists);
    Object.assign(item, parsed.label);
    bump(board);
    return ok({ board: boardPayload(board) });
  }));

  route('DELETE', `/api/kanban/${resource}/:id`, withBoard((request, board) => {
    const id = request.params.id;
    if (!list(board).some(entry => entry.id === id)) return fail(404, `${kind.code}_not_found`, kind.text.notFound);
    board[resource] = list(board).filter(entry => entry.id !== id);
    // Las tareas que la usaban la pierden (como el Worker).
    for (const card of board.cards.values()) {
      if (resource === 'tags' && card.tagIds?.includes(id)) {
        card.tagIds = card.tagIds.filter((tagId: string) => tagId !== id);
        touch(board, card);
      }
      if (resource === 'projects' && card.projectId === id) {
        card.projectId = null;
        touch(board, card);
      }
    }
    bump(board);
    return ok({ board: boardPayload(board) });
  }));
}
