// Backend de demostración: rutas, formas de respuesta y tokens por canal.
import { DEMO_GUILDS, demoGuild, demoFetch, demoOpenAuthSession, listDemoRoutes, resetDemoAuth, route, setDemoLatency } from '@/demo';

const ORIGIN = 'https://bardo.test';

async function json(path: string, init: RequestInit = {}) {
  const response = await demoFetch(`${ORIGIN}${path}`, init);
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function signedIn() {
  const callback = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=s1`, 'bardo://oauth/callback');
  const code = decodeURIComponent(/code=([^&]+)/.exec(callback.url)![1]);
  const token = await json('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=authorization_code&code=${encodeURIComponent(code)}&code_verifier=v`,
  });
  return token.body.access_token as string;
}

beforeEach(() => {
  setDemoLatency(0);
  resetDemoAuth();
});

describe('router de demostración', () => {
  it('registra las rutas de cada módulo', () => {
    const routes = listDemoRoutes();
    for (const expected of ['GET /api/app/me', 'POST /api/app/channel-session', 'GET /api/docs', 'GET /api/kanban/board', 'GET /api/planner/sessions', 'GET /api/settings']) {
      expect(routes).toContain(expected);
    }
  });

  it('el callback lleva code, state e iss', async () => {
    const result = await demoOpenAuthSession(`${ORIGIN}/oauth/authorize?state=abc`, 'bardo://oauth/callback');
    expect(result.url).toMatch(/^bardo:\/\/oauth\/callback\?code=.+&state=abc&iss=https%3A%2F%2Fbardo\.test$/);
  });

  it('exige el token de la app en /api/app/* con la forma de error del Worker', async () => {
    const res = await json('/api/app/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'auth_required', message: expect.any(String) });
  });

  it('lista servidores y canales, y en modo directorio solo los recientes traen canales', async () => {
    const access = await signedIn();
    const auth = { headers: { Authorization: `Bearer ${access}` } };
    const all = await json('/api/app/channels', auth);
    expect(all.body.guilds[0]).toMatchObject({ id: '200', name: 'Estudio Bardo' });
    const directory = await json('/api/app/channels?directory=1&recent=200', auth);
    expect(directory.body.guilds.find((g: any) => g.id === '200').channels.length).toBeGreaterThan(0);
    expect(directory.body.guilds.find((g: any) => g.id === '201').channels).toBeNull();
    const one = await json('/api/app/channels?guild_id=202', auth);
    expect(one.body.guilds[0].channels.map((c: any) => c.name)).toContain('libro-del-mes');
  });

  it('emite un token de canal que abre las rutas de contenido', async () => {
    const access = await signedIn();
    const session = await json('/api/app/channel-session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId: '200', channelId: '300' }),
    });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({ guild_id: '200', channel_id: '300', user: { id: '100' } });
    const channel = { headers: { Authorization: `Bearer ${session.body.bardo_token}` } };

    const docs = await json('/api/docs', channel);
    expect(docs.body).toMatchObject({ contextDocumentId: null, nextCursor: null, counts: { active: expect.any(Number), archived: 1 } });
    const board = await json('/api/kanban/board', channel);
    expect(board.body.board.columns.find((c: any) => c.isDone).id).toBe('done');
    const planner = await json('/api/planner/sessions', channel);
    expect(planner.body.sessions.length).toBeGreaterThan(0);
    const context = await json('/api/discord/channel-context', channel);
    expect(context.body).toMatchObject({ guildName: 'Estudio Bardo', channelName: 'general', timeZone: 'America/Santiago' });
  });

  it('el directorio coincide con cada canal y las tareas enlazan a documentos disponibles', async () => {
    const headers = { Authorization: 'Bearer ' + await signedIn(), 'Content-Type': 'application/json' };
    for (const guild of DEMO_GUILDS) {
      const summary = await json('/api/app/channel-content?guild_id=' + guild.id, { headers });
      for (const channel of demoGuild(guild.id)!.channels!) {
        const session = await json('/api/app/channel-session', {
          method: 'POST', headers, body: JSON.stringify({ guildId: guild.id, channelId: channel.id }),
        });
        const auth = { headers: { Authorization: 'Bearer ' + session.body.bardo_token } };
        const docs = (await json('/api/docs?space=channel', auth)).body.documents;
        const cards = (await json('/api/kanban/board', auth)).body.cards;
        const meetings = (await json('/api/planner/sessions', auth)).body.sessions;
        expect(summary.body.channels).toContainEqual(expect.objectContaining({
          id: channel.id, documents: docs.length, tasks: cards.length, meetings: meetings.length,
        }));
        for (const card of cards) {
          for (const id of card.docIds) expect(docs).toContainEqual(expect.objectContaining({ id }));
        }
      }
    }
  });

  it('rechaza contenido sin token de canal y responde 404 a lo que no simula', async () => {
    expect((await json('/api/docs')).status).toBe(401);
    const missing = await json('/api/no-existe');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('not_found');
  });

  it('valida el canal pedido', async () => {
    const access = await signedIn();
    const bad = await json('/api/app/channel-session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId: '201', channelId: '300' }),
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid_channel');
  });

  it('permite que un módulo agregue o sobrescriba rutas', async () => {
    route('GET', '/api/demo-extra/:id', request => ({ body: { id: request.params.id, q: request.query.q ?? null } }));
    expect((await json('/api/demo-extra/42?q=hola')).body).toEqual({ id: '42', q: 'hola' });
  });
});
