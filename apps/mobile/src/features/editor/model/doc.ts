// Documento tal como lo devuelve el Worker (src/docs-api.js `serialize`) y
// utilidades puras que la web tiene en App.jsx / production-docs-sync.js.
import { canEditDoc, canManageDoc, docRole, isPersonalDoc, isSharedWithMe } from '@bardo/shared/doc-space.js';

export interface BardoDocument {
  id: string;
  space: 'channel' | 'personal';
  role: string | null;
  linkAccess: 'none' | 'read' | 'edit' | null;
  ownerId: string | null;
  title: string;
  description: string;
  /** Markdown completo (con «# Título» al inicio, como lo guarda el servidor). */
  markdown: string;
  sourceName: string | null;
  sourceType: string;
  sourceMime?: string | null;
  importStatus: 'ready' | 'pending' | 'failed' | string;
  hasSource: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  archived: boolean;
  createdBy?: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  /** Solo local: de dónde salió («Creado en Bardo», «Subido a Bardo», «Copia en conflicto»). */
  origin?: string;
  /** Solo local: motivo de una importación fallida. */
  importError?: string;
}

export const UNTITLED = 'Sin título';

/** Igual que `newLocalId` de App.jsx: el servidor acepta este id al crear. */
export function newLocalId(): string {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeDocument(raw: any): BardoDocument | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
  const archivedAt = raw.archivedAt || null;
  return {
    id: raw.id,
    space: raw.space === 'personal' ? 'personal' : 'channel',
    role: raw.role ?? (raw.space === 'personal' ? null : 'channel'),
    linkAccess: raw.linkAccess ?? null,
    ownerId: raw.ownerId ?? null,
    title: String(raw.title || UNTITLED),
    description: String(raw.description || ''),
    markdown: String(raw.markdown || ''),
    sourceName: raw.sourceName ?? null,
    sourceType: raw.sourceType || 'markdown',
    sourceMime: raw.sourceMime ?? null,
    importStatus: raw.importStatus || 'ready',
    hasSource: Boolean(raw.hasSource),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
    archivedAt,
    archived: Boolean(raw.archived) || Boolean(archivedAt),
    createdBy: raw.createdBy ?? null,
    createdByName: raw.createdByName ?? null,
    updatedByName: raw.updatedByName ?? raw.createdByName ?? null,
    ...(raw.origin ? { origin: raw.origin } : {}),
    ...(raw.importError ? { importError: raw.importError } : {}),
  };
}

/** Cuerpo en Markdown sin el «# Título» inicial (lo que se edita). */
export function bodyMarkdown(markdown: string, title: string): string {
  const normalized = String(markdown || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const first = lines.findIndex(line => line.trim());
  if (first < 0) return '';
  // Misma regla que stripLeadingTitle (bardo-markdown.js): sin distinguir mayúsculas.
  const heading = /^#\s+(.+?)\s*$/.exec(lines[first]);
  if (heading && heading[1].trim().toLocaleLowerCase('es') === String(title || '').trim().toLocaleLowerCase('es')) {
    lines.splice(first, 1);
    return lines.join('\n').replace(/^\n+/, '');
  }
  return normalized;
}

/** Markdown que se envía al servidor (toRemotePayload de production-docs-sync.js). */
export function composeMarkdown(title: string, body: string): string {
  const cleanTitle = String(title || UNTITLED).trim() || UNTITLED;
  return `# ${cleanTitle}\n\n${String(body || '')}`.trim();
}

export interface RemotePayload {
  id: string;
  title: string;
  description: string;
  markdown: string;
  space?: 'personal';
}

export function toRemotePayload(doc: Pick<BardoDocument, 'id' | 'title' | 'description' | 'markdown' | 'space'>): RemotePayload {
  const title = String(doc.title || UNTITLED).trim() || UNTITLED;
  return {
    id: doc.id,
    title,
    description: String(doc.description || '').trim(),
    markdown: String(doc.markdown || '').trim() || `# ${title}`,
    ...(doc.space === 'personal' ? { space: 'personal' as const } : {}),
  };
}

/** Firma del contenido sincronizable (título, descripción y Markdown). */
export function docSignature(doc: Pick<BardoDocument, 'id' | 'title' | 'description' | 'markdown' | 'space'>): string {
  const payload = toRemotePayload(doc);
  return JSON.stringify([payload.title, payload.description, payload.markdown]);
}

export const isImportBlocked = (doc: Pick<BardoDocument, 'importStatus'> | null | undefined) =>
  doc?.importStatus === 'pending' || doc?.importStatus === 'failed';

export { canEditDoc, canManageDoc, docRole, isPersonalDoc, isSharedWithMe };

export function changeActorName(doc: Partial<BardoDocument> | null | undefined): string {
  return doc?.updatedByName || doc?.createdByName || 'alguien';
}

export function createdActorName(doc: Partial<BardoDocument> | null | undefined): string {
  return doc?.createdByName || 'alguien';
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/** formatChangeTime de BardoEditor.jsx / App.jsx (es-CL, 24 h). */
export function formatChangeTime(doc: Partial<BardoDocument> | null | undefined, now = Date.now()): string {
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
  // Sin Intl.formatToParts (no siempre está en Hermes): mismo formato a mano.
  const date = new Date(stamp);
  return `a las ${pad(date.getHours())}:${pad(date.getMinutes())} del ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** Normaliza un enlace escrito a mano (normalizeLinkUrl de BardoEditor.jsx). */
export function normalizeLinkUrl(raw: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return `https://${value}`;
}
