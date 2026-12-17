// Codificación de formularios y query strings sin URL/URLSearchParams: el
// polyfill de React Native no implementa URL.searchParams y los esquemas
// propios (bardo://) no se parsean igual en todos los motores.
export function encodeForm(values: Record<string, string | number | boolean | null | undefined>): string {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

export function parseQuery(query: string): Record<string, string> {
  const out: Record<string, string> = {};
  const clean = query.replace(/^[?#]/, '');
  if (!clean) return out;
  for (const part of clean.split('&')) {
    if (!part) continue;
    const index = part.indexOf('=');
    const key = index === -1 ? part : part.slice(0, index);
    const value = index === -1 ? '' : part.slice(index + 1);
    const decode = (text: string) => {
      try {
        return decodeURIComponent(text.replace(/\+/g, ' '));
      } catch {
        return text;
      }
    };
    const name = decode(key);
    if (!(name in out)) out[name] = decode(value);
  }
  return out;
}

/** Separa «/ruta?x=1#h» en ruta y parámetros. Acepta URLs absolutas. */
export function splitUrl(url: string): { base: string; path: string; query: Record<string, string> } {
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const base = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const query = queryIndex === -1 ? {} : parseQuery(withoutHash.slice(queryIndex + 1));
  const originMatch = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(base);
  const path = originMatch ? base.slice(originMatch[0].length) || '/' : base;
  return { base, path, query };
}
