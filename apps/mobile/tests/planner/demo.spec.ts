// Demo de Reuniones: mismas rutas, errores y formas que src/planner-api.js.
import { demoFetch, demoOpenAuthSession, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoPlanner } from '@/demo/planner';

const ORIGIN = 'https://bardo.test';

async function json(path: string, init: RequestInit = {}) {
  const response = await demoFetch(`${ORIGIN}${path}`, init);
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function channelAuth() {
  const callback = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=s1`, 'bardo://oauth/callback');
  const code = decodeURIComponent(/code=([^&]+)/.exec(callback.url)![1]);
  const token = await json('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&code_verifier=v`,
  });
  const session = await json('/api/app/channel-session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.body.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId: '200', channelId: '300' }),
  });
  const bearer = `Bearer ${session.body.bardo_token}`;
  return (init: RequestInit = {}) => ({ ...init, headers: { Authorization: bearer, 'Content-Type': 'application/json', ...(init.headers as object) } });
}

beforeEach(() => {
  setDemoLatency(0);
  resetDemoAuth();
  resetDemoPlanner();
});

describe('demo de Reuniones', () => {
  it('exige el token del canal', async () => {
    expect((await json('/api/planner/sessions')).status).toBe(401);
  });

  it('lista activas y archivadas con la forma del Worker', async () => {
    const auth = await channelAuth();
    const active = await json('/api/planner/sessions', auth());
    expect(active.status).toBe(200);
    expect(active.body.nextCursor).toBeNull();
    expect(active.body.sessions.length).toBeGreaterThan(0);
    expect(active.body.sessions[0]).toMatchObject({ id: expect.any(String), guildId: '200', channelId: '300', status: expect.any(String), blocks: expect.any(Array) });
    expect(active.body.sessions.every((session: any) => session.status !== 'archived')).toBe(true);
    const archived = await json('/api/planner/sessions?archived=1', auth());
    expect(archived.body.sessions.map((session: any) => session.status)).toEqual(['archived']);
  });

  it('busca por título sin tildes y valida q y limit', async () => {
    const auth = await channelAuth();
    const found = await json(`/api/planner/sessions?q=${encodeURIComponent('revision')}`, auth());
    expect(found.body.sessions.map((session: any) => session.title)).toEqual(['Revisión de diseño']);
    expect((await json(`/api/planner/sessions?q=${'x'.repeat(101)}`, auth())).body.error).toBe('invalid_query');
    expect((await json('/api/planner/sessions?limit=26', auth())).body.error).toBe('invalid_limit');
  });

  it('pagina con nextCursor', async () => {
    const auth = await channelAuth();
    const first = await json('/api/planner/sessions?limit=1', auth());
    expect(first.body.sessions).toHaveLength(1);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await json(`/api/planner/sessions?limit=1&cursor=${first.body.nextCursor}`, auth());
    expect(second.body.sessions[0].id).not.toBe(first.body.sessions[0].id);
  });

  it('crea, edita con baseUpdatedAt y responde 409 con la versión del servidor', async () => {
    const auth = await channelAuth();
    const created = await json('/api/planner/sessions', auth({
      method: 'POST',
      body: JSON.stringify({ id: 'ses-nueva', title: 'Planificación', date: '2026-12-20', startTime: '10:00', timeZone: 'America/Santiago', blocks: [] }),
    }));
    expect(created.status).toBe(201);
    expect(created.body.session).toMatchObject({ id: 'ses-nueva', title: 'Planificación', scheduledAt: expect.any(String), status: 'scheduled' });
    const base = created.body.session.updatedAt;
    const patched = await json('/api/planner/sessions/ses-nueva', auth({ method: 'PATCH', body: JSON.stringify({ title: 'Planificación Q1', baseUpdatedAt: base }) }));
    expect(patched.body.session.title).toBe('Planificación Q1');
    const conflict = await json('/api/planner/sessions/ses-nueva', auth({ method: 'PATCH', body: JSON.stringify({ title: 'Otro', baseUpdatedAt: base }) }));
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ error: 'conflict', session: { title: 'Planificación Q1' } });
  });

  it('archiva, restaura y solo elimina definitivamente lo archivado', async () => {
    const auth = await channelAuth();
    expect((await json('/api/planner/sessions/ses-diseno/permanent', auth({ method: 'DELETE' }))).body.error).toBe('not_archived');
    expect((await json('/api/planner/sessions/ses-diseno', auth({ method: 'DELETE' }))).body).toEqual({ ok: true, archived: true, id: 'ses-diseno' });
    expect((await json('/api/planner/sessions/ses-diseno/restore', auth({ method: 'POST' }))).body).toEqual({ ok: true, restored: true, id: 'ses-diseno' });
    await json('/api/planner/sessions/ses-diseno', auth({ method: 'DELETE' }));
    expect((await json('/api/planner/sessions/ses-diseno/permanent', auth({ method: 'DELETE' }))).body).toEqual({ ok: true, deleted: true, id: 'ses-diseno' });
    const missing = await json('/api/planner/sessions/ses-diseno', auth());
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'not_found', message: 'Esta reunión ya no existe en este canal.' });
  });

  it('guarda y devuelve el estado en vivo', async () => {
    const auth = await channelAuth();
    expect((await json('/api/planner/sessions/ses-semanal/live', auth())).body).toEqual({ liveState: null });
    const saved = await json('/api/planner/sessions/ses-semanal/live', auth({ method: 'POST', body: JSON.stringify({ status: 'running', sessionId: 'run-1', updatedAt: '2026-12-14T12:00:00.000Z' }) }));
    expect(saved.body).toMatchObject({ ok: true, liveState: { status: 'running', sessionId: 'run-1', plannerSessionId: 'ses-semanal' } });
    expect((await json('/api/planner/sessions/ses-semanal/live', auth())).body.liveState.status).toBe('running');
  });
});
