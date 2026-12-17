// Demo del shell: mismas formas que el Worker para Ajustes, contexto del canal,
// personas de Discord, resumen de canales y conexiones de IA.
import { demoFetch, demoOpenAuthSession, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoSettings } from '@/demo/settings';

const ORIGIN = 'https://bardo.test';
let app: Record<string, string> = {};
let channel: Record<string, string> = {};

async function call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const response = await demoFetch(`${ORIGIN}${path}`, {
    method: init.method || 'GET',
    headers: { ...channel, ...(init.headers || {}), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

beforeEach(async () => {
  setDemoLatency(0);
  resetDemoAuth();
  resetDemoSettings();
  const callback = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=s`, 'bardo://oauth/callback');
  const code = decodeURIComponent(/code=([^&]+)/.exec(callback.url)![1]);
  const token = await demoFetch(`${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&code_verifier=v`,
  }).then(res => res.json());
  app = { Authorization: `Bearer ${token.access_token}` };
  const session = await demoFetch(`${ORIGIN}/api/app/channel-session`, {
    method: 'POST',
    headers: { ...app, 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId: '200', channelId: '300' }),
  }).then(res => res.json());
  channel = { Authorization: `Bearer ${session.bardo_token}` };
});

describe('demo del shell', () => {
  it('channel-content devuelve updatedAt en milisegundos, como el Worker', async () => {
    const response = await demoFetch(`${ORIGIN}/api/app/channel-content?guild_id=200`, { headers: app });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.channels.find((item: { id: string }) => item.id === '301')).toMatchObject({
      documents: 1, tasks: 2, meetings: 1,
    });
    const dated = body.channels.find((item: { updatedAt: unknown }) => item.updatedAt !== null);
    expect(typeof dated.updatedAt).toBe('number');
    expect(Number.isSafeInteger(dated.updatedAt)).toBe(true);
  });

  it('el contexto del canal trae directorio, permisos y miembros con tag', async () => {
    const { status, body } = await call('/api/discord/channel-context');
    expect(status).toBe(200);
    expect(body.memberDirectory).toEqual({ mode: 'list', complete: true });
    expect(body.members[0]).toMatchObject({ type: 'user', tag: expect.stringMatching(/^@/) });
    expect(body.roles[0]).toMatchObject({ type: 'role', tag: expect.stringMatching(/^@/) });
  });

  it('buscar personas pide entre 2 y 100 letras y responde {members, truncated, available}', async () => {
    expect((await call('/api/discord/members?query=a')).status).toBe(400);
    const found = await call('/api/discord/members?query=cam');
    expect(found.body).toMatchObject({ truncated: false, available: true });
    expect(found.body.members.map((m: { id: string }) => m.id)).toEqual(['101']);
  });

  it('ajustes: snapshot completo, tema sin snapshot y nombre del espacio en el contexto', async () => {
    const snapshot = await call('/api/settings');
    expect(snapshot.body).toMatchObject({ personal: { taskDmNotices: true }, permissions: { canEditSpace: true }, effective: { sources: { timeZone: 'server' } } });
    const theme = await call('/api/settings/personal', { method: 'PATCH', body: { theme: 'light' } });
    expect(theme.body).toEqual({ personal: { taskDmNotices: true, theme: 'light' } });
    const renamed = await call('/api/settings/space', { method: 'PATCH', body: { name: '  Equipo   Diseño ' } });
    expect(renamed.body.space.name).toBe('Equipo Diseño');
    const context = await call('/api/discord/channel-context');
    expect(context.body.workspaceName).toBe('Equipo Diseño');
    const inherit = await call('/api/settings/space', { method: 'PATCH', body: { timeZone: 'Europe/Madrid' } });
    expect(inherit.body.effective).toMatchObject({ timeZone: 'Europe/Madrid', sources: { timeZone: 'space' } });
    const back = await call('/api/settings/space', { method: 'PATCH', body: { timeZone: null } });
    expect(back.body.effective.sources.timeZone).toBe('server');
  });

  it('ajustes del servidor: sin permiso devuelve 403 con el texto del Worker', async () => {
    const denied = await call('/api/settings/server', { method: 'PATCH', body: { taskDmNotices: false } });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toMatch(/administra el servidor/);
  });

  it('conexiones de IA: lista y revoca', async () => {
    const list = await demoFetch(`${ORIGIN}/api/app/connections`, { headers: app }).then(res => res.json());
    expect(list.connections.length).toBeGreaterThan(0);
    const id = list.connections[0].id;
    const revoked = await demoFetch(`${ORIGIN}/api/app/connections/${id}`, { method: 'DELETE', headers: app });
    expect(await revoked.json()).toEqual({ ok: true });
    const again = await demoFetch(`${ORIGIN}/api/app/connections/${id}`, { method: 'DELETE', headers: app });
    expect(again.status).toBe(404);
  });
});
