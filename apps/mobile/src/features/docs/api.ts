// Llamadas de Documentos al Worker (src/docs-api.js) por channelJson, con los
// mismos mensajes que production-bridge.js. Nada de fetch directo.
import { ApiError, channelJson } from '@/core';

import type { DocCounts, DocPage, DocSpace, DocSummary, LinkAccess } from './types';

/** production-docs-sync.js:31 */
export const NETWORK_ERROR_MESSAGE = 'Sin conexión con Bardo. Revisa tu conexión e inténtalo de nuevo.';
/** production-bridge.js:632 */
export const UNSAVED_MESSAGE = 'Este documento tiene cambios que aún no se guardan. Revisa tu conexión e inténtalo de nuevo.';

/** userFacingError (production-docs-sync.js:179-187) sobre ApiError. */
export function userFacingError(error: unknown, fallback = 'No se pudo completar la acción. Inténtalo de nuevo.') {
  if (!(error instanceof ApiError)) return fallback;
  const status = Number(error.status ?? 0);
  if (!status) return NETWORK_ERROR_MESSAGE;
  if (status === 401) return 'Tu sesión de Discord expiró. Cierra y vuelve a abrir Bardo.';
  if (status === 429 || status >= 500) return 'Bardo no responde en este momento. Inténtalo de nuevo en unos segundos.';
  const message = error.body?.message;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

/** Error con un mensaje en español listo para el toast. */
export class DocsError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'DocsError';
    this.status = cause instanceof ApiError ? cause.status : 0;
    this.code = cause instanceof ApiError ? cause.code : null;
  }
}

const docPath = (id: string, action = '') => `/api/docs/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

function documentFrom(data: any): DocSummary | null {
  if (!data || typeof data !== 'object') return null;
  if (data.document && typeof data.document === 'object') return data.document;
  return data.id ? data : null;
}

export interface FetchPageInput {
  space: DocSpace;
  archived: boolean;
  query: string;
  cursor: string | null;
  signal?: AbortSignal;
}

/** Página de 25 resúmenes (sin cuerpo) — __bardoFetchDocumentPage (production-bridge.js:767-786). */
export async function fetchDocumentPage({ space, archived, query, cursor, signal }: FetchPageInput): Promise<DocPage> {
  // A mano: el URLSearchParams de React Native no implementa todos sus métodos.
  const params: Array<[string, string]> = [['space', space], ['summary', '1']];
  if (archived) params.push(['archived', '1']);
  if (query) params.push(['q', query]);
  params.push(cursor ? ['cursor', cursor] : ['counts', '1']);
  const search = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  const data = await channelJson<{ documents: DocSummary[]; nextCursor: string | null; counts?: DocCounts }>(`/api/docs?${search}`, { signal });
  if (!Array.isArray(data?.documents) || !('nextCursor' in data)) throw new Error('Página de documentos incompleta.');
  const rows = data.documents.map(item => ({ ...item, origin: item.sourceName ? 'Desde Discord' : 'Creado en Bardo' }));
  return { rows, counts: data.counts || null, nextCursor: data.nextCursor };
}

/** Documento completo; null si no existe o no se puede ver (404/403). */
export async function fetchDocument(id: string): Promise<DocSummary | null> {
  try {
    const data = await channelJson(docPath(id));
    const doc = documentFrom(data);
    if (!doc || doc.id !== id) throw new Error('Respuesta de documento incompleta.');
    return { ...doc, origin: doc.sourceName ? 'Desde Discord' : 'Creado en Bardo' };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return null;
    throw error;
  }
}

export interface CreateDocumentInput {
  id: string;
  title: string;
  description?: string;
  markdown: string;
  space?: DocSpace;
}

/** POST /api/docs (lo que el motor envía al crear: toRemotePayload). */
export async function createDocument(input: CreateDocumentInput, fallback = 'No se pudo crear el documento. Inténtalo de nuevo.'): Promise<DocSummary> {
  try {
    const data = await channelJson(`/api/docs`, {
      method: 'POST',
      // Con id propio, repetirlo es seguro: un 409 `exists` devuelve el mismo documento.
      idempotent: true,
      body: {
        id: input.id,
        title: input.title,
        description: String(input.description || '').trim(),
        markdown: input.markdown,
        ...(input.space === 'personal' ? { space: 'personal' } : {}),
      },
    });
    const doc = documentFrom(data);
    if (!doc) throw new Error(fallback);
    return doc;
  } catch (error) {
    if (error instanceof ApiError && error.status === 409 && error.code === 'exists') {
      const existing = documentFrom(error.body);
      if (existing) return existing;
    }
    throw new DocsError(userFacingError(error, fallback), error);
  }
}

export async function updateDocument(id: string, input: Pick<DocSummary, 'title' | 'description' | 'markdown'> & { baseUpdatedAt: string }) {
  const doc = documentFrom(await channelJson(docPath(id), { method: 'PATCH', body: input }));
  if (!doc || doc.id !== id) throw new Error('Respuesta de documento incompleta.');
  return doc;
}

/** Archivar = DELETE /api/docs/:id. */
export async function archiveDocument(id: string): Promise<DocSummary | null> {
  try {
    return documentFrom(await channelJson(docPath(id), { method: 'DELETE' }));
  } catch (error) {
    throw new DocsError(userFacingError(error, 'No se pudo archivar el documento. Inténtalo de nuevo.'), error);
  }
}

export async function restoreDocument(id: string): Promise<DocSummary | null> {
  try {
    return documentFrom(await channelJson(docPath(id, 'restore'), { method: 'POST', idempotent: true }));
  } catch (error) {
    throw new DocsError(userFacingError(error, 'No se pudo restaurar el documento. Inténtalo de nuevo.'), error);
  }
}

/** DELETE /api/docs/:id/permanent (production-bridge.js:787-806). Un 404 ya está eliminado. */
export async function deleteDocumentPermanently(id: string): Promise<void> {
  try {
    await channelJson(docPath(id, 'permanent'), { method: 'DELETE' });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    const message = error instanceof ApiError && error.status === 403
      ? 'Solo quien creó el documento o quien modera el canal puede eliminarlo definitivamente.'
      : error instanceof ApiError && error.status === 409 && error.code === 'not_archived'
        ? 'Archiva el documento antes de eliminarlo definitivamente.'
        : userFacingError(error, 'No se pudo eliminar el documento. Inténtalo de nuevo.');
    throw new DocsError(message, error);
  }
}

/** POST /api/docs/:id/message (production-bridge.js:634-648). */
export async function publishDocument(id: string, { plannerSessionId = null }: { plannerSessionId?: string | null } = {}) {
  try {
    return await channelJson<{ ok: boolean; messageId: string | null }>(docPath(id, 'message'), {
      method: 'POST',
      ...(plannerSessionId ? { body: { plannerSessionId } } : {}),
    });
  } catch (error) {
    const message = error instanceof ApiError && error.status === 403 && error.code === 'publish_failed'
      ? 'Bardo no tiene permiso para escribir en este canal. Pide a quien administra el servidor que le permita enviar mensajes aquí.'
      : userFacingError(error, 'No se pudo compartir el documento en el canal. Inténtalo de nuevo.');
    throw new DocsError(message, error);
  }
}

async function personalRequest(id: string, action: string, init: Parameters<typeof channelJson>[1], fallback: string): Promise<DocSummary> {
  let data: unknown;
  try {
    data = await channelJson(docPath(id, action), init);
  } catch (error) {
    throw new DocsError(userFacingError(error, fallback), error);
  }
  const doc = documentFrom(data);
  if (!doc?.id) throw new DocsError(fallback);
  return doc;
}

/** PATCH /api/docs/:id/sharing {linkAccess}. */
export const setDocumentLinkAccess = (id: string, linkAccess: LinkAccess) =>
  personalRequest(id, 'sharing', { method: 'PATCH', body: { linkAccess } }, 'No se pudo cambiar quién puede abrir el enlace. Inténtalo de nuevo.');

/** POST /api/docs/:id/move: el personal pasa al canal abierto. */
export const moveDocumentToChannel = (id: string) =>
  personalRequest(id, 'move', { method: 'POST' }, 'No se pudo llevar el documento a este canal. Inténtalo de nuevo.');

export type ExportFormat = 'md' | 'docx' | 'pdf' | 'original';

/** POST /api/docs/:id/export-link → enlace firmado de 5 min (production-bridge.js:686-700). */
export async function exportLink(id: string, format: ExportFormat): Promise<{ url: string; expiresAt?: string }> {
  let data: { url?: string; expiresAt?: string } | null;
  try {
    data = await channelJson(docPath(id, 'export-link'), { method: 'POST', idempotent: true, body: { format } });
  } catch (error) {
    throw new DocsError(userFacingError(error, 'No pudimos preparar la descarga. Inténtalo de nuevo.'), error);
  }
  if (!data?.url) throw new DocsError('No pudimos preparar la descarga. Inténtalo de nuevo.');
  return { url: data.url, expiresAt: data.expiresAt };
}
