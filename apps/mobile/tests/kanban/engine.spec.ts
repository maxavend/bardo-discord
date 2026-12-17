// El motor de la web (kanban-sync.js) contra la demo: cola optimista,
// fusión con el servidor y polling por rev, como lo usa la app.
import { createKanbanEngine } from '@bardo/shared/kanban/kanban-sync.js';
import { demoFetch, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoKanban } from '@/demo/kanban';
import { openDemoChannel } from './helpers';

const ORIGIN = 'https://bardo.test';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

async function makeEngine() {
  const token = await openDemoChannel();
  const fetchImpl = (path: string, init: RequestInit = {}) =>
    demoFetch(`${ORIGIN}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
  return createKanbanEngine({ remote: true, storage: memoryStorage() as unknown as Storage, fetchImpl } as never) as any;
}

beforeEach(() => {
  setDemoLatency(0);
  resetDemoAuth();
  resetDemoKanban();
});

describe('motor de Tareas con la demo', () => {
  it('carga, crea, mueve y deja la cola vacía', async () => {
    const engine = await makeEngine();
    await engine.load();
    const snapshot = engine.getSnapshot();
    expect(snapshot.loaded).toBe(true);
    expect(snapshot.view.board.columns.map((c: any) => c.id)).toEqual(['todo', 'doing', 'review', 'done']);

    const id = engine.createCard({ title: 'Desde el iPhone', columnId: 'todo' });
    expect(engine.getSnapshot().view.cards[id].pending).toBe(true);
    engine.moveCard(id, 'review', { afterId: null, beforeId: null });
    await engine.flush();
    const card = engine.getSnapshot().view.cards[id];
    expect(card).toMatchObject({ columnId: 'review', number: 23 });
    expect(engine.getSnapshot().pendingCount).toBe(0);
  });

  it('el polling trae cambios hechos por otra persona', async () => {
    const engine = await makeEngine();
    await engine.load();
    const token = await openDemoChannel();
    await demoFetch(`${ORIGIN}/api/kanban/cards/card-18`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Cambiado en la web', baseVersion: 1 }),
    });
    await engine.poll();
    expect(engine.getSnapshot().view.cards['card-18'].title).toBe('Cambiado en la web');
  });

  it('columnas, etiquetas y archivar con restaurar', async () => {
    const engine = await makeEngine();
    await engine.load();
    const column = engine.addColumn('Bloqueadas');
    const tag = engine.addTag('Rápida', 'green');
    engine.patchCard('card-19', { tagIds: [tag], priority: 'high' });
    const archived = engine.archiveCard('card-15');
    expect(engine.getSnapshot().view.cards['card-15']).toBeUndefined();
    engine.restoreCard(archived);
    await engine.flush();
    const view = engine.getSnapshot().view;
    expect(view.board.columns.map((c: any) => c.id)).toContain(column);
    expect(view.cards['card-19']).toMatchObject({ tagIds: [tag], priority: 'high' });
    expect(view.cards['card-15']).toBeDefined();
    expect(await engine.listArchived()).toEqual([]);
  });
});
