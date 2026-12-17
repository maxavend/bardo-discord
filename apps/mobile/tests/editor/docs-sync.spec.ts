import { createDocsSync, type SyncEvent, type SyncHttpError } from '@/features/editor/sync/docs-sync';
import { docSignature, type BardoDocument } from '@/features/editor/model/doc';

function serverDoc(overrides: Partial<BardoDocument> = {}): BardoDocument {
  return {
    id: 'doc-1',
    space: 'channel',
    role: 'channel',
    linkAccess: null,
    ownerId: null,
    title: 'Plan',
    description: '',
    markdown: '# Plan\n\n- [ ] uno\n- [ ] dos',
    sourceName: null,
    sourceType: 'markdown',
    importStatus: 'ready',
    hasSource: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    archivedAt: null,
    archived: false,
    createdByName: 'Cami',
    updatedByName: 'Cami',
    ...overrides,
  };
}

function setup(handler: (path: string, init: { method?: string; body?: any }) => any) {
  const calls: Array<{ path: string; method: string; body: any }> = [];
  const events: SyncEvent[] = [];
  const store = new Map<string, string>();
  const sync = createDocsSync({
    request: async (path, init = {}) => {
      calls.push({ path, method: init.method || 'GET', body: init.body });
      return handler(path, init as { method?: string; body?: any });
    },
    storage: { get: key => store.get(key) ?? null, set: (key, value) => (store.set(key, value), true) },
    pendingKey: 'pending',
    onEvent: event => events.push(event),
    setTimer: () => 0,
    clearTimer: () => {},
  });
  return { sync, calls, events, store };
}

const httpError = (status: number, data: any): SyncHttpError => ({ status, data });

describe('docs-sync', () => {
  it('crea un documento nuevo con POST y lo marca guardado', async () => {
    const { sync, calls } = setup((path, init) => ({ document: serverDoc({ ...init.body, id: 'local-1', updatedAt: '2026-12-02T00:00:00.000Z' }) }));
    const doc = serverDoc({ id: 'local-1', markdown: '# Nuevo\n\nhola', title: 'Nuevo' });
    expect(sync.track(doc)).toBe(true);
    expect(await sync.settle('local-1')).toBe(true);
    expect(calls[0]).toMatchObject({ path: '/api/docs', method: 'POST', body: { id: 'local-1', title: 'Nuevo', markdown: '# Nuevo\n\nhola' } });
    expect(sync.stateFor('local-1').state).toBe('saved');
  });

  it('PATCH con baseUpdatedAt para un documento del servidor', async () => {
    const { sync, calls } = setup(() => ({ document: serverDoc({ updatedAt: '2026-12-03T00:00:00.000Z', markdown: '# Plan\n\nnuevo' }) }));
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc({ markdown: '# Plan\n\nnuevo' }));
    await sync.settle('doc-1');
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/api/docs/doc-1', body: { baseUpdatedAt: '2026-12-01T00:00:00.000Z', markdown: '# Plan\n\nnuevo' } });
  });

  it('un 409 conflict avisa con la versión del servidor y no reintenta', async () => {
    const server = serverDoc({ updatedAt: '2026-12-05T00:00:00.000Z', markdown: '# Plan\n\notra persona' });
    const { sync, events } = setup(() => {
      throw httpError(409, { error: 'conflict', document: server });
    });
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc({ markdown: '# Plan\n\nmío' }));
    await sync.settle('doc-1');
    expect(events.find(event => event.type === 'conflict')).toMatchObject({ id: 'doc-1', serverDoc: { markdown: '# Plan\n\notra persona' } });
    expect(sync.stateFor('doc-1').state).toBe('conflict');
    expect(sync.hasPending('doc-1')).toBe(false);
  });

  it('reaplica solo las tareas ante un 409 tras marcar en el lector', async () => {
    const server = serverDoc({ updatedAt: '2026-12-05T00:00:00.000Z', markdown: '# Plan\n\nintro nueva\n\n- [ ] uno\n- [ ] dos' });
    let patches = 0;
    const { sync, calls, events } = setup((path, init) => {
      if (init.method === 'PATCH') {
        patches += 1;
        if (patches === 1) throw httpError(409, { error: 'conflict', document: server });
        return { document: serverDoc({ ...server, markdown: init.body.markdown, updatedAt: '2026-12-06T00:00:00.000Z' }) };
      }
      return { document: server };
    });
    const before = serverDoc();
    sync.registerRemote([before]);
    const toggled = serverDoc({ markdown: '# Plan\n\n- [x] uno\n- [ ] dos' });
    sync.track(toggled);
    expect(sync.noteChecklistToggle('doc-1', { index: 0, done: true }, before)).toBe(true);
    await sync.settle('doc-1');
    const lastPatch = calls.filter(call => call.method === 'PATCH').at(-1)!;
    expect(lastPatch.body.markdown).toBe('# Plan\n\nintro nueva\n\n- [x] uno\n- [ ] dos');
    expect(lastPatch.body.baseUpdatedAt).toBe('2026-12-05T00:00:00.000Z');
    expect(events.some(event => event.type === 'conflict')).toBe(false);
    expect(sync.stateFor('doc-1').state).toBe('saved');
  });

  it('sin red queda pendiente, persiste la cola y se recupera', async () => {
    let online = false;
    const { sync, store } = setup(() => {
      if (!online) throw httpError(0, null);
      return { document: serverDoc({ markdown: '# Plan\n\nx', updatedAt: '2026-12-09T00:00:00.000Z' }) };
    });
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc({ markdown: '# Plan\n\nx' }));
    await sync.flush();
    expect(sync.stateFor('doc-1').state).toBe('offline');
    expect(JSON.parse(store.get('pending')!).entries['doc-1'].doc.markdown).toBe('# Plan\n\nx');
    online = true;
    await sync.retryNow();
    expect(sync.stateFor('doc-1').state).toBe('saved');
  });

  it('un 401 bloquea la cola', async () => {
    const { sync, calls } = setup(() => {
      throw httpError(401, { error: 'unauthorized' });
    });
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc({ markdown: '# Plan\n\ny' }));
    await sync.flush();
    sync.track(serverDoc({ markdown: '# Plan\n\nz' }));
    await sync.flush();
    expect(calls).toHaveLength(1);
    expect(sync.isBlocked()).toBe(true);
  });

  it('403 read_only guarda los cambios como documento nuevo', async () => {
    const { sync, events } = setup((path, init) => {
      if (init.method === 'PATCH') throw httpError(403, { error: 'read_only' });
      return { document: serverDoc({ ...init.body, updatedAt: '2026-12-10T00:00:00.000Z' }) };
    });
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc({ markdown: '# Plan\n\nw' }));
    await sync.flush();
    const recreated = events.find(event => event.type === 'recreated');
    expect(recreated).toBeDefined();
    if (recreated?.type === 'recreated') expect(recreated.newId).toMatch(/^local-/);
  });

  it('no reenvía lo que ya coincide con el servidor', () => {
    const { sync, calls } = setup(() => ({}));
    sync.registerRemote([serverDoc()]);
    sync.track(serverDoc());
    expect(sync.hasPending('doc-1')).toBe(false);
    expect(calls).toHaveLength(0);
    expect(docSignature(serverDoc())).toBe(docSignature({ ...serverDoc(), description: ' ' }));
  });
});
