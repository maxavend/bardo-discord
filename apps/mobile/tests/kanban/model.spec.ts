// Tareas: piezas puras del módulo (src/features/kanban/model.ts).
import {
  boardGeometry,
  cardAccessibilityLabel,
  deleteColumnDescription,
  dropPosition,
  dueState,
  emptyColumnText,
  formatDue,
  insertionIndex,
  insertionOffset,
  isoFromDate,
  dateFromIso,
  itemsByColumn,
  noticeProblems,
  normalizeSearch,
  projectRemoveNotice,
  threadDisabledReason,
  withAlpha,
  type KanbanCard,
} from '@/features/kanban/model';

const card = (id: string, columnId: string, rank: string, extra: Partial<KanbanCard> = {}): KanbanCard => ({
  id, number: Number(id.replace(/\D/g, '')) || 1, columnId, rank, title: `Tarea ${id}`, assignee: null, priority: 'normal', dueDate: null, ...extra,
});

describe('dropPosition', () => {
  const original = ['a', 'b', 'c'];
  it('detecta que la tarjeta volvió a su lugar', () => {
    expect(dropPosition({ id: 'b', fromColumnId: 'x', toColumnId: 'x', targetIds: ['a', 'c'], index: 1, originalIds: original }))
      .toEqual({ afterId: 'a', beforeId: 'c', unchanged: true });
  });
  it('reordenar dentro de la columna da sus vecinos', () => {
    expect(dropPosition({ id: 'a', fromColumnId: 'x', toColumnId: 'x', targetIds: ['b', 'c'], index: 2, originalIds: original }))
      .toEqual({ afterId: 'c', beforeId: null, unchanged: false });
  });
  it('entre columnas nunca es «sin cambios» y acota el índice', () => {
    expect(dropPosition({ id: 'a', fromColumnId: 'x', toColumnId: 'y', targetIds: [], index: 5, originalIds: original }))
      .toEqual({ afterId: null, beforeId: null, unchanged: false });
    expect(dropPosition({ id: 'a', fromColumnId: 'x', toColumnId: 'y', targetIds: ['m', 'n'], index: 0, originalIds: original }))
      .toEqual({ afterId: null, beforeId: 'm', unchanged: false });
  });
});

describe('inserción al arrastrar', () => {
  const heights = [60, 80, 40];
  it('cruza a la siguiente posición pasada la mitad de cada tarjeta', () => {
    expect(insertionIndex(heights, 10, 8)).toBe(0);
    expect(insertionIndex(heights, 31, 8)).toBe(1);
    expect(insertionIndex(heights, 200, 8)).toBe(3);
    expect(insertionIndex([], 50, 8)).toBe(0);
  });
  it('dibuja la línea en el hueco entre tarjetas', () => {
    expect(insertionOffset(heights, 0, 8)).toBe(0);
    expect(insertionOffset(heights, 1, 8)).toBe(64);
    expect(insertionOffset(heights, 3, 8)).toBe(60 + 80 + 40 + 24 - 4);
  });
});

describe('geometría del tablero', () => {
  it('en el teléfono deja ver el borde de la columna siguiente', () => {
    const g = boardGeometry(390, 4);
    expect(g.phone).toBe(true);
    expect(g.columnWidth).toBe(390 - 32 - 28);
    expect(g.offsets).toEqual([0, 1, 2, 3, 4].map(i => i * (g.columnWidth + 10)));
  });
  it('en iPad usa columnas de 272', () => {
    const g = boardGeometry(1024, 3);
    expect(g).toMatchObject({ phone: false, columnWidth: 272, gap: 12, gutter: 16 });
  });
});

describe('fechas', () => {
  it('formatDue quita «de» y puntos de las abreviaturas de Hermes', () => {
    const text = formatDue('2026-12-12', '2026-12-14');
    expect(text).not.toMatch(/\.| de /);
    expect(text).toMatch(/12/);
  });
  it('vencida, hoy o neutra; la columna Hecho nunca vence', () => {
    expect(dueState({ dueDate: '2026-12-01', columnId: 'todo' }, '2026-12-14', 'done')).toBe('overdue');
    expect(dueState({ dueDate: '2026-12-14', columnId: 'todo' }, '2026-12-14', 'done')).toBe('today');
    expect(dueState({ dueDate: '2026-12-01', columnId: 'done' }, '2026-12-14', 'done')).toBe('neutral');
  });
  it('ida y vuelta de la fecha local del calendario', () => {
    expect(isoFromDate(dateFromIso('2026-02-28'))).toBe('2026-02-28');
  });
});

describe('textos', () => {
  it('ordena por rank dentro de cada columna', () => {
    const cards = { c1: card('c1', 'todo', 'b'), c2: card('c2', 'todo', 'a'), c3: card('c3', 'done', 'a') };
    expect(itemsByColumn([{ id: 'todo', name: 'Por hacer', position: 0, isDone: false }, { id: 'done', name: 'Hecho', position: 1, isDone: true }], cards))
      .toEqual({ todo: ['c2', 'c1'], done: ['c3'] });
  });
  it('nombre accesible de la tarjeta', () => {
    const label = cardAccessibilityLabel(card('c7', 'todo', 'a', { priority: 'urgent', assignee: { id: '1', name: 'Cami' }, subtasks: [{ id: 's', text: 'x', done: true }] }), '2026-12-14', 'done');
    expect(label).toBe('Abrir tarea #7: Tarea c7. Prioridad urgente. Subtareas: 1 de 1. Responsable: Cami');
  });
  it('vacíos, avisos y motivos', () => {
    expect(emptyColumnText({ isDone: true }, false, 0)).toBe('Arrastra aquí las tareas terminadas.');
    expect(emptyColumnText({ isDone: false }, true, 3)).toBe('Ninguna tarea coincide con el filtro.');
    expect(deleteColumnDescription(1)).toBe('Su tarea se moverá a la columna que elijas.');
    expect(projectRemoveNotice('p', { a: card('a1', 'todo', 'a', { projectId: 'p' }) })).toMatch(/^Su tarea no se borra/);
    expect(threadDisabledReason(false, null)).toBe('Disponible al abrir Bardo en Discord.');
    expect(threadDisabledReason(true, { threadsSupported: true, canCreateThreads: true, canPostMessages: true, missingPermissions: [] })).toBeNull();
    expect(noticeProblems({ notifications: null })).toEqual([]);
    expect(normalizeSearch('  Diseño ÁGIL ')).toBe('diseno agil');
  });
  it('withAlpha con hex y rgba', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('rgba(10, 20, 30, 1)', 0.3)).toMatch(/0\.3\)$/);
  });
});
