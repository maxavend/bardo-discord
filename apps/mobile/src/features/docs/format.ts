// Textos de la biblioteca: tiempo relativo, autor, subtítulo de fila, nombre de
// archivo y Markdown del documento. Mismas reglas y copia que App.jsx
// (240-296, 1020-1048). Sin React: se prueba en tests/docs.
import { docSpaceNote, isSharedWithMe } from '@bardo/shared/doc-space.js';

import type { DocSummary } from './types';

type Stamped = Pick<DocSummary, 'updatedAt' | 'createdAt'> & Partial<DocSummary>;

export function changeActorName(doc: Partial<DocSummary> | null | undefined) {
  return doc?.updatedByName || doc?.createdByName || null;
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * «ahora», «hace N min», «hace 1 hora/N horas», «hace 1 día/N días» y, desde
 * 7 días, «a las HH:mm del dd/mm/aaaa» (es-CL, h23, hora local). Se arma a mano
 * en lugar de Intl#formatToParts para no depender del Intl de Hermes.
 */
export function formatChangeTime(doc: Partial<Stamped> | null | undefined, now = Date.now()) {
  const stamp = new Date(doc?.updatedAt || doc?.createdAt || now).getTime();
  if (!Number.isFinite(stamp)) return 'ahora';
  const diff = Math.max(0, now - stamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours === 1 ? '1 hora' : `${hours} horas`}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days === 1 ? '1 día' : `${days} días`}`;
  const date = new Date(stamp);
  return `a las ${pad(date.getHours())}:${pad(date.getMinutes())} del ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** Origen del documento (production-bridge.js:776). */
export function docOrigin(doc: Partial<DocSummary>) {
  return doc.origin || (doc.sourceName ? 'Desde Discord' : 'Creado en Bardo');
}

export function isImportBlocked(doc: Partial<DocSummary> | null | undefined) {
  return doc?.importStatus === 'pending' || doc?.importStatus === 'failed';
}

/** Primera parte del subtítulo de una fila (App.jsx:1036-1042). */
export function rowStatus(doc: DocSummary) {
  if (doc.archived) return 'Archivado';
  if (doc.importStatus === 'failed') return 'No pudimos leer este archivo';
  if (doc.importStatus === 'pending') return 'Procesando archivo…';
  return docSpaceNote(doc) || docOrigin(doc);
}

/** Subtítulo completo: «estado · autor · hace X». */
export function rowSubtitle(doc: DocSummary, now = Date.now()) {
  return `${rowStatus(doc)} · ${[changeActorName(doc), formatChangeTime(doc, now)].filter(Boolean).join(' · ')}`;
}

/** Subtítulo de «Continuar lectura»: origen · autor · tiempo. */
export function continueSubtitle(doc: DocSummary, now = Date.now()) {
  return [docOrigin(doc), changeActorName(doc), formatChangeTime(doc, now)].filter(Boolean).join(' · ');
}

export function listContext(doc: DocSummary) {
  const status = rowStatus(doc);
  return [doc.createdByName || doc.updatedByName, status === 'Creado en Bardo' ? '' : status].filter(Boolean).join(' · ');
}

export function listDetails(doc: DocSummary, now = Date.now()) {
  return [listContext(doc), formatChangeTime(doc, now)].filter(Boolean).join(' · ');
}

export type RowIconKind = 'archived' | 'failed' | 'shared' | 'file';

export function rowIconKind(doc: DocSummary): RowIconKind {
  if (doc.archived) return 'archived';
  if (doc.importStatus === 'failed') return 'failed';
  if (isSharedWithMe(doc)) return 'shared';
  return 'file';
}

// \p{L}/\p{N} con la bandera u (App.jsx:293). Si el motor no los admite,
// se usa un rango latino equivalente para los nombres en español.
const STEM_UNSAFE = (() => {
  try {
    return new RegExp('[^\\p{L}\\p{N}._-]+', 'gu');
  } catch {
    return /[^A-Za-z0-9À-ÖØ-öø-ÿ._-]+/g;
  }
})();

export function documentFileStem(doc: Partial<DocSummary> | null | undefined) {
  return doc?.title?.replace(STEM_UNSAFE, '-').replace(/^-|-$/g, '') || 'documento';
}

/**
 * Cuerpo en Markdown sin el título inicial (stripLeadingTitle de
 * editor/bardo-markdown.js): el servidor guarda `# Título` + cuerpo.
 */
export function bodyMarkdown(markdown: string | null | undefined, title: string | null | undefined) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const index = lines.findIndex(line => line.trim());
  if (index < 0) return '';
  const match = lines[index].match(/^#\s+(.+?)\s*$/);
  if (match && match[1].trim().toLocaleLowerCase('es') === String(title || '').trim().toLocaleLowerCase('es')) {
    lines.splice(index, 1);
  }
  return lines.join('\n').trim();
}

/** Markdown que el motor envía al servidor: `# Título` + cuerpo (toRemotePayload). */
export function remoteMarkdown(title: string, body: string) {
  return `# ${title}\n\n${body}`.trim();
}

/** Archivo .md descargable (documentMarkdown, App.jsx:288-290). */
export function documentMarkdown(doc: Partial<DocSummary>) {
  const title = doc?.title || 'Sin título';
  return `# ${title}\n\n${doc?.description ? `${doc.description}\n\n` : ''}${bodyMarkdown(doc?.markdown, title)}`;
}

/** Id local (`local-…`) como newLocalId de App.jsx: el servidor lo adopta al crear. */
export function newLocalId() {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** «#canal» o «este canal» (channelLabel, App.jsx:298-301). */
export function channelLabel(channelName: string | null | undefined) {
  return channelName ? `#${channelName}` : 'este canal';
}

/** Orden de la biblioteca: archivedAt o updatedAt, descendente (App.jsx:1528). */
export function sortDocs<T extends Partial<DocSummary>>(docs: T[]) {
  const time = (doc: T) => new Date(doc.archivedAt || doc.updatedAt || doc.createdAt || 0).getTime();
  return [...docs].sort((a, b) => time(b) - time(a));
}
