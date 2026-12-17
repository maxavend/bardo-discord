// API pública del lector y el editor de documentos (equipo editor).
// Rutas: app/(channel)/(tabs)/docs/[docId]/index.tsx (lector) y edit.tsx (editor).
export { ReaderScreen } from './reader/reader-screen';
export type { ReaderScreenProps } from './reader/reader-screen';
export { EditorScreen } from './editor/editor-screen';

// Navegación: el contrato vive en Documentos; se reexporta para las rutas.
export { docsHref, NEW_DOC_ID } from '@/features/docs';

// Datos de documentos abiertos (caché + cola de guardado sin conexión).
export {
  adoptServerDocument,
  createDocument,
  fetchDocument,
  forgetDocument,
  getDocument,
  hasPendingChanges,
  primeDocuments,
  retrySync,
  settleDocument,
  toggleChecklistItem,
} from './sync/docs-store';
export type { CreateDocumentInput } from './sync/docs-store';
export { useDocument } from './sync/use-document';
export type { BardoDocument } from './model/doc';

// Importación de PDF/Word pendiente (subidas desde Discord).
export { normalizePendingImport, importFailureFor } from './import/normalize-pending';
// El conversor PDF/Word (OfficeImporterHost) NO se exporta aquí para que el
// paquete compile sin unpdf/mammoth/turndown: importarlo desde
// '@/features/editor/import/office-importer-host' una vez instaladas.
