// Forma de error común de la API de Bardo: {error, message, ...extra}
// (src/docs-api.js apiError, src/web-auth.js webError).
export interface ApiErrorBody {
  error?: string;
  message?: string;
  retryAfterMs?: number;
  [key: string]: unknown;
}

export class ApiError extends Error {
  status: number;
  code: string;
  body: ApiErrorBody | null;

  constructor(status: number, body: ApiErrorBody | null, fallback = 'No pudimos completar la acción. Inténtalo de nuevo.') {
    super(body?.message || fallback);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error || (status === 0 ? 'offline' : `http_${status}`);
    this.body = body;
  }
}

/** Sin conexión o sin respuesta (mismo texto que Bardo Desktop). */
export class OfflineError extends ApiError {
  constructor() {
    super(0, { error: 'offline', message: 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.' });
    this.name = 'OfflineError';
  }
}

export const isAbortError = (error: unknown) =>
  Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
