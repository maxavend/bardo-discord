// API pública del módulo Documentos (equipo docs) para el lector/editor
// (equipo editor), Inicio y otros módulos. Importa desde '@/features/docs'.
export { DocsLibraryScreen } from './library-screen';

// Navegación (contrato de rutas con el equipo editor).
export { docsHref, NEW_DOC_ID } from './navigation';

// Acciones de documento + diálogos (archivar, restaurar, eliminar, duplicar,
// copiar, compartir, mover, exportar, ver como texto, nuevo, subir archivo).
export { useDocActions } from './use-doc-actions';
export type { UseDocActionsOptions } from './use-doc-actions';
export { DocActionMenu } from './doc-action-menu';
export type { DocActionMenuProps } from './doc-action-menu';
export { docMenuEntries, flattenMenu } from './menu';
export type { DocAction, DocMenuEntry } from './menu';

// Estado compartido de la biblioteca y puntos de extensión.
export { docsLibrary, useDocsLibrary, registerDocsSettle, settleDocument } from './library-store';
export { registerDocumentConverter, hasDocumentConverter, ImportError, convertPickedFile } from './import-file';
export type { DocumentConverter, PickedFile, ImportedDocument } from './import-file';

// Datos y textos.
export * as docsApi from './api';
export { userFacingError, DocsError, UNSAVED_MESSAGE, NETWORK_ERROR_MESSAGE } from './api';
export { exportDocument, downloadOriginal, exportsAvailable } from './export-file';
export { shareBardoLink, shareBardoLinkWithFeedback, SHARE_TARGETS } from '@/shell/share-link';
export {
  bodyMarkdown,
  changeActorName,
  channelLabel,
  documentFileStem,
  documentMarkdown,
  formatChangeTime,
  isImportBlocked,
  newLocalId,
  remoteMarkdown,
} from './format';
export { documentPlainText, markdownToPlainText } from './plain-text';
export { readDraft, clearDraft, readLastOpened, docsKey, currentDocsScope } from './storage';
export type * from './types';
