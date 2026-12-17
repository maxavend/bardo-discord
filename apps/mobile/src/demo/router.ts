// Backend de demostración dentro de la app (modo demo). Implementa las mismas
// rutas y formas de respuesta que el Worker (src/*.js en la raíz del repo) con
// datos en español, para probar sin cuenta de Discord. Cada módulo registra sus
// rutas en src/demo/<módulo>.ts. Los datos viven en memoria durante la sesión.
import { jsonResponse } from '@/core/http';
import { splitUrl } from '@/core/query';

export interface DemoRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: any;
  /** Token Bearer recibido (o null). */
  token: string | null;
}

export type DemoResult = Response | { status?: number; body?: unknown; headers?: Record<string, string> };
export type DemoHandler = (request: DemoRequest) => DemoResult | Promise<DemoResult>;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: DemoHandler;
  source: string;
}

const routes: Route[] = [];

function compile(path: string) {
  const keys: string[] = [];
  const source = path
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\*$/, '.*')
    .replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { pattern: new RegExp(`^${source}/?$`), keys };
}

/** Registra rutas: route('GET', '/api/docs/:id', handler). Las más nuevas ganan. */
export function route(method: string, path: string, handler: DemoHandler) {
  const { pattern, keys } = compile(path);
  routes.unshift({ method: method.toUpperCase(), pattern, keys, handler, source: `${method.toUpperCase()} ${path}` });
}

export function listDemoRoutes() {
  return routes.map(item => item.source);
}

/** Respuestas con la forma de error del Worker: {error, message, ...extra}. */
export const ok = (body: unknown, status = 200): DemoResult => ({ status, body });
export const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}): DemoResult => ({
  status,
  body: { error, message, ...extra },
});

function headersToObject(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof (headers as Headers).forEach === 'function' && !Array.isArray(headers)) {
    (headers as Headers).forEach((value, key) => (out[key.toLowerCase()] = value));
  } else if (Array.isArray(headers)) {
    headers.forEach(([key, value]) => (out[key.toLowerCase()] = value));
  } else {
    for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = String(value);
  }
  return out;
}

function parseBody(body: unknown, contentType: string): any {
  if (body === undefined || body === null) return null;
  if (typeof body !== 'string') return body;
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const { query } = splitUrl(`?${body}`);
    return query;
  }
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

let latencyMs = Number(process.env.EXPO_PUBLIC_BARDO_DEMO_LATENCY ?? 180);

/** Latencia simulada (ms). Las pruebas la ponen en 0. */
export function setDemoLatency(ms: number) {
  latencyMs = Math.max(0, ms);
}

/** fetch del backend de demostración. Acepta URL absoluta o ruta. */
export async function demoFetch(input: string | { url: string }, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === 'string' ? input : input.url;
  const { path, query } = splitUrl(url);
  const method = String(init.method || 'GET').toUpperCase();
  const headers = headersToObject(init.headers);
  const auth = headers.authorization || '';
  const request: DemoRequest = {
    method,
    path,
    params: {},
    query,
    headers,
    body: parseBody(init.body, headers['content-type'] || ''),
    token: auth.startsWith('Bearer ') ? auth.slice(7) : null,
  };
  if (latencyMs) await new Promise(resolve => setTimeout(resolve, latencyMs));
  if (init.signal?.aborted) {
    const error = new Error('La solicitud se canceló.');
    error.name = 'AbortError';
    throw error;
  }
  for (const item of routes) {
    if (item.method !== method && !(method === 'HEAD' && item.method === 'GET')) continue;
    const match = item.pattern.exec(path);
    if (!match) continue;
    item.keys.forEach((key, index) => (request.params[key] = decodeURIComponent(match[index + 1])));
    try {
      const result = await item.handler(request);
      if (result instanceof Response) return result;
      const response = jsonResponse(result.body ?? null, result.status ?? 200, result.headers);
      return method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response;
    } catch (error) {
      if (__DEV__) console.warn(`[demo] ${method} ${path}`, error);
      return jsonResponse({ error: 'demo_error', message: 'El modo demo no pudo responder.' }, 500);
    }
  }
  return jsonResponse({ error: 'not_found', message: `El modo demo todavía no simula ${method} ${path}.` }, 404);
}
