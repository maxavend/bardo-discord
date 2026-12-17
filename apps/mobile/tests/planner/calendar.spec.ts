import { fetchCalendarRange } from '@/features/planner/calendar';
import { plannerRequest } from '@/features/planner/shared';

// Demo de Reuniones: mismas rutas, errores y formas que src/planner-api.js.
import { demoFetch, demoOpenAuthSession, resetDemoAuth, setDemoLatency } from '@/demo';
import { resetDemoPlanner } from '@/demo/planner';

jest.mock('@/features/planner/planner-context', () => ({}));
jest.mock('@/features/planner/shared', () => ({ plannerRequest: jest.fn() }));
jest.mock('expo-router', () => ({}));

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

const path = '/api/planner/sessions';
const from = '2030-12-16T00:00:00.000Z';
const until = '2030-12-17T00:00:00.000Z';

it('incluye la agenda que cruza medianoche, excluye el límite final y lee todas las páginas', async () => {
  const auth = await channelAuth();
  const blocks = [{ id: 'punto', durationMinutes: 30 }];
  for (const [id, date] of [['previa', '2030-12-15'], ['visible', '2030-12-16'], ['fuera', '2030-12-17']]) {
    const body = JSON.stringify({ id, date, startTime: id === 'previa' ? '23:45' : '00:00', timeZone: 'UTC', targetDuration: 5, blocks });
    expect((await json(path, auth({ method: 'POST', body }))).status).toBe(201);
  }
  jest.mocked(plannerRequest).mockImplementation(async url => (await json(url + '&limit=1', auth())).body);
  const rows = await fetchCalendarRange(from, until, new AbortController().signal);
  expect(rows.map(row => row.id).sort()).toEqual(['previa', 'visible']);
  expect(rows[0]).toMatchObject({ blocksMinutes: 30 });
  expect(rows[0]).not.toHaveProperty('blocks');
  const patch = () => json(path + '/previa', auth({ method: 'PATCH', body: JSON.stringify({
    reschedule: true, startTime: '22:00', baseUpdatedAt: rows.find(row => row.id === 'previa')!.updatedAt,
  }) }));
  expect((await patch()).body.session.blocks).toEqual(blocks);
  expect((await patch()).status).toBe(409);
});

it('rechaza rangos incompletos, excesivos o archivados', async () => {
  const auth = await channelAuth();
  for (const query of [`from=${from}`, `from=${from}&until=2031-03-01T00:00:00Z`, `from=${from}&until=${until}&archived=1`]) {
    expect((await json(path + '?' + query, auth())).status).toBe(400);
  }
});

it('no entra en bucle cuando el servidor repite un cursor', async () => {
  jest.mocked(plannerRequest).mockResolvedValue({ sessions: [], nextCursor: 'cursor' });
  await expect(fetchCalendarRange(from, until, new AbortController().signal)).rejects.toThrow('Página no válida');
});
