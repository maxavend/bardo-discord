// Backend de demostración de Documentos: mismas rutas y formas que src/docs-api.js.
import { demoFetch, demoOpenAuthSession, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoDocuments } from '@/demo/docs';

const ORIGIN = 'https://bardo.test';
let account = '';
let channel: Record<string, string> = {};

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await demoFetch(`${ORIGIN}${path}`, {
    method: init.method || 'GET',
    headers: { ...channel, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

beforeEach(async () => {
  setDemoLatency(0);
  resetDemoAuth();
  resetDemoDocuments();
  const callback = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=s`, 'bardo://oauth/callback');
  const code = decodeURIComponent(/code=([^&]+)/.exec(callback.url)![1]);
  const token = await demoFetch(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&code_verifier=v`,
  }).then(res => res.json());
  account = 'Bearer ' + token.access_token;
  const session = await demoFetch(`${ORIGIN}/api/app/channel-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId: '200', channelId: '300' }),
  }).then(res => res.json());
  channel = { Authorization: `Bearer ${session.bardo_token}` };
});

describe('demo de documentos', () => {
  it('lista paginada con contadores, resumen sin cuerpo y cursor', async () => {
    const first = await call('/api/docs?space=channel&summary=1&limit=3&counts=1');
    expect(first.status).toBe(200);
    expect(first.body.documents).toHaveLength(3);
    expect(first.body.documents.every((doc: any) => doc.markdown === '' && doc.space === 'channel')).toBe(true);
    expect(first.body.counts).toEqual({ active: expect.any(Number), archived: 1 });
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await call(`/api/docs?space=channel&summary=1&limit=3&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(second.body.counts).toBeUndefined();
    const ids = [...first.body.documents, ...second.body.documents].map((doc: any) => doc.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('búsqueda sin acentos y con todos los términos', async () => {
    const res = await call('/api/docs?space=channel&q=reunion%20lunes');
    expect(res.body.documents.map((doc: any) => doc.id)).toEqual(['doc-acta-lunes']);
    expect((await call('/api/docs?space=channel&q=zzz')).body.documents).toEqual([]);
  });

  it('personal: activos, archivados y compartidos conmigo', async () => {
    const active = await call('/api/docs?space=personal&counts=1');
    expect(active.body.counts.archived).toBe(1);
    expect(active.body.documents.some((doc: any) => doc.role === 'viewer')).toBe(true);
    const archived = await call('/api/docs?space=personal&archived=1');
    expect(archived.body.documents.map((doc: any) => doc.id)).toEqual(['doc-personal-viejo']);
  });

  it('crear, leer directo, guardar con conflicto, archivar, restaurar y eliminar', async () => {
    const created = await call('/api/docs', { method: 'POST', body: { id: 'local-x', title: 'Nuevo', markdown: '# Nuevo\n\nHola' } });
    expect(created.status).toBe(201);
    expect(created.body.document).toMatchObject({ id: 'local-x', space: 'channel', title: 'Nuevo' });
    expect((await call('/api/docs', { method: 'POST', body: { id: 'local-x', title: 'Nuevo', markdown: 'x' } })).status).toBe(409);
    expect((await call('/api/docs', { method: 'POST', body: { title: 'Vacío', markdown: '  ' } })).body.error).toBe('content_required');

    const read = await call('/api/docs/local-x');
    expect(read.body).toMatchObject({ id: 'local-x', markdown: '# Nuevo\n\nHola' });

    const saved = await call('/api/docs/local-x', { method: 'PATCH', body: { title: 'Nuevo', markdown: '# Nuevo\n\nChao', baseUpdatedAt: read.body.updatedAt } });
    expect(saved.status).toBe(200);
    const stale = await call('/api/docs/local-x', { method: 'PATCH', body: { markdown: 'x', baseUpdatedAt: read.body.updatedAt } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: 'conflict', document: { id: 'local-x' } });

    expect((await call('/api/docs/local-x/permanent', { method: 'DELETE' })).body.error).toBe('not_archived');
    expect((await call('/api/docs/local-x', { method: 'DELETE' })).body).toMatchObject({ ok: true, archived: true, document: { archived: true } });
    expect((await call('/api/docs/local-x/restore', { method: 'POST' })).body).toMatchObject({ restored: true, document: { archived: false } });
    await call('/api/docs/local-x', { method: 'DELETE' });
    expect((await call('/api/docs/local-x/permanent', { method: 'DELETE' })).body).toEqual({ ok: true, deleted: true, id: 'local-x' });
    expect((await call('/api/docs/local-x')).status).toBe(404);
  });

  it('compartir en el canal, enlace personal y llevar al canal', async () => {
    expect((await call('/api/docs/doc-plan-q1/message', { method: 'POST', body: {} })).body.ok).toBe(true);
    expect((await call('/api/docs/doc-personal-ideas/message', { method: 'POST', body: {} })).body.error).toBe('personal_document');
    const shared = await call('/api/docs/doc-personal-ideas/sharing', { method: 'PATCH', body: { linkAccess: 'edit' } });
    expect(shared.body.document.linkAccess).toBe('edit');
    expect((await call('/api/docs/doc-compartido-lectura/sharing', { method: 'PATCH', body: { linkAccess: 'none' } })).status).toBe(403);
    const moved = await call('/api/docs/doc-personal-ideas/move', { method: 'POST', body: {} });
    expect(moved.body.document).toMatchObject({ space: 'channel', role: 'channel', linkAccess: null });
    expect((await call('/api/docs/doc-plan-q1/move', { method: 'POST', body: {} })).body.error).toBe('not_personal');
  });

  it('solo quien es dueño archiva un personal; descargas y original como un Worker sin R2', async () => {
    expect((await call('/api/docs/doc-compartido-edicion', { method: 'DELETE' })).status).toBe(403);
    expect((await call('/api/docs/doc-plan-q1/export-link', { method: 'POST', body: { format: 'pdf' } })).body.error).toBe('export_unavailable');
    expect((await call('/api/docs/doc-plan-q1/source')).body.error).toBe('source_not_found');
    expect((await call('/api/docs/doc-plan-q1/normalize', { method: 'POST', body: { markdown: 'x' } })).body.error).toBe('already_normalized');
  });

  it('la lista sin paginar mantiene la forma que usa Inicio', async () => {
    const res = await call('/api/docs');
    expect(res.body).toMatchObject({ contextDocumentId: null, nextCursor: null, counts: { active: expect.any(Number), archived: 1 } });
  });
});

test('Espacios privados requiere la cuenta y controla permisos y versiones en demo', async () => {
  const base = '/api/app/private-spaces';
  expect((await call(base)).status).toBe(401);
  channel = { Authorization: account };
  const files = base + '/design/documents';
  const body = { title: 'Un documento', markdown: 'Primera versión' };
  const created = await call(files, { method: 'POST', body });
  expect(created.status).toBe(201);
  const target = files + '/' + created.body.document.id;
  const update = { method: 'PATCH', body: { ...body, baseUpdatedAt: created.body.document.updatedAt, markdown: 'Modificado' } };
  expect((await call(target, update)).status).toBe(200);
  expect((await call(target, update)).status).toBe(409);
  const invitation = { method: 'POST', body: { token: 'a'.repeat(64) } };
  expect((await call(base + "/invite", { method: "POST", body: { previewToken: invitation.body.token } })).body.invitation.role).toBe("viewer");
  expect((await call(base + '/invite', invitation)).status).toBe(200);
  expect((await call(base + '/invite', invitation)).status).toBe(404);
  expect((await call(base + '/invited/documents', { method: 'POST', body })).status).toBe(403);
});

test('Espacios privados permite archivar, restaurar y transferir con el cliente móvil', async () => {
  channel = { Authorization: account };
  const base = '/api/app/private-spaces/design';
  const doc = base + '/documents/brief';
  const permission = { userId: 'cami', role: 'none' };
  expect((await call(doc, { method: 'PATCH', body: { permission } })).status).toBe(200);
  expect((await call(doc)).body.permissions).toEqual([permission]);
  const change = (action: string) => call(base, { method: 'PATCH', body: { action, userId: 'cami' } });
  await change('archive');
  expect((await call(doc)).body.document.role).toBe('viewer');
  expect((await change('transfer')).status).toBe(403);
  await change('restore');
  expect((await call(doc)).body.document.role).toBe('owner');
  expect((await change('transfer')).status).toBe(200);
  expect((await call(base)).body.space.role).toBe('editor');
  expect((await call(doc)).body.permissions).toBeUndefined();
  expect((await call(base, { method: 'DELETE' })).status).toBe(200);
  expect((await call(doc)).status).toBe(404);
});
