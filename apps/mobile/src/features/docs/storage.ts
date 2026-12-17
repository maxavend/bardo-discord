// Claves locales de Documentos, las mismas de la web (docs-storage.js):
// `bardo.docs.heroui.draft.v1@guild:canal:usuario`, etc. Se usan con el
// `localStorage` síncrono que instala expo-sqlite en app/_layout.tsx, para que
// el editor (equipo editor) y la biblioteca lean y escriban lo mismo.
import { DOCS_KEYS, docsScopeFor, scopedDocsKey } from '@bardo/shared/docs-storage.js';

import { channelStore } from '@/core';

import type { DocDraft, LastOpened } from './types';

/** Ámbito del canal abierto, o null sin canal. */
export function currentDocsScope(): string | null {
  const session = channelStore.getState().session;
  return session ? docsScopeFor(session.guildId, session.channelId, session.user?.id) : null;
}

export function docsKey(base: keyof typeof DOCS_KEYS) {
  const scope = currentDocsScope();
  return scope ? scopedDocsKey(DOCS_KEYS[base], scope) : null;
}

function storage(): Storage | null {
  return (globalThis as { localStorage?: Storage }).localStorage ?? null;
}

function readJSON<T>(base: keyof typeof DOCS_KEYS): T | null {
  const key = docsKey(base);
  if (!key) return null;
  try {
    return JSON.parse(storage()?.getItem(key) || 'null') as T | null;
  } catch {
    return null;
  }
}

/** Texto visible de un HTML (sin ejecutar nada): solo para saber si hay contenido. */
function htmlHasText(html: string) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').trim().length > 0;
}

/** Borrador del documento nuevo, si tiene algo (readDraft, App.jsx:311-321). */
export function readDraft(): DocDraft | null {
  const draft = readJSON<DocDraft>('draft');
  if (!draft) return null;
  const hasContent = Boolean(String(draft.title || '').trim() || String(draft.description || '').trim() || htmlHasText(draft.body || ''));
  return hasContent ? draft : null;
}

export function clearDraft() {
  const key = docsKey('draft');
  if (!key) return;
  try {
    storage()?.removeItem(key);
  } catch {
    // Sin almacenamiento: el editor empieza en blanco igual.
  }
}

/** Último documento abierto en el lector ({id, offset, at}). */
export function readLastOpened(): LastOpened | null {
  const value = readJSON<LastOpened>('lastOpened');
  return value && typeof value.id === 'string' ? value : null;
}
