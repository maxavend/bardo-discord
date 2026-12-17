// Demo de Tareas: mismas rutas y formas que src/kanban-api.js.
import { demoFetch, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoKanban } from '@/demo/kanban';
import { openDemoChannel } from './helpers';

const ORIGIN = 'https://bardo.test';
let channelToken = '';

async function json(path: string, init: Omit<RequestInit, 'body'> & { body?: unknown } = {}) {
  const response = await demoFetch(`${ORIGIN}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${channelToken}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

beforeEach(async () => {
  setDemoLatency(0);
  resetDemoAuth();
  resetDemoKanban();
  channelToken = await openDemoChannel();
});

describe('demo de Tareas', () => {
  it('exige el token del canal', async () => {
    channelToken = 'nope';
    const res = await json('/api/kanban/board');
    expect(res.status).toBe(401);
  });

  it('entrega el tablero completo, capacidades y deltas por rev', async () => {
    const full = await json('/api/kanban/board?capabilities=1');
    expect(full.body).toMatchObject({ full: true, board: { rev: expect.any(Number), columns: expect.any(Array), tags: expect.any(Array), projects: expect.any(Array) }, capabilities: { threadsSupported: true } });
    const rev = full.body.board.rev;
    expect((await json(`/api/kanban/board?since=${rev}`)).body).toEqual({ unchanged: true, rev });
    await json('/api/kanban/cards/card-15', { method: 'PATCH', body: { title: 'Nuevo título', baseVersion: 1 } });
    const delta = await json(`/api/kanban/board?since=${rev}`);
    expect(delta.body.full).toBe(false);
    expect(delta.body.cards.map((c: any) => c.id)).toEqual(['card-15']);
  });

  it('crea (idempotente por id), mueve, archiva y restaura', async () => {
    const created = await json('/api/kanban/cards', { method: 'POST', body: { id: 'c-new', title: 'Probar', columnId: 'doing', assigneeId: '101', assigneeName: 'Cami' } });
    expect(created.status).toBe(201);
    expect(created.body.card).toMatchObject({ id: 'c-new', columnId: 'doing', assignee: { id: '101', name: 'Cami' }, number: 23 });
    expect((await json('/api/kanban/cards', { method: 'POST', body: { id: 'c-new', title: 'Otra' } })).status).toBe(200);

    const moved = await json('/api/kanban/cards/c-new/move', { method: 'POST', body: { columnId: 'done', afterId: null, beforeId: 'card-21' } });
    expect(moved.body.card.columnId).toBe('done');
    expect(moved.body.card.completedAt).toEqual(expect.any(String));
    expect(moved.body.card.rank < (await json('/api/kanban/cards/card-21')).body.card.rank).toBe(true);

    await json('/api/kanban/cards/c-new/archive', { method: 'POST' });
    expect((await json('/api/kanban/cards?archived=1')).body.cards.map((c: any) => c.id)).toContain('c-new');
    const patchArchived = await json('/api/kanban/cards/c-new', { method: 'PATCH', body: { title: 'x' } });
    expect(patchArchived.status).toBe(410);
    expect((await json('/api/kanban/cards/c-new/restore', { method: 'POST' })).body.card.archivedAt).toBeNull();
  });

  it('responde 409 con la tarjeta del servidor si la versión no coincide', async () => {
    const res = await json('/api/kanban/cards/card-15', { method: 'PATCH', body: { title: 'x', baseVersion: 99 } });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'conflict', card: { id: 'card-15' } });
  });

  it('columnas: límites, «Hecho» obligatoria y destino al eliminar', async () => {
    expect((await json('/api/kanban/columns/done', { method: 'DELETE' })).body.error).toBe('done_required');
    expect((await json('/api/kanban/columns/todo', { method: 'DELETE' })).body.error).toBe('move_target_required');
    const removed = await json('/api/kanban/columns/todo?moveTo=doing', { method: 'DELETE' });
    expect(removed.body.board.columns.map((c: any) => c.id)).toEqual(['doing', 'review', 'done']);
    expect((await json('/api/kanban/cards/card-15')).body.card.columnId).toBe('doing');

    const added = await json('/api/kanban/columns', { method: 'POST', body: { id: 'col-x', name: 'Bloqueadas' } });
    expect(added.body).toMatchObject({ columnId: 'col-x' });
    expect((await json('/api/kanban/columns/reorder', { method: 'POST', body: { order: ['done'] } })).body.error).toBe('columns_changed');
    const reordered = await json('/api/kanban/columns/reorder', { method: 'POST', body: { order: ['col-x', 'doing', 'review', 'done'] } });
    expect(reordered.body.board.columns[0].id).toBe('col-x');
    const done = await json('/api/kanban/columns/col-x', { method: 'PATCH', body: { isDone: true } });
    expect(done.body.board.columns.filter((c: any) => c.isDone).map((c: any) => c.id)).toEqual(['col-x']);
  });

  it('etiquetas y proyectos: duplicados y borrado en las tareas', async () => {
    expect((await json('/api/kanban/tags', { method: 'POST', body: { name: 'diseño', color: 'red' } })).body.error).toBe('tag_exists');
    const tag = await json('/api/kanban/tags', { method: 'POST', body: { id: 'tag-x', name: 'Urgente', color: 'red' } });
    expect(tag.body.tagId).toBe('tag-x');
    await json('/api/kanban/projects/project-app', { method: 'DELETE' });
    expect((await json('/api/kanban/cards/card-20')).body.card.projectId).toBeNull();
  });

  it('crea hilos y reenvía avisos', async () => {
    const thread = await json('/api/kanban/cards/card-15/thread', { method: 'POST' });
    expect(thread.body.card.threadId).toEqual(expect.any(String));
    expect((await json('/api/kanban/cards/card-19/notify', { method: 'POST' })).status).toBe(202);
  });
});
