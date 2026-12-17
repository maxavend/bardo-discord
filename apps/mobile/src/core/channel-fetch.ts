// channelFetch: la única puerta de los módulos a las APIs de contenido
// (/api/docs, /api/planner, /api/kanban, /api/settings, /api/discord…).
// - Pone el origen, `Authorization: Bearer <token del canal>` y JSON.
// - 401: pide un token de canal nuevo UNA vez y reintenta (el servidor no hizo nada).
// - 429/503/sin red: reintenta con espera (Retry-After o retryAfterMs del cuerpo,
//   si no backoff exponencial) SOLO si la petición es idempotente
//   (GET/HEAD/OPTIONS/PUT/DELETE, o `idempotent: true` / Idempotency-Key).
//   Un POST/PATCH nunca se repite a ciegas: se devuelve la respuesta.
// - 401/403 persistentes en lecturas del canal entero avisan
//   `bardo-channel-access-lost` (production-launch-auth.js:8-16).
// Devuelve un Response como fetch; channelJson() lanza ApiError {status, code, message}.
import { ApiError, isAbortError, OfflineError, type ApiErrorBody } from './errors';
import { readJson, sleep as defaultSleep, type FetchLike } from './http';

export interface ChannelFetchInit extends Omit<RequestInit, 'body'> {
  /** Objeto → JSON. String/FormData/Blob se envían tal cual. */
  body?: unknown;
  /** Reintentos ante 429/503/sin red (por defecto 2). `false` = ninguno. */
  retry?: number | false;
  /** Marca un POST/PATCH como seguro de repetir. */
  idempotent?: boolean;
  /** Tiempo límite por intento (por defecto 15 s, como la web). */
  timeoutMs?: number;
}

export interface ChannelFetchDeps {
  origin: string;
  fetch: FetchLike;
  /** Token del canal abierto; `force` pide uno nuevo. null = no hay canal. */
  getToken: (options?: { force?: boolean }) => Promise<string | null>;
  onAccessLost?: (status: 401 | 403, path: string) => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
const RETRY_STATUS = new Set([429, 503]);
const DEFAULT_RETRIES = 2;
const DEFAULT_TIMEOUT_MS = 15_000;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8_000;
/** Lecturas cuyo 401/403 vale para todo el canal (igual que la web). */
const CHANNEL_WIDE_READS = [/^\/api\/planner\/sessions(?:\/|\?|$)/, /^\/api\/discord\/channel-context(?:\?|$)/];

function headerValue(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  const lower = name.toLowerCase();
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
  if (Array.isArray(headers)) return headers.find(([key]) => key.toLowerCase() === lower)?.[1] ?? null;
  const entry = Object.entries(headers as Record<string, string>).find(([key]) => key.toLowerCase() === lower);
  return entry ? entry[1] : null;
}

function toHeaderObject(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof (headers as Headers).forEach === 'function' && !Array.isArray(headers)) {
    (headers as Headers).forEach((value, key) => (out[key] = value));
  } else if (Array.isArray(headers)) {
    headers.forEach(([key, value]) => (out[key] = value));
  } else {
    Object.assign(out, headers);
  }
  return out;
}

/** Espera pedida por el servidor, en ms: Retry-After (segundos o fecha) o retryAfterMs. */
export async function retryAfterMs(response: Response, now = Date.now()): Promise<number | null> {
  const header = response.headers?.get?.('Retry-After');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  try {
    const body = await readJson<ApiErrorBody>(response.clone());
    const ms = Number(body?.retryAfterMs);
    return Number.isFinite(ms) && ms >= 0 ? ms : null;
  } catch {
    return null;
  }
}

export function backoffMs(attempt: number, random = Math.random) {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  return Math.round(exp * (0.8 + random() * 0.4));
}

export function isIdempotent(method: string, init: ChannelFetchInit = {}) {
  if (init.idempotent !== undefined) return init.idempotent;
  if (headerValue(init.headers, 'Idempotency-Key')) return true;
  return IDEMPOTENT.has(method.toUpperCase());
}

export function createChannelFetch(deps: ChannelFetchDeps) {
  const sleep = deps.sleep || defaultSleep;
  const random = deps.random || Math.random;

  async function channelFetch(path: string, init: ChannelFetchInit = {}): Promise<Response> {
    if (!path.startsWith('/')) throw new Error(`channelFetch espera una ruta que empiece con «/»: ${path}`);
    const method = String(init.method || 'GET').toUpperCase();
    const idempotent = isIdempotent(method, init);
    const maxRetries = init.retry === false ? 0 : Math.max(0, init.retry ?? DEFAULT_RETRIES);
    const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const { retry: _retry, idempotent: _idem, timeoutMs: _timeout, body: rawBody, headers: rawHeaders, signal, ...rest } = init;

    const baseHeaders = toHeaderObject(rawHeaders);
    let body: BodyInit | undefined;
    if (rawBody === undefined || rawBody === null) {
      body = undefined;
    } else if (typeof rawBody === 'string' || (typeof FormData !== 'undefined' && rawBody instanceof FormData) || (typeof Blob !== 'undefined' && rawBody instanceof Blob) || rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody)) {
      body = rawBody as BodyInit;
    } else {
      body = JSON.stringify(rawBody);
      if (!headerValue(baseHeaders, 'Content-Type')) baseHeaders['Content-Type'] = 'application/json';
    }
    if (!headerValue(baseHeaders, 'Accept')) baseHeaders.Accept = 'application/json';

    let reminted = false;
    let retries = 0;
    for (;;) {
      const token = await deps.getToken({ force: reminted });
      const headers: Record<string, string> = { ...baseHeaders };
      if (token) headers.Authorization = `Bearer ${token}`;

      const controller = new AbortController();
      const onAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await deps.fetch(`${deps.origin}${path}`, { ...rest, method, headers, body, signal: controller.signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (idempotent && retries < maxRetries) {
          await sleep(backoffMs(retries, random));
          retries += 1;
          continue;
        }
        throw isAbortError(error) || error instanceof TypeError ? new OfflineError() : error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
      }

      if (response.status === 401 && token && !reminted) {
        reminted = true;
        continue;
      }
      if (RETRY_STATUS.has(response.status) && idempotent && retries < maxRetries) {
        const wait = (await retryAfterMs(response)) ?? backoffMs(retries, random);
        await sleep(Math.min(wait, 30_000));
        retries += 1;
        continue;
      }
      if ((response.status === 401 || response.status === 403) && (method === 'GET' || method === 'HEAD')) {
        if (CHANNEL_WIDE_READS.some(pattern => pattern.test(path))) deps.onAccessLost?.(response.status as 401 | 403, path);
      }
      return response;
    }
  }

  /** Igual que channelFetch, pero devuelve el JSON o lanza ApiError. */
  async function channelJson<T = any>(path: string, init: ChannelFetchInit = {}): Promise<T> {
    const response = await channelFetch(path, init);
    const payload = await readJson<T & ApiErrorBody>(response);
    if (!response.ok) throw new ApiError(response.status, payload);
    return payload as T;
  }

  return { channelFetch, channelJson };
}
