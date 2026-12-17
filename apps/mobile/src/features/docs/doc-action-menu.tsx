// Menú «⋮» de un documento como menú nativo de iOS (UIMenu vía @expo/ui), con
// los ítems de docMenuEntries (mismo orden y copia que la web) y SF Symbols
// equivalentes a los íconos lucide de la web.
import type { SFSymbol } from 'sf-symbols-typescript';

import { DropdownMenu, MenuIcon, type MenuItem } from '@/ui';

import { exportsAvailable } from './export-file';
import { docMenuEntries, type DocAction, type DocMenuEntry } from './menu';
import type { DocSummary } from './types';

const SYMBOLS: Record<DocAction, SFSymbol> = {
  open: 'eye',
  edit: 'pencil',
  duplicate: 'plus.square.on.square',
  copy: 'doc.text',
  publish: 'paperplane',
  'share-link': 'link',
  'move-to-channel': 'folder.badge.plus',
  pdf: 'doc.richtext',
  docx: 'doc.text',
  markdown: 'doc.plaintext',
  'text-preview': 'eye',
  restore: 'archivebox',
  'permanent-delete': 'trash',
  archive: 'archivebox',
  'remove-failed-import': 'trash',
};

function toMenuItems(entries: DocMenuEntry[], onAction: (action: DocAction) => void): MenuItem[] {
  // Un separador al inicio o repetido no se dibuja.
  const items: MenuItem[] = [];
  entries.forEach(entry => {
    if (entry.type === 'separator') {
      if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' });
    } else if (entry.type === 'submenu') {
      items.push({ type: 'submenu', label: entry.label, icon: 'arrow.down.doc', items: toMenuItems(entry.items, onAction) });
    } else {
      items.push({ label: entry.label, icon: SYMBOLS[entry.action], destructive: entry.destructive, onSelect: () => onAction(entry.action) });
    }
  });
  while (items.length && items[items.length - 1].type === 'separator') items.pop();
  return items;
}

export interface DocActionMenuProps {
  doc: DocSummary;
  onAction: (action: DocAction, doc: DocSummary) => void;
  triggerLabel?: string;
  context?: 'row' | 'reader';
}

export function DocActionMenu({ doc, onAction, triggerLabel = 'Más acciones', context = 'row' }: DocActionMenuProps) {
  // «Llevar a este canal» también en modo demo: su backend simulado lo implementa.
  const items = toMenuItems(docMenuEntries(doc, { context, isProduction: exportsAvailable(), canMove: true }), action => onAction(action, doc));
  return (
    <DropdownMenu
      accessibilityLabel={triggerLabel}
      items={items}
      trigger={<MenuIcon />}
    />
  );
}
