// Tareas: piezas puras del módulo (sin React ni nativo), probadas en
// tests/kanban. La lógica del tablero (cola, ranks, filtros) viene tal cual de
// la web vía @bardo/shared/kanban/*; aquí solo lo que en la web vive mezclado
// con JSX (kanban-ui.jsx, kanban-due.jsx, KanbanModule.jsx, KanbanBoard.jsx).
import { formatDueDate as sharedFormatDueDate, KANBAN_TAG_COLORS } from '@bardo/shared/kanban/kanban-shared.js';

export type KanbanColor = 'gray' | 'blue' | 'green' | 'yellow' | 'orange' | 'red' | 'purple' | 'pink';

export interface KanbanColumn {
  id: string;
  name: string;
  position: number;
  isDone: boolean;
  pending?: boolean;
}

export interface KanbanLabel {
  id: string;
  name: string;
  color: KanbanColor | string;
  pending?: boolean;
}

export interface KanbanSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface KanbanNotice {
  status: string;
  errorCode?: string | null;
}

export interface KanbanCard {
  id: string;
  number: number;
  columnId: string;
  rank: string;
  title: string;
  description?: string;
  assignee: { id: string; name: string } | null;
  priority: 'low' | 'normal' | 'high' | 'urgent' | string;
  dueDate: string | null;
  tagIds?: string[];
  subtasks?: KanbanSubtask[];
  docIds?: string[];
  projectId?: string | null;
  threadId?: string | null;
  threadPending?: boolean;
  notifications?: { channel?: KanbanNotice | null; dm?: KanbanNotice | null } | null;
  version?: number;
  rev?: number;
  archivedAt?: string | null;
  pending?: boolean;
  sourceRef?: string | null;
}

export interface KanbanBoard {
  id: string;
  guildId: string | null;
  channelId: string | null;
  columns: KanbanColumn[];
  tags: KanbanLabel[];
  projects: KanbanLabel[];
}

export interface KanbanCapabilities {
  threadsSupported?: boolean;
  canCreateThreads?: boolean;
  canPostMessages?: boolean;
  missingPermissions?: string[];
  unknown?: boolean;
}

export type KanbanStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

export interface KanbanSnapshot {
  view: { board: KanbanBoard | null; cards: Record<string, KanbanCard> };
  server: unknown;
  pendingCount: number;
  capabilities: KanbanCapabilities | null;
  status: KanbanStatus;
  loaded: boolean;
  loadError: { status?: number; message?: string; code?: string | null } | null;
  remote: boolean;
}

export type KanbanFilter = 'all' | 'mine' | 'overdue';

// ---------------------------------------------------------------------------
// Copias (mismas palabras que la web).

export const FILTER_LABELS: Record<KanbanFilter, string> = { all: 'Todas', mine: 'Mías', overdue: 'Vencidas' };

/** KanbanModule.jsx:53-57 */
export const STATUS_TEXT: Partial<Record<KanbanStatus, string>> = {
  saving: 'Guardando…',
  offline: 'Sin conexión · tus cambios se guardarán al reconectar',
  error: 'No se pudieron guardar los cambios',
};

/** KanbanModule.jsx:59-62 */
export const THREAD_ERRORS: Record<string, string> = {
  threads_unsupported: 'Los hilos solo se pueden crear en canales de texto, no en canales de voz.',
  bot_missing_permissions: 'Bardo necesita permiso para crear hilos públicos en este canal. Pídeselo a quien administra el servidor.',
};

/** KanbanCardDialog.jsx:54-60 */
export const NOTICE_ERRORS: Record<string, string> = {
  missing_permissions: 'Bardo no tiene permiso para enviar mensajes en este canal.',
  dm_closed: 'La persona tiene cerrados los mensajes directos.',
  rate_limited: 'Discord pidió esperar un momento.',
  discord_unavailable: 'Discord no respondió.',
  bot_not_configured: 'El bot de Bardo no está configurado.',
};

export function noticeProblems(card: Pick<KanbanCard, 'notifications'>): string[] {
  const problems: string[] = [];
  const { channel, dm } = card.notifications || {};
  if (channel?.status === 'failed') problems.push(`No se pudo avisar en el canal. ${NOTICE_ERRORS[channel.errorCode || ''] || 'Discord rechazó el mensaje.'}`);
  if (dm?.status === 'failed') problems.push(`No se pudo enviar el mensaje directo a la persona responsable. ${NOTICE_ERRORS[dm.errorCode || ''] || 'Discord rechazó el mensaje.'}`);
  return problems;
}

// ---------------------------------------------------------------------------
// Colores (kanban-ui.jsx:16-30): los de Discord, iguales en claro y oscuro.

export const TAG_COLOR_HEX: Record<KanbanColor, string> = {
  gray: '#949BA4',
  blue: '#5865F2',
  green: '#57F287',
  yellow: '#FEE75C',
  orange: '#E67E22',
  red: '#ED4245',
  purple: '#9B59B6',
  pink: '#EB459E',
};

export const TAG_COLOR_LABELS: Record<KanbanColor, string> = {
  gray: 'Gris', blue: 'Azul', green: 'Verde', yellow: 'Amarillo',
  orange: 'Naranja', red: 'Rojo', purple: 'Morado', pink: 'Rosado',
};

export const TAG_COLORS = KANBAN_TAG_COLORS as KanbanColor[];

export const labelHex = (color: string | null | undefined) => TAG_COLOR_HEX[(color || 'gray') as KanbanColor] || TAG_COLOR_HEX.gray;

/** Primer color que nadie usa todavía (kanban-ui.jsx:110-113). */
export function nextLabelColor(items: Array<{ color: string }> = []): KanbanColor {
  const used = new Set(items.map(item => item.color));
  return TAG_COLORS.find(color => color !== 'gray' && !used.has(color)) || 'blue';
}

/** planner/PlannerMemberPicker.jsx:38 */
export const DISCORD_PALETTES = ['#5865F2', '#57F287', '#FEE75C', '#EB459E', '#00A8FC', '#ED4245', '#9B59B6', '#E67E22'];

/** Color estable por id (kanban-ui.jsx:32-35). */
export function hashColor(seed = '') {
  const total = [...String(seed)].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return DISCORD_PALETTES[total % DISCORD_PALETTES.length];
}

/** Agrega opacidad a un color hex (#RGB, #RRGGBB) o rgba(); multiplica el alfa existente. */
export function withAlpha(color: string, alpha: number): string {
  const value = color.trim();
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (rgba) {
    const base = rgba[4] === undefined ? 1 : Number(rgba[4]);
    return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${round(base * alpha)})`;
  }
  let hex = value.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(char => char + char).join('');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return value;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const base = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return `rgba(${r}, ${g}, ${b}, ${round(base * alpha)})`;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------------
// Fechas

/**
 * formatDueDate de la web + normalización para Hermes: el Intl de iOS puede
 * devolver «12 dic.» o «12 de dic.»; la web muestra «12 dic».
 */
export function formatDue(dueDate: string | null | undefined, today: string): string {
  if (!dueDate) return '';
  const raw = String(sharedFormatDueDate(dueDate, today) || '');
  return raw.replace(/\s+de\s+/g, ' ').replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

/** kanban-due.jsx:5-10 */
export function dueState(card: Pick<KanbanCard, 'dueDate' | 'columnId'>, today: string, doneId: string | null): 'overdue' | 'today' | 'neutral' {
  if (!card.dueDate || card.columnId === doneId) return 'neutral';
  if (card.dueDate < today) return 'overdue';
  if (card.dueDate === today) return 'today';
  return 'neutral';
}

/** Date local (mediodía, para no saltar de día con la zona) desde «YYYY-MM-DD». */
export function dateFromIso(iso: string | null | undefined): Date {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date();
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

/** «YYYY-MM-DD» del día que eligió la persona en el calendario (fecha local). */
export function isoFromDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------
// Tarjeta

export function subtaskProgress(card: Pick<KanbanCard, 'subtasks'>) {
  const total = card.subtasks?.length || 0;
  const done = card.subtasks?.filter(item => item.done).length || 0;
  return { total, done };
}

export function discordThreadUrl(card: Pick<KanbanCard, 'threadId'> | null | undefined, guildId: string | null | undefined) {
  if (!card?.threadId || !guildId) return null;
  return `https://discord.com/channels/${guildId}/${card.threadId}`;
}

/** «Vencida, 12 dic» / «Vence Hoy»: lo que la web deja en sr-only. */
export function dueAccessibilityLabel(card: Pick<KanbanCard, 'dueDate' | 'columnId'>, today: string, doneId: string | null) {
  if (!card.dueDate) return '';
  const label = formatDue(card.dueDate, today);
  return dueState(card, today, doneId) === 'overdue' ? `Vencida, ${label}` : `Vence ${label}`;
}

/** Nombre accesible de la tarjeta: el botón de la web + lo que su cuerpo dice en sr-only. */
export function cardAccessibilityLabel(card: KanbanCard, today: string, doneId: string | null, extras: { project?: string | null; tags?: string[] } = {}) {
  const parts = [`Abrir tarea #${card.number}: ${card.title}`];
  if (extras.project) parts.push(`Proyecto: ${extras.project}`);
  if (extras.tags?.length) parts.push(`Etiquetas: ${extras.tags.join(', ')}`);
  if (card.priority === 'high') parts.push('Prioridad alta');
  if (card.priority === 'urgent') parts.push('Prioridad urgente');
  if (card.dueDate) parts.push(dueAccessibilityLabel(card, today, doneId));
  const { total, done } = subtaskProgress(card);
  if (total) parts.push(`Subtareas: ${done} de ${total}`);
  if (card.threadId) parts.push('Tiene hilo en Discord');
  if (card.assignee) parts.push(`Responsable: ${card.assignee.name}`);
  return parts.join('. ');
}

// ---------------------------------------------------------------------------
// Tablero

/** Ids por columna, en orden de rank (KanbanBoard.jsx:53-58). */
export function itemsByColumn(columns: KanbanColumn[], cards: Record<string, KanbanCard>): Record<string, string[]> {
  const map: Record<string, string[]> = Object.fromEntries(columns.map(column => [column.id, [] as string[]]));
  const sorted = Object.values(cards).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.id < b.id ? -1 : 1));
  for (const card of sorted) map[card.columnId]?.push(card.id);
  return map;
}

export const PAGE_SIZE = 12;

export function visibleIds(ids: string[], limit = PAGE_SIZE, recent: string[] = []) {
  if (ids.length <= limit) return ids;
  return ids.filter((id, index) => index < limit || recent.includes(id));
}

// El índice del gesto corresponde a filas montadas. Anclar en la lista completa
// evita desplazar tareas ocultas al reordenar el final de una página.
export function boardIndex(all: string[], shown: string[], index: number) {
  const next = shown[index];
  if (next && all.includes(next)) return all.indexOf(next);
  const previous = shown[index - 1];
  return previous && all.includes(previous) ? all.indexOf(previous) + 1 : Math.min(index, all.length);
}

export function countsByColumn(cards: Record<string, KanbanCard>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const card of Object.values(cards)) counts[card.columnId] = (counts[card.columnId] || 0) + 1;
  return counts;
}

/**
 * Vecinos al soltar `id` en `index` de la lista `targetIds` (la lista visible
 * sin la tarjeta) y si el lugar es el mismo de antes (KanbanBoard.jsx:114-137):
 * en ese caso no se llama a la API.
 */
export function dropPosition({ id, fromColumnId, toColumnId, targetIds, index, originalIds }: {
  id: string;
  fromColumnId: string;
  toColumnId: string;
  /** Ids visibles de la columna destino, sin `id`. */
  targetIds: string[];
  index: number;
  /** Ids visibles de la columna de origen antes de arrastrar (con `id`). */
  originalIds: string[];
}): { afterId: string | null; beforeId: string | null; unchanged: boolean } {
  const list = targetIds.filter(item => item !== id);
  const clamped = Math.max(0, Math.min(index, list.length));
  const afterId = list[clamped - 1] ?? null;
  const beforeId = list[clamped] ?? null;
  const originalIndex = originalIds.indexOf(id);
  const unchanged = fromColumnId === toColumnId
    && (originalIndex > 0 ? originalIds[originalIndex - 1] : null) === afterId
    && (originalIndex !== -1 && originalIndex < originalIds.length - 1 ? originalIds[originalIndex + 1] : null) === beforeId;
  return { afterId, beforeId, unchanged };
}

/**
 * Índice de inserción en una columna para una posición vertical `y` (en el
 * sistema de la lista, ya sumado su scroll). Igual que la web: pasa debajo de
 * una tarjeta cuando el punto cruza su mitad.
 */
export function insertionIndex(heights: number[], y: number, gap: number) {
  'worklet';
  let top = 0;
  for (let index = 0; index < heights.length; index += 1) {
    const middle = top + heights[index] / 2;
    if (y < middle) return index;
    top += heights[index] + gap;
  }
  return heights.length;
}

/** Posición vertical (en la lista) de la línea de inserción para `index`. */
export function insertionOffset(heights: number[], index: number, gap: number) {
  'worklet';
  let top = 0;
  for (let i = 0; i < Math.min(index, heights.length); i += 1) top += heights[i] + gap;
  return index > 0 ? top - gap / 2 : 0;
}

/** Geometría del tablero (styles.source.css:407-446). Teléfono < 768: carrusel. */
export function boardGeometry(width: number, columnCount: number) {
  const phone = width < 768;
  if (phone) {
    const gutter = 16;
    const gap = 10;
    const columnWidth = Math.max(220, width - gutter * 2 - 28);
    const addWidth = Math.round((width - gutter * 2) * 0.6);
    const offsets = Array.from({ length: columnCount + 1 }, (_, index) => index * (columnWidth + gap));
    return { phone, gutter, gap, columnWidth, addWidth, offsets };
  }
  const gutter = Math.max(16, (width - 1480) / 2 + 16);
  const gap = 12;
  const columnWidth = 272;
  const addWidth = 220;
  const offsets = Array.from({ length: columnCount + 1 }, (_, index) => index * (columnWidth + gap));
  return { phone, gutter, gap, columnWidth, addWidth, offsets };
}

/** Etiqueta del filtro activo (KanbanModule.jsx:352-363). */
export function filterSummary(filter: KanbanFilter, tagFilter: string | null) {
  if (filter === 'mine') return 'Solo tus tareas';
  if (filter === 'overdue') return 'Solo tareas vencidas';
  return tagFilter ? 'Filtrado por etiqueta' : 'Filtrado por proyecto';
}

/** Texto del vacío de una columna (KanbanColumn.jsx:214-218). */
export function emptyColumnText(column: Pick<KanbanColumn, 'isDone'>, filtered: boolean, totalCount: number) {
  if (filtered && totalCount > 0) return 'Ninguna tarea coincide con el filtro.';
  return column.isDone ? 'Arrastra aquí las tareas terminadas.' : 'Sin tareas por ahora.';
}

/** Aviso al eliminar un proyecto (KanbanDialogs.jsx:356-363). */
export function projectRemoveNotice(projectId: string, cards: Record<string, KanbanCard>) {
  const count = Object.values(cards).filter(card => card.projectId === projectId).length;
  if (count === 0) return 'Ninguna tarea activa lo usa. No se puede deshacer.';
  return `${count === 1 ? 'Su tarea no se borra: quedará' : `Sus ${count} tareas no se borran: quedarán`} sin proyecto. No se puede deshacer.`;
}

/** Descripción del diálogo de eliminar columna (KanbanDialogs.jsx:66-70). */
export function deleteColumnDescription(cardCount: number) {
  return cardCount > 0
    ? `${cardCount === 1 ? 'Su tarea se moverá' : `Sus ${cardCount} tareas se moverán`} a la columna que elijas.`
    : 'La columna está vacía, así que no se mueve ninguna tarea.';
}

/** Motivo por el que no se puede crear un hilo (KanbanCardDialog.jsx:406-412). */
export function threadDisabledReason(remote: boolean, capabilities: KanbanCapabilities | null) {
  if (!remote) return 'Disponible al abrir Bardo en Discord.';
  if (capabilities?.threadsSupported === false) return 'Los hilos solo se pueden crear en canales de texto, no en canales de voz.';
  if (capabilities?.canCreateThreads === false && capabilities?.missingPermissions?.length) {
    return `Bardo necesita estos permisos en el canal: ${capabilities.missingPermissions.join(', ')}. Pídeselos a quien administra el servidor.`;
  }
  return null;
}

/** Busca sin tildes ni mayúsculas (cmdk de la web). */
export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es').trim();
}
