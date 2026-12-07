// Revocar la vista no debe borrar una edición que aún está en la cola.
// Guardamos solo identificadores de acceso denegado y el ámbito autenticado.
import {scopedDocsKey} from './docs-storage.js';
import {docSpace} from './doc-space.js';

let current;

export function documentVisibility() {
  const key = scopedDocsKey('bardo.docs.denied.v1');
  if (current?.key === key) return current;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  let value = {spaces: new Set(Array.isArray(saved?.spaces) ? saved.spaces : []), ids: new Set(Array.isArray(saved?.ids) ? saved.ids : [])};
  const listeners = new Set();
  let denialVersion = 0;

  function update(spaces, ids, denied) {
    const next = {spaces: new Set(value.spaces), ids: new Set(value.ids)};
    const change = denied ? 'add' : 'delete';
    spaces.forEach(space => next.spaces[change](space));
    ids.forEach(id => next.ids[change](id));
    if (denied) denialVersion++;
    if (next.spaces.size === value.spaces.size && next.ids.size === value.ids.size) return;
    value = next;
    try {
      if (value.spaces.size || value.ids.size) localStorage.setItem(key, JSON.stringify({spaces: [...value.spaces], ids: [...value.ids]}));
      else localStorage.removeItem(key);
    } catch {}
    listeners.forEach(notify => notify());
  }

  current = {
    key,
    getSnapshot: () => value,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    version: () => denialVersion,
    accepts: doc => !value.spaces.has(docSpace(doc)) && !value.ids.has(doc.id),
    denyId: id => update([], [id], true),
    denySpace(space, known) {
      const spaces = space === 'all' ? ['channel', 'personal'] : [space];
      const ids = known.filter(doc => doc && spaces.includes(docSpace(doc))).map(doc => doc.id);
      update(spaces, ids, true);
    },
    grant(space, ids, version) {
      if (version !== denialVersion) return false;
      update([space], ids, false);
      return true;
    },
  };
  return current;
}
