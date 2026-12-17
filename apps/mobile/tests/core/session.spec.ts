// SessionManager contra el backend de demostración (mismas reglas que el
// Worker: el refresh rota y repetir uno usado revoca la autorización).
import { createHash, randomBytes } from 'crypto';

import { parseCallback } from '@/core/oauth';
import { SessionManager, type SavedSession, type SecretStore } from '@/core/session';
import { demoFetch, demoOpenAuthSession, restoreDemoSession, resetDemoAuth, setDemoLatency } from '@/demo';

const ORIGIN = 'https://bardo.test';
const REDIRECT = 'bardo://oauth/callback';

function memoryStore() {
  let value: SavedSession | null = null;
  const writes: SavedSession[] = [];
  const store: SecretStore = {
    read: async () => value,
    write: async next => {
      value = next;
      writes.push(next);
      return true;
    },
    remove: async () => {
      value = null;
    },
  };
  return { store, writes, get: () => value };
}

function makeSession(overrides: Partial<ConstructorParameters<typeof SessionManager>[0]> = {}) {
  const saved = memoryStore();
  const fetchSpy = jest.fn((input: string, init?: RequestInit) => demoFetch(input, init));
  const session = new SessionManager({
    origin: ORIGIN,
    clientId: 'bardo_mobile',
    scope: 'bardo:read bardo:write bardo:share bardo:app',
    redirectUri: REDIRECT,
    fetch: fetchSpy,
    store: saved.store,
    crypto: {
      randomBytes: length => new Uint8Array(randomBytes(length)),
      sha256: async text => new Uint8Array(createHash('sha256').update(text).digest()),
    },
    openAuthSession: demoOpenAuthSession,
    ...overrides,
  });
  return { session, saved, fetchSpy };
}

const refreshCalls = (spy: jest.Mock) =>
  spy.mock.calls.filter(([url, init]) => url.endsWith('/oauth/token') && String(init?.body).includes('grant_type=refresh_token')).length;

beforeEach(() => {
  setDemoLatency(0);
  resetDemoAuth();
});

describe('OAuth de la app', () => {
  it('inicia sesión con PKCE, guarda el refresh y lee /api/app/me', async () => {
    const { session, saved } = makeSession();
    const user = await session.signIn();
    expect(user?.global_name).toBe('Maxi');
    expect(session.signedIn).toBe(true);
    expect(saved.get()?.refreshToken).toMatch(/^demo_rt_/);
  });

  it('recupera la demo tras un arranque en frío sin reactivar un token rotado', async () => {
    const { session, saved } = makeSession();
    await session.signIn();
    const old = saved.get()!;
    resetDemoAuth();
    restoreDemoSession(old);
    const reopened = makeSession({ store: saved.store }).session;
    await reopened.load();
    expect(await reopened.getAccessToken()).toMatch(/^demo_at_/);
    expect(saved.get()?.refreshToken).not.toBe(old.refreshToken);
    restoreDemoSession(old);
    const replay = await demoFetch(ORIGIN + '/oauth/token', {
      method: 'POST', body: 'grant_type=refresh_token&refresh_token=' + old.refreshToken,
    });
    expect(replay.status).toBe(400);
  });

  it('rechaza un callback con otro emisor (iss) o estado', () => {
    const url = `${REDIRECT}?code=abc&state=s1&iss=${encodeURIComponent('https://otro.example')}`;
    expect(() => parseCallback(url, { redirectUri: REDIRECT, state: 's1', origin: ORIGIN })).toThrow();
    const wrongState = `${REDIRECT}?code=abc&state=otro&iss=${encodeURIComponent(ORIGIN)}`;
    expect(() => parseCallback(wrongState, { redirectUri: REDIRECT, state: 's1', origin: ORIGIN })).toThrow();
    const good = `${REDIRECT}?code=abc&state=s1&iss=${encodeURIComponent(ORIGIN)}`;
    expect(parseCallback(good, { redirectUri: REDIRECT, state: 's1', origin: ORIGIN })).toBe('abc');
  });

  it('renueva una sola vez aunque varias llamadas pidan token a la vez', async () => {
    const { session, fetchSpy } = makeSession();
    await session.signIn();
    const before = refreshCalls(fetchSpy);
    const tokens = await Promise.all([1, 2, 3, 4].map(() => session.getAccessToken({ force: true })));
    expect(refreshCalls(fetchSpy) - before).toBe(1);
    expect(new Set(tokens).size).toBe(1);
    expect(tokens[0]).toMatch(/^demo_at_/);
    // La autorización sigue viva: repetir el refresh usado la habría revocado.
    const me = await session.api('me');
    expect(me.status).toBe(200);
  });

  it('guarda el refresh rotado antes de entregar el acceso', async () => {
    const { session, saved } = makeSession();
    await session.signIn();
    const previous = session.refreshToken;
    const token = await session.getAccessToken({ force: true });
    const last = saved.writes[saved.writes.length - 1];
    expect(token).toBeTruthy();
    expect(last.refreshToken).not.toBe(previous);
    expect(last.refreshToken).toBe(session.refreshToken);
  });

  it('cierra la sesión si el servidor rechaza el refresh (400)', async () => {
    const { session, saved } = makeSession();
    await session.signIn();
    const signedOut = jest.fn();
    session.on('signed-out', signedOut);
    await demoFetch(`${ORIGIN}/oauth/revoke`, { method: 'POST' });
    expect(await session.getAccessToken({ force: true })).toBeNull();
    expect(session.signedIn).toBe(false);
    expect(saved.get()).toBeNull();
    expect(signedOut).toHaveBeenCalledWith('expired');
  });

  it('cerrar sesión borra el Llavero y revoca en el servidor', async () => {
    const { session, saved, fetchSpy } = makeSession();
    await session.signIn();
    await session.signOut();
    expect(saved.get()).toBeNull();
    expect(fetchSpy.mock.calls.some(([url]) => url.endsWith('/oauth/revoke'))).toBe(true);
  });
});
