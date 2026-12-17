// Reglas de reintento de channelFetch: 429/503/sin red solo en peticiones
// idempotentes, respetando Retry-After / retryAfterMs; 401 renueva el token una vez.
import { backoffMs, createChannelFetch, isIdempotent, retryAfterMs } from '@/core/channel-fetch';
import { ApiError, OfflineError } from '@/core/errors';
import { jsonResponse } from '@/core/http';

type Step = Response | Error;

function setup(steps: Step[], { token = 'tok-1' } = {}) {
  const queue = [...steps];
  const fetch = jest.fn(async (_url: string, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error('sin más respuestas');
    if (next instanceof Error) throw next;
    return next;
  });
  const sleeps: number[] = [];
  const getToken = jest.fn(async ({ force = false }: { force?: boolean } = {}) => (force ? 'tok-2' : token));
  const onAccessLost = jest.fn();
  const api = createChannelFetch({
    origin: 'https://bardo.test',
    fetch,
    getToken,
    onAccessLost,
    sleep: async ms => {
      sleeps.push(ms);
    },
    random: () => 0.5,
  });
  return { ...api, fetch, sleeps, getToken, onAccessLost };
}

const ok = (body: unknown = { ok: true }) => jsonResponse(body, 200);
const status = (code: number, body: unknown = { error: 'x', message: 'Mensaje' }, headers: Record<string, string> = {}) => jsonResponse(body, code, headers);

describe('channelFetch', () => {
  it('pone origen, Bearer del canal y JSON', async () => {
    const { channelFetch, fetch } = setup([ok()]);
    await channelFetch('/api/docs', { method: 'POST', body: { title: 'Hola' }, retry: false });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://bardo.test/api/docs');
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok-1');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Accept).toBe('application/json');
    expect(init!.body).toBe(JSON.stringify({ title: 'Hola' }));
  });

  it('reintenta un GET ante 503 respetando Retry-After (segundos)', async () => {
    const { channelFetch, fetch, sleeps } = setup([status(503, {}, { 'Retry-After': '2' }), ok()]);
    const response = await channelFetch('/api/planner/sessions');
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([2000]);
  });

  it('usa retryAfterMs del cuerpo en un 429', async () => {
    const { channelFetch, sleeps } = setup([status(429, { error: 'rate_limited', message: 'Espera', retryAfterMs: 750 }), ok()]);
    await channelFetch('/api/kanban/board');
    expect(sleeps).toEqual([750]);
  });

  it('sin indicación del servidor usa backoff exponencial y se detiene al límite', async () => {
    const { channelFetch, fetch, sleeps } = setup([status(503), status(503), status(503)]);
    const response = await channelFetch('/api/docs');
    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([backoffMs(0, () => 0.5), backoffMs(1, () => 0.5)]);
  });

  it('nunca repite a ciegas un POST ante 503 ni sin red', async () => {
    const post = setup([status(503)]);
    const response = await post.channelFetch('/api/docs', { method: 'POST', body: {} });
    expect(response.status).toBe(503);
    expect(post.fetch).toHaveBeenCalledTimes(1);

    const offline = setup([new TypeError('Network request failed')]);
    await expect(offline.channelFetch('/api/kanban/cards', { method: 'PATCH', body: {} })).rejects.toBeInstanceOf(OfflineError);
    expect(offline.fetch).toHaveBeenCalledTimes(1);
  });

  it('repite un POST marcado como idempotente o con Idempotency-Key', async () => {
    const flagged = setup([status(503), ok()]);
    expect((await flagged.channelFetch('/api/docs', { method: 'POST', body: {}, idempotent: true })).status).toBe(200);
    const keyed = setup([status(429, {}, { 'Retry-After': '0' }), ok()]);
    expect((await keyed.channelFetch('/api/docs', { method: 'POST', body: {}, headers: { 'Idempotency-Key': 'k1' } })).status).toBe(200);
  });

  it('reintenta un GET sin red y luego avisa con OfflineError', async () => {
    const { channelFetch, fetch } = setup([new TypeError('x'), new TypeError('x'), new TypeError('x')]);
    await expect(channelFetch('/api/docs')).rejects.toBeInstanceOf(OfflineError);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('ante 401 pide un token nuevo una sola vez (también en POST)', async () => {
    const { channelFetch, fetch, getToken } = setup([status(401), ok()]);
    const response = await channelFetch('/api/docs', { method: 'POST', body: {} });
    expect(response.status).toBe(200);
    expect(getToken).toHaveBeenLastCalledWith({ force: true });
    expect((fetch.mock.calls[1][1]!.headers as Record<string, string>).Authorization).toBe('Bearer tok-2');

    const twice = setup([status(401), status(401)]);
    expect((await twice.channelFetch('/api/docs')).status).toBe(401);
    expect(twice.fetch).toHaveBeenCalledTimes(2);
  });

  it('avisa pérdida de acceso solo en lecturas del canal entero', async () => {
    const lost = setup([status(403)]);
    await lost.channelFetch('/api/planner/sessions');
    expect(lost.onAccessLost).toHaveBeenCalledWith(403, '/api/planner/sessions');

    const docOnly = setup([status(403)]);
    await docOnly.channelFetch('/api/docs/abc');
    expect(docOnly.onAccessLost).not.toHaveBeenCalled();
  });

  it('channelJson lanza ApiError con la forma {error, message}', async () => {
    const { channelJson } = setup([status(422, { error: 'name_too_long', message: 'El nombre puede tener hasta 60 caracteres.' })]);
    await expect(channelJson('/api/settings/space', { method: 'PATCH', body: { name: 'x' } })).rejects.toMatchObject({
      status: 422,
      code: 'name_too_long',
      message: 'El nombre puede tener hasta 60 caracteres.',
    });
    expect(ApiError).toBeDefined();
  });
});

describe('reglas auxiliares', () => {
  it('clasifica métodos idempotentes', () => {
    expect(isIdempotent('GET')).toBe(true);
    expect(isIdempotent('PUT')).toBe(true);
    expect(isIdempotent('DELETE')).toBe(true);
    expect(isIdempotent('POST')).toBe(false);
    expect(isIdempotent('PATCH')).toBe(false);
    expect(isIdempotent('PATCH', { idempotent: true })).toBe(true);
  });

  it('lee Retry-After como fecha HTTP', async () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const response = jsonResponse({}, 429, { 'Retry-After': 'Fri, 11 Dec 2026 12:00:03 GMT' });
    expect(await retryAfterMs(response, now)).toBe(3000);
  });
});
