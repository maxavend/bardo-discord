// Ítems del menú de acciones de un documento (DocActionMenu, App.jsx:429-549)
// como datos puros: mismo orden, copia y condiciones que la web. La vista los
// convierte en un menú nativo (UIMenu) con SF Symbols.
import { canEditDoc, canManageDoc, docRole, isPersonalDoc } from '@bardo/shared/doc-space.js';

import { isImportBlocked } from './format';
import type { DocSummary } from './types';

export type DocAction =
  | 'open'
  | 'edit'
  | 'duplicate'
  | 'copy'
  | 'publish'
  | 'share-link'
  | 'move-to-channel'
  | 'pdf'
  | 'docx'
  | 'markdown'
  | 'text-preview'
  | 'restore'
  | 'permanent-delete'
  | 'archive'
  | 'remove-failed-import';

export type DocMenuEntry =
  | { type: 'item'; action: DocAction; label: string; destructive?: boolean }
  | { type: 'separator' }
  | { type: 'submenu'; label: string; items: DocMenuEntry[] };

export interface DocMenuOptions {
  /** 'reader': la cabecera ya muestra Editar y Compartir en el canal. */
  context?: 'row' | 'reader';
  /** Con Worker real: PDF, Word y «Llevar a este canal» (window.__BARDO_PRODUCTION__). */
  isProduction?: boolean;
  /** «Llevar a este canal» (por defecto, igual que isProduction). */
  canMove?: boolean;
}

const item = (action: DocAction, label: string, destructive = false): DocMenuEntry => ({ type: 'item', action, label, ...(destructive ? { destructive } : {}) });
const separator: DocMenuEntry = { type: 'separator' };

export function docMenuEntries(doc: DocSummary, { context = 'row', isProduction = true, canMove = isProduction }: DocMenuOptions = {}): DocMenuEntry[] {
  const inReader = context === 'reader';
  const blocked = isImportBlocked(doc);
  const personal = isPersonalDoc(doc);
  const ownsPersonal = personal && docRole(doc) === 'owner';
  const canManage = canManageDoc(doc);
  const entries: DocMenuEntry[] = [];

  if (!inReader) entries.push(item('open', 'Abrir'));
  if (!blocked) {
    if (!inReader && canEditDoc(doc)) entries.push(item('edit', 'Editar'));
    entries.push(item('duplicate', personal && !ownsPersonal ? 'Guardar una copia personal' : 'Duplicar'));
    entries.push(item('copy', 'Copiar texto'));
    if (!inReader && !personal) entries.push(item('publish', 'Compartir en el canal'));
    if (!doc.archived && (!inReader || !personal)) entries.push(item('share-link', ownsPersonal ? 'Compartir…' : 'Compartir enlace'));
    if (ownsPersonal && !doc.archived && canMove) entries.push(item('move-to-channel', 'Llevar a este canal'));
    entries.push(separator);
    entries.push({
      type: 'submenu',
      label: 'Descargar',
      items: [
        ...(isProduction ? [item('pdf', 'PDF (.pdf)'), item('docx', 'Word (.docx)')] : []),
        item('markdown', 'Texto con formato (.md)'),
        separator,
        item('text-preview', 'Ver como texto'),
      ],
    });
  }
  if (canManage) {
    entries.push(separator);
    if (doc.archived) {
      entries.push(item('restore', 'Restaurar documento'));
      entries.push(item('permanent-delete', 'Eliminar definitivamente', true));
    } else {
      entries.push(item('archive', 'Archivar documento'));
    }
  }
  return entries;
}

/** Lista plana de acciones (para pruebas y accesibilidad). */
export function flattenMenu(entries: DocMenuEntry[]): DocAction[] {
  return entries.flatMap(entry => (entry.type === 'item' ? [entry.action] : entry.type === 'submenu' ? flattenMenu(entry.items) : []));
}
