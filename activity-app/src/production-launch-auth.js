const API_PREFIXES = ['/api/docs', '/api/documents', '/api/planner', '/api/discord'];
let installed = false;
let sessionToken = null;
let launchCustomId = null;

// Only report denials of channel-wide reads. A personal document or an
// individual moderation action can be forbidden in an otherwise visible channel.
export function reportChannelAccessFailure(status) {
  if (![401, 403].includes(status) || typeof window === 'undefined' || window.__bardoChannelAccessFailure === status) return;
  window.__bardoChannelAccessFailure = status;
  window.__bardoChannelSessions = [];
  window.__bardoPlannerHistoryCursor = undefined;
  window.__bardoHomeStatus = {...window.__bardoHomeStatus, planner: 'error'};
  document.title = 'Acceso al canal · Bardo';
  window.dispatchEvent(new CustomEvent('bardo-channel-access-lost', {detail: status}));
}

function isBardoDataRequest(input) {
  try {
    const raw = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input?.url || '';
    const url = new URL(raw, window.location.href);
    return url.origin === window.location.origin && API_PREFIXES.some(prefix => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
  } catch {
    return false;
  }
}

function ensureInterceptor() {
  if (installed) return;
  installed = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = function bardoAuthenticatedFetch(input, init = {}) {
    if (!isBardoDataRequest(input)) {
      return nativeFetch(input, init);
    }

    const inheritedHeaders = input instanceof Request ? input.headers : undefined;
    const headers = new Headers(init.headers || inheritedHeaders || undefined);
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    if (launchCustomId) headers.set('x-bardo-custom-id', launchCustomId);

    const request = input instanceof Request
      ? nativeFetch(new Request(input, {...init, headers})) : nativeFetch(input, {...init, headers});
    const method = init.method || (input instanceof Request ? input.method : 'GET');
    const url = new URL(input instanceof Request ? input.url : input, window.location.href);
    if (method !== 'GET' || !/^\/api\/planner\/sessions(?:\/|$)/.test(url.pathname)) return request;

    // These read routes have a channel-level ACL. A negative response applies
    // to the whole channel, including cached screens in browser history.
    const tokenAtRequest = sessionToken;
    return request.then(response => {
      if ([401, 403].includes(response.status) && sessionToken === tokenAtRequest && !init.signal?.aborted) {
        reportChannelAccessFailure(response.status);
      }
      return response;
    });
  };
}

export function installBardoApiSession({token, customId} = {}) {
  if (token) sessionToken = token;
  if (customId !== undefined) launchCustomId = customId || null;
  ensureInterceptor();
  return Boolean(sessionToken);
}

// Backward-compatible alias for old build paths. custom_id is routing context,
// never authentication by itself.
export function installBardoLaunchAuth(customId) {
  return installBardoApiSession({customId});
}
