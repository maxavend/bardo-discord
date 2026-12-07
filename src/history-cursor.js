// A cursor bookmarks an ordering within one authenticated, filtered history.
// The list handler still applies its ACL on every request.
export function encodeHistoryCursor(scope, time, id) {
  const bytes = new TextEncoder().encode(JSON.stringify([scope, time, id]));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeHistoryCursor(raw, scope) {
  if (raw == null) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,8192}$/.test(raw)) throw new RangeError();
    const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (!Array.isArray(value) || value.length !== 3) throw new RangeError();
    const [boundScope, time, id] = value;
    if (JSON.stringify(boundScope) !== JSON.stringify(scope)
      || typeof time !== 'string' || !time.length || time.length > 512
      || typeof id !== 'string' || !id.length || id.length > 1024) throw new RangeError();
    return {time, id};
  } catch {
    throw new RangeError('Cursor de historial no válido.');
  }
}
