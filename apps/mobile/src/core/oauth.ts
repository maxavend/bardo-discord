// Autorización OAuth 2.1 + PKCE de la app contra Bardo (mismo flujo que
// apps/desktop/src/main/oauth.js, con esquema propio en vez de loopback).
// iOS muestra ASWebAuthenticationSession; con prefersEphemeralWebBrowserSession
// en false comparte las cookies de Safari, así la persona no vuelve a entrar a
// Discord cada vez. La app nunca ve la contraseña ni el token de Discord.
import { encodeForm, splitUrl } from './query';
import { createPkce, createState, type PkceCrypto } from './pkce';

export class SignInError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SignInError';
    this.code = code;
  }
}

/** Resultado de abrir la hoja de autenticación (forma de expo-web-browser). */
export type AuthSessionResult = { type: 'success'; url: string } | { type: 'cancel' | 'dismiss' | 'locked' | 'opened' };

export interface AuthorizeOptions {
  origin: string;
  clientId: string;
  scope: string;
  redirectUri: string;
  crypto: PkceCrypto;
  /** Abre la URL y espera la vuelta a redirectUri. */
  openAuthSession: (url: string, redirectUri: string) => Promise<AuthSessionResult>;
}

export interface AuthorizationCode {
  code: string;
  verifier: string;
  redirectUri: string;
}

export function buildAuthorizeUrl({ origin, clientId, scope, redirectUri, challenge, state }: {
  origin: string; clientId: string; scope: string; redirectUri: string; challenge: string; state: string;
}) {
  return `${origin}/oauth/authorize?${encodeForm({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope,
    state,
  })}`;
}

/**
 * Valida la vuelta: misma dirección, mismo state, emisor = origen de Bardo
 * (RFC 9207). Lanza SignInError con el texto para la persona.
 */
export function parseCallback(url: string, { redirectUri, state, origin }: { redirectUri: string; state: string; origin: string }): string {
  const { base, query } = splitUrl(url);
  if (base !== redirectUri) {
    throw new SignInError('invalid_redirect', 'La respuesta no vino de Bardo. Vuelve a intentarlo.');
  }
  if (query.state !== state) {
    throw new SignInError('invalid_state', 'Este enlace no es válido. Vuelve a iniciar sesión.');
  }
  if (query.iss && query.iss !== origin) {
    throw new SignInError('invalid_issuer', 'La respuesta no vino de Bardo. Vuelve a intentarlo.');
  }
  if (query.error) {
    throw query.error === 'access_denied'
      ? new SignInError('cancelled', 'Cancelaste el inicio de sesión.')
      : new SignInError('failed', 'No pudimos iniciar tu sesión. Vuelve a intentarlo.');
  }
  if (!query.code) throw new SignInError('failed', 'Falta la autorización. Vuelve a iniciar sesión.');
  return query.code;
}

/** Abre la autorización y devuelve el código ya validado. */
export async function authorize(options: AuthorizeOptions): Promise<AuthorizationCode> {
  const { verifier, challenge } = await createPkce(options.crypto);
  const state = createState(options.crypto);
  const url = buildAuthorizeUrl({ ...options, challenge, state });
  let result: AuthSessionResult;
  try {
    result = await options.openAuthSession(url, options.redirectUri);
  } catch {
    throw new SignInError('browser_failed', 'No pudimos abrir el inicio de sesión. Vuelve a intentarlo.');
  }
  if (result.type !== 'success') throw new SignInError('cancelled', 'Cancelaste el inicio de sesión.');
  const code = parseCallback(result.url, { redirectUri: options.redirectUri, state, origin: options.origin });
  return { code, verifier, redirectUri: options.redirectUri };
}

/** Textos de error de inicio de sesión (copia exacta de web/web-session.js:13-21). */
export const AUTH_ERRORS: Record<string, string> = {
  cancelled: 'Cancelaste el inicio de sesión en Discord. Vuelve a intentarlo cuando quieras.',
  expired: 'El inicio de sesión tardó demasiado. Vuelve a intentarlo.',
  discord_unavailable: 'Discord no respondió. Espera unos segundos y vuelve a intentarlo.',
  too_many: 'Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.',
  failed: 'No pudimos iniciar tu sesión con Discord. Vuelve a intentarlo.',
  not_configured: 'El inicio de sesión todavía no está configurado en Bardo. Avisa a quien administra el bot.',
  session_ended: 'Tu sesión terminó o se cerró desde otro lugar. Vuelve a entrar con Discord.',
};

export const authErrorMessage = (code: string) => (Object.prototype.hasOwnProperty.call(AUTH_ERRORS, code) ? AUTH_ERRORS[code] : AUTH_ERRORS.failed);
