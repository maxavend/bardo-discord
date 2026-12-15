// Bardo en el navegador: decide qué mostrar al arrancar fuera de Discord. La
// sesión es una cookie HttpOnly; el token de cada canal vive solo en memoria y
// se pide de nuevo en cada carga, así un cambio de permisos en Discord se nota.
// En Bardo para escritorio es el mismo flujo, pero la sesión la guarda la app
// (desktop-bridge.js) y no hay cookie.
import {installBardoApiSession} from '../production-launch-auth.js';
import {desktopBridge, gateFetch, isDesktopApp} from '../desktop/desktop-bridge.js';

const LAST_CHANNELS_KEY = 'bardo.web.channels.v1';
const MAX_RECENT_CHANNELS = 5;
const GATE_TIMEOUT_MS = 15000;

const AUTH_ERRORS = {
  cancelled: 'Cancelaste el inicio de sesión en Discord. Vuelve a intentarlo cuando quieras.',
  expired: 'El inicio de sesión tardó demasiado. Vuelve a intentarlo.',
  discord_unavailable: 'Discord no respondió. Espera unos segundos y vuelve a intentarlo.',
  too_many: 'Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.',
  failed: 'No pudimos iniciar tu sesión con Discord. Vuelve a intentarlo.',
  not_configured: 'El inicio de sesión todavía no está configurado en Bardo. Avisa a quien administra el bot.',
  session_ended: 'Tu sesión terminó o se cerró desde otro lugar. Vuelve a entrar con Discord.',
};
const WELCOME_KEY = 'bardo.desktop.welcome.v1';

export const isWebApp = () => Boolean(typeof window !== 'undefined' && window.__BARDO_WEB__);

/** Dirección de esta misma vista en la web, para un destino dentro del canal. */
export function webChannelUrl(guildId, channelId, target = null) {
  const params = new URLSearchParams({guild: guildId, channel: channelId});
  if (target) params.set('document', target);
  return `${window.location.origin}/?${params}`;
}

export const signInUrl = () => {
  const {pathname, search, hash} = window.location;
  return `/auth/discord?return_to=${encodeURIComponent(`${pathname}${search}${hash}`)}`;
};

export function goToChannel(guildId, channelId) {
  window.location.assign(webChannelUrl(guildId, channelId));
}

/** En la app, «/» reabre el último canal; el selector se pide con ?pick=1. */
export const channelPickerHref = () => (isDesktopApp() ? '/?pick=1' : '/');

export const goToChannelPicker = () => window.location.assign(channelPickerHref());

export async function signOutOfWeb() {
  const bridge = desktopBridge();
  if (bridge) {
    await bridge.signOut();
    window.location.assign('/');
    return;
  }
  const response = await fetch('/api/web/logout', {method: 'POST', headers: {Accept: 'application/json'}});
  if (!response.ok && response.status !== 401) {
    throw new Error('No pudimos cerrar tu sesión. Revisa tu conexión e inténtalo de nuevo.');
  }
  window.location.assign('/');
}

/** Solo ids, por persona: un equipo compartido no mezcla canales recientes. */
export function readRecentChannels(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_CHANNELS_KEY) || 'null');
    return saved?.userId === userId && Array.isArray(saved.channels)
      ? saved.channels.filter(item => typeof item?.guildId === 'string' && typeof item?.channelId === 'string').slice(0, MAX_RECENT_CHANNELS)
      : [];
  } catch {
    return [];
  }
}

function rememberChannel(userId, guildId, channelId) {
  try {
    const others = readRecentChannels(userId).filter(item => item.channelId !== channelId);
    localStorage.setItem(LAST_CHANNELS_KEY, JSON.stringify({
      userId,
      channels: [{guildId, channelId}, ...others].slice(0, MAX_RECENT_CHANNELS),
    }));
  } catch {
    // Sin almacenamiento, la próxima vez se elige el canal de nuevo.
  }
}

function forgetChannel(userId, channelId) {
  try {
    const channels = readRecentChannels(userId).filter(item => item.channelId !== channelId);
    localStorage.setItem(LAST_CHANNELS_KEY, JSON.stringify({userId, channels}));
  } catch {
    // Igual se muestra el selector.
  }
}

function takeAuthError() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('auth_error');
  if (!code) return null;
  url.searchParams.delete('auth_error');
  window.history.replaceState(null, '', url);
  return Object.hasOwn(AUTH_ERRORS, code) ? AUTH_ERRORS[code] : AUTH_ERRORS.failed;
}

/** Destino pedido por la dirección, igual que los botones «Abrir» de Discord. */
function launchCustomId(params) {
  const target = params.get('document')?.trim();
  if (!target) return null;
  return target.startsWith('bardo:open:') ? target : `bardo:open:${target}`;
}

const webAppEnabled = () => isDesktopApp() || Boolean(document.querySelector('meta[name="bardo-web"]'));

/** La bienvenida de la app se muestra una vez por persona y equipo. */
export function hasSeenWelcome(userId) {
  try {
    return localStorage.getItem(`${WELCOME_KEY}:${userId}`) === '1';
  } catch {
    return true;
  }
}

export function markWelcomeSeen(userId) {
  try {
    localStorage.setItem(`${WELCOME_KEY}:${userId}`, '1');
  } catch {
    // Sin almacenamiento, la bienvenida no vuelve a bloquear: solo se muestra.
  }
}

async function readSession() {
  let response;
  try {
    response = await gateFetch('session', {signal: AbortSignal.timeout(GATE_TIMEOUT_MS)});
  } catch {
    return {offline: true};
  }
  if (response.status === 401) return {signedOut: true};
  if (!response.ok) return {offline: true};
  const payload = await response.json().catch(() => null);
  if (!payload) return {offline: true};
  return payload.user ? payload : {signedOut: true};
}

async function openChannel(user, guildId, channelId, customId) {
  const response = await gateFetch('channel-session', {
    method: 'POST', body: {guildId, channelId}, signal: AbortSignal.timeout(GATE_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.bardo_token) {
    const error = new Error(payload?.message || 'No pudimos abrir este canal. Inténtalo de nuevo.');
    error.status = response.status;
    throw error;
  }

  installBardoApiSession({token: payload.bardo_token, customId});
  window.__BARDO_WEB__ = true;
  window.__BARDO_DESKTOP__ = isDesktopApp();
  window.__BARDO_PRODUCTION__ = true;
  window.__BARDO_SESSION_TOKEN__ = payload.bardo_token;
  window.__BARDO_GUILD_ID__ = guildId;
  window.__BARDO_CHANNEL_ID__ = channelId;
  window.__BARDO_USER__ = payload.user || user;
  window.__BARDO_CUSTOM_ID__ = customId;
  rememberChannel(user.id, guildId, channelId);
  // La dirección nombra el canal: recargar o abrir otra pestaña no lo cambia.
  const url = new URL(window.location.href);
  if (url.searchParams.get('channel') !== channelId) {
    url.searchParams.delete('pick');
    url.searchParams.set('guild', guildId);
    url.searchParams.set('channel', channelId);
    window.history.replaceState(null, '', url);
  }

  return {
    embedded: true,
    ready: true,
    sdk: null,
    guildId,
    channelId,
    user: window.__BARDO_USER__,
    customId,
    sessionToken: payload.bardo_token,
    instanceId: null,
  };
}

/**
 * null: la web no está activa aquí y Bardo sigue en modo local.
 * {gate: 'signin' | 'picker' | 'error', …}: se muestra esa pantalla.
 * Si no: el mismo resultado que la autenticación dentro de Discord.
 */
export async function bootWebApp() {
  if (!webAppEnabled()) return null;
  const authError = takeAuthError();
  const session = await readSession();
  if (session.offline) return {gate: 'error', message: 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.'};
  if (session.signedOut) return {gate: 'signin', message: authError};

  const {user} = session;
  const desktop = isDesktopApp();
  window.__BARDO_WEB__ = true;
  window.__BARDO_DESKTOP__ = desktop;
  window.__BARDO_USER__ = user;
  const params = new URLSearchParams(window.location.search);
  if (params.has('private')) return {gate: 'private', user};
  const requested = params.get('guild') && params.get('channel')
    ? {guildId: params.get('guild'), channelId: params.get('channel')}
    : null;
  if (desktop && !requested && !hasSeenWelcome(user.id)) return {gate: 'welcome', user, message: authError};
  // La app vuelve a donde quedaste, como cualquier app de escritorio.
  const resume = desktop && !requested && !params.has('pick') && !params.has('server') && !authError
    ? readRecentChannels(user.id)[0] || null
    : null;
  const target = requested || resume;
  if (!target) return {gate: 'picker', user, message: authError};

  try {
    return await openChannel(user, target.guildId, target.channelId, requested ? launchCustomId(params) : null);
  } catch (error) {
    if (error.status === 401) return {gate: 'signin', message: 'Tu sesión venció. Vuelve a entrar para abrir este canal.'};
    if ([400, 403, 404].includes(error.status)) {
      forgetChannel(user.id, target.channelId);
      return {gate: 'picker', user, message: error.message};
    }
    // Un fallo temporal permite reintentar el enlace original, incluido el documento.
    return {gate: 'error', canPickChannel: true,
      message: error.status ? error.message : 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.'};
  }
}
