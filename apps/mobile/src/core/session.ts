// Sesión de la app (port de apps/desktop/src/main/session.js).
// - El refresh token vive en el Llavero (expo-secure-store); el token de acceso,
//   solo en memoria.
// - Renovación de UNA sola vez a la vez: el servidor rota el refresh y, si uno
//   ya usado vuelve a llegar, revoca toda la autorización (mcp-oauth.js:568-572).
//   El refresh nuevo se guarda ANTES de usar el acceso nuevo.
// - 401 en /api/app/*: se fuerza una renovación y se reintenta una vez.
// Sin dependencias nativas: las inyecta src/core/instance.ts (y las pruebas).
import { authorize, SignInError, type AuthSessionResult } from './oauth';
import { OfflineError } from './errors';
import { encodeForm } from './query';
import { readJson, type FetchLike } from './http';
import type { PkceCrypto } from './pkce';

const ACCESS_MARGIN_MS = 60 * 1000;
export const APP_API_PATHS = new Set(['me', 'channels', 'channel-content', 'channel-session', 'connections']);
/** DELETE /api/app/connections/<id> (mismo formato que /api/web/connections). */
const APP_CONNECTION_PATH = /^connections\/[\w-]{1,64}$/;
const APP_SPACE_PATH = /^private-spaces(?:\/(?:invite|[\w-]{1,80})(?:\/(?:members|invites|documents)(?:\/[\w-]{1,80})?)?)?$/;
const APP_QUERY_KEYS = ['guild_id', 'directory', 'recent'];

export interface BardoUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
  [key: string]: unknown;
}

export interface SavedSession {
  refreshToken: string;
  user: BardoUser | null;
}

export interface SecretStore {
  read(): Promise<SavedSession | null>;
  write(value: SavedSession): Promise<boolean>;
  remove(): Promise<void>;
}

export interface SessionDeps {
  origin: string;
  clientId: string;
  scope: string;
  redirectUri: string;
  fetch: FetchLike;
  store: SecretStore;
  crypto: PkceCrypto;
  openAuthSession: (url: string, redirectUri: string) => Promise<AuthSessionResult>;
  /** Cierra la hoja de autenticación abierta (Cancelar). */
  dismissAuthSession?: () => void;
  now?: () => number;
}

export interface ApiResult<T = any> {
  status: number;
  body: T | null;
}

export type SessionEvent = 'changed' | 'signed-out' | 'authorized';
type Listener = (detail?: unknown) => void;

const formPost = (values: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  body: encodeForm(values),
});

export class SessionManager {
  private deps: SessionDeps;
  private listeners = new Map<SessionEvent, Set<Listener>>();
  refreshToken: string | null = null;
  user: BardoUser | null = null;
  persisted = false;
  private accessToken: string | null = null;
  private accessExpiresAt = 0;
  private refreshing: Promise<string | null> | null = null;
  private pendingSignIn: Promise<BardoUser | null> | null = null;
  private lastAuthorizeUrl: string | null = null;
  private loading: Promise<BardoUser | null> | null = null;

  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  private now() {
    return (this.deps.now || Date.now)();
  }

  on(event: SessionEvent, listener: Listener) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => void set.delete(listener);
  }

  private emit(event: SessionEvent, detail?: unknown) {
    this.listeners.get(event)?.forEach(listener => listener(detail));
  }

  get signedIn() {
    return Boolean(this.refreshToken);
  }

  private async request(path: string, init: RequestInit = {}) {
    try {
      return await this.deps.fetch(`${this.deps.origin}${path}`, init);
    } catch {
      throw new OfflineError();
    }
  }

  /** Lee la sesión guardada una sola vez. */
  load(): Promise<BardoUser | null> {
    this.loading ||= (async () => {
      let saved: SavedSession | null = null;
      try {
        saved = await this.deps.store.read();
      } catch {
        saved = null;
      }
      if (saved?.refreshToken && !this.refreshToken) {
        this.refreshToken = saved.refreshToken;
        this.user = saved.user || null;
        this.persisted = true;
      }
      return this.user;
    })();
    return this.loading;
  }

  private async persist() {
    if (!this.refreshToken) return;
    try {
      this.persisted = await this.deps.store.write({ refreshToken: this.refreshToken, user: this.user });
    } catch {
      this.persisted = false;
    }
  }

  /** Abre el inicio de sesión. Si ya hay uno abierto, devuelve el mismo. */
  async signIn(): Promise<BardoUser | null> {
    await this.load();
    if (this.pendingSignIn) return this.pendingSignIn;
    this.pendingSignIn = (async () => {
      const { code, verifier, redirectUri } = await authorize({
        origin: this.deps.origin,
        clientId: this.deps.clientId,
        scope: this.deps.scope,
        redirectUri: this.deps.redirectUri,
        crypto: this.deps.crypto,
        openAuthSession: (url, redirect) => {
          this.lastAuthorizeUrl = url;
          return this.deps.openAuthSession(url, redirect);
        },
      });
      this.emit('authorized');
      const response = await this.request('/oauth/token', formPost({
        grant_type: 'authorization_code',
        code,
        client_id: this.deps.clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }));
      const payload = await readJson<any>(response);
      if (!response.ok || !payload?.refresh_token) {
        throw new SignInError('token_failed', payload?.error_description || 'No pudimos completar el inicio de sesión. Vuelve a intentarlo.');
      }
      this.acceptTokens(payload);
      await this.persist();
      const me = await this.api('me');
      this.user = me.body?.user || null;
      await this.persist();
      this.emit('changed', this.user);
      return this.user;
    })().finally(() => {
      this.pendingSignIn = null;
      this.lastAuthorizeUrl = null;
    });
    return this.pendingSignIn;
  }

  /** «Cancelar» mientras la hoja de Discord está abierta. */
  cancelSignIn() {
    this.deps.dismissAuthSession?.();
  }

  /** «Abrir el navegador de nuevo»: la hoja se cierra y se abre otra vez. */
  async reopenSignIn() {
    if (!this.pendingSignIn) return this.signIn();
    this.deps.dismissAuthSession?.();
    return this.pendingSignIn.catch(() => this.signIn());
  }

  get authorizeUrl() {
    return this.lastAuthorizeUrl;
  }

  private acceptTokens(payload: { refresh_token?: string; access_token?: string; expires_in?: number }) {
    if (payload.refresh_token) this.refreshToken = payload.refresh_token;
    this.accessToken = payload.access_token || null;
    this.accessExpiresAt = this.now() + Math.max(0, Number(payload.expires_in || 0) * 1000 - ACCESS_MARGIN_MS);
  }

  async getAccessToken({ force = false } = {}): Promise<string | null> {
    await this.load();
    if (!this.refreshToken) return null;
    if (!force && this.accessToken && this.now() < this.accessExpiresAt) return this.accessToken;
    // Una sola renovación a la vez: el servidor rota el refresh y detecta repeticiones.
    this.refreshing ||= (async () => {
      const used = this.refreshToken!;
      const response = await this.request('/oauth/token', formPost({
        grant_type: 'refresh_token',
        refresh_token: used,
        client_id: this.deps.clientId,
      }));
      const payload = await readJson<any>(response);
      if (response.status === 400 || response.status === 401) {
        await this.clear('expired');
        return null;
      }
      if (!response.ok || !payload?.access_token) throw new OfflineError();
      this.acceptTokens(payload);
      // El refresh rotado queda en el Llavero antes de entregar el acceso.
      await this.persist();
      return this.accessToken;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Llama a /api/app/<ruta> como la persona. Devuelve {status, body}. */
  async api<T = any>(path: string, { method = 'GET', query = null, body = undefined, signal }: {
    method?: string;
    query?: Record<string, string | number | boolean | null | undefined> | null;
    body?: unknown;
    signal?: AbortSignal;
  } = {}): Promise<ApiResult<T>> {
    if (!APP_API_PATHS.has(path) && !APP_CONNECTION_PATH.test(path) && !APP_SPACE_PATH.test(path)) return { status: 404, body: { error: 'not_found', message: 'Esta dirección no existe.' } as T };
    const params: Record<string, string> = {};
    for (const key of APP_QUERY_KEYS) {
      const value = query?.[key];
      if (value !== undefined && value !== null && value !== '') params[key] = String(value);
    }
    const search = Object.keys(params).length ? `?${encodeForm(params)}` : '';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.getAccessToken({ force: attempt > 0 });
      if (!token) return { status: 401, body: { error: 'auth_required', message: 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.' } as T };
      const response = await this.request(`/api/app/${path}${search}`, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status === 401 && attempt === 0) continue;
      const payload = await readJson<T>(response);
      if (response.status === 401) await this.clear('expired');
      return { status: response.status, body: payload };
    }
    return { status: 401, body: null };
  }

  /** /api/app/version es pública: la app la consulta antes de iniciar sesión. */
  async version(): Promise<Record<string, unknown> | null> {
    try {
      const response = await this.request('/api/app/version', { headers: { Accept: 'application/json' } });
      return response.ok ? await readJson(response) : null;
    } catch {
      return null;
    }
  }

  /** Cierra la sesión en este iPhone y la revoca en el servidor (con sus tokens de canal). */
  async signOut() {
    await this.load();
    const token = this.refreshToken;
    await this.clear('signed_out');
    if (token) {
      try {
        await this.request('/oauth/revoke', formPost({ token, client_id: this.deps.clientId }));
      } catch {
        // Sin conexión: el token ya no existe en este iPhone y caduca solo.
      }
    }
  }

  async clear(reason: 'expired' | 'signed_out') {
    const had = Boolean(this.refreshToken);
    this.refreshToken = null;
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.user = null;
    this.persisted = false;
    try {
      await this.deps.store.remove();
    } catch {
      // El Llavero no respondió; en memoria ya no hay sesión.
    }
    if (had) this.emit('signed-out', reason);
  }
}
