// Formas de Documentos. `DocSummary` es la de `serialize()` del Worker
// (src/docs-api.js:71-95): la lista paginada (`summary=1`) la trae con
// `markdown: ''`; GET /api/docs/:id la trae completa.
export type DocSpace = 'channel' | 'personal';
export type DocRole = 'channel' | 'owner' | 'editor' | 'viewer';
export type LinkAccess = 'none' | 'read' | 'edit';
export type ImportStatus = 'ready' | 'pending' | 'failed';
export type LibraryTab = 'active' | 'archived';

export interface DocSummary {
  id: string;
  space: DocSpace;
  role: DocRole | null;
  linkAccess: LinkAccess | null;
  ownerId: string | null;
  title: string;
  description: string;
  markdown: string;
  sourceName: string | null;
  sourceType: string;
  sourceMime?: string | null;
  importStatus: ImportStatus | string;
  hasSource: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  archived: boolean;
  createdBy?: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  /** Etiqueta de origen que pone el cliente («Creado en Bardo», «Desde Discord»…). */
  origin?: string;
}

export interface DocCounts {
  active: number;
  archived: number;
}

export interface DocPage {
  rows: DocSummary[];
  counts: DocCounts | null;
  nextCursor: string | null;
}

/** Borrador del documento nuevo (lo escribe el editor; App.jsx:2604-2613). */
export interface DocDraft {
  title?: string;
  description?: string;
  body?: string;
  updatedAt?: string;
  space?: DocSpace;
}

/** Posición de lectura guardada por el lector (App.jsx:1864-1894). */
export interface LastOpened {
  id: string;
  offset?: number;
  at?: number;
}
