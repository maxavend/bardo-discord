// El borrador conserva las inserciones locales. El texto leído del servidor
// queda representado por posiciones, nunca como otra copia del documento.
const pending = new Map();
const prefix = user => 'bardo:private-edit:' + user + ':';
export const draftKey = (user, space, id) => prefix(user) + space + ':' + id;

function sliceParts(parts, from, to) {
  const result = [];
  let offset = 0;
  for (const part of parts) {
    const length = typeof part === 'string' ? part.length : part[1] - part[0];
    const left = Math.max(from - offset, 0);
    const right = Math.min(to - offset, length);
    if (left < right) result.push(typeof part === 'string'
      ? part.slice(left, right) : [part[0] + left, part[0] + right]);
    offset += length;
    if (offset >= to) break;
  }
  return result;
}

function revise(parts, before, after) {
  if (before === after) return parts;
  let start = 0;
  let end = 0;
  const size = Math.min(before.length, after.length);
  while (start < size && before[start] === after[start]) start++;
  while (start + end < size && before[before.length - end - 1] === after[after.length - end - 1]) end++;
  const pieces = [
    ...sliceParts(parts, 0, start),
    after.slice(start, after.length - end),
    ...sliceParts(parts, before.length - end, before.length),
  ];
  const compact = [];
  for (const piece of pieces) {
    if (!piece) continue;
    const last = compact.length - 1;
    if (typeof piece === 'string' && typeof compact[last] === 'string') compact[last] += piece;
    else compact.push(piece);
  }
  return compact;
}

export function readDraft(key) {
  if (pending.has(key)) return pending.get(key);
  try {
    const draft = JSON.parse(localStorage.getItem(key) || 'null');
    if (draft && Array.isArray(draft.title) && Array.isArray(draft.markdown)) return draft;
  } catch { /* El almacenamiento puede estar desactivado. */ }
  return null;
}

export function discardDraft(key) {
  try {
    localStorage.removeItem(key);
    pending.delete(key);
  } catch { pending.set(key, null); }
}

export function draftsFor(user) {
  const keys = new Set(pending.keys());
  try {
    for (let i = 0; i < localStorage.length; i++) keys.add(localStorage.key(i));
  } catch { /* Usa los cambios en memoria. */ }
  return [...keys].filter(key => key?.startsWith(prefix(user))).flatMap(key => {
    const draft = readDraft(key);
    const [space, id] = key.slice(prefix(user).length).split(':');
    return draft && /^[\w-]{1,80}$/.test(space) && /^[\w-]{1,80}$/.test(id)
      ? [{key, space, id, at: draft.at}] : [];
  }).sort((a, b) => b.at - a.at);
}

export function restoreDraft(draft, base) {
  if (!draft || draft.version !== (base.updatedAt || null)) return null;
  const restore = (parts, text) => parts.map(part => typeof part === 'string' ? part : text.slice(part[0], part[1])).join('');
  return {title: restore(draft.title, base.title), markdown: restore(draft.markdown, base.markdown)};
}

export function localInsertions(draft) {
  return [...draft.title, ...draft.markdown].filter(part => typeof part === 'string').join('\n');
}

// La base se fija al empezar a editar. Una consulta en segundo plano nunca
// cambia la versión que se envía en el próximo guardado.
export function startEdit(key, base) {
  const previous = readDraft(key);
  const restored = restoreDraft(previous, base);
  let current = restored || base;
  let parts = restored ? previous : {title: [[0, base.title.length]], markdown: [[0, base.markdown.length]]};
  return {
    base, initial: current, restored: Boolean(restored), conflict: Boolean(previous && !restored),
    change(field, text) {
      parts = {...parts, [field]: revise(parts[field], current[field], text)};
      current = {...current, [field]: text};
      if (current.title === base.title && current.markdown === base.markdown) {
        discardDraft(key);
        return 'clean';
      }
      const draft = {...parts, version: base.updatedAt || null, at: Date.now()};
      try {
        localStorage.setItem(key, JSON.stringify(draft));
        pending.delete(key);
        return 'local';
      } catch {
        pending.set(key, draft);
        return 'memory';
      }
    },
  };
}
