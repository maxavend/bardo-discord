import { Archive, File, TriangleAlert, UsersRound, type LucideIcon } from 'lucide-react-native';
import { memo } from 'react';
import { ListItem, listDate } from '@/ui';

import { DocActionMenu } from './doc-action-menu';
import { rowIconKind, listContext, listDetails, type RowIconKind } from './format';
import type { DocAction } from './menu';
import type { DocSummary } from './types';

const ROW_ICONS: Record<RowIconKind, LucideIcon> = {
  archived: Archive,
  failed: TriangleAlert,
  shared: UsersRound,
  file: File,
};

export const DocRow = memo(function DocRow({ doc, now, last, onOpen, onAction }: {
  doc: DocSummary;
  now: number;
  last: boolean;
  onOpen: (doc: DocSummary) => void;
  onAction: (action: DocAction, doc: DocSummary) => void;
}) {
  const title = doc.title || 'Sin título';
  return (
    <ListItem title={title} detail={listContext(doc)} end={listDate(doc.archivedAt || doc.updatedAt || doc.createdAt)}
      label={title + '. ' + listDetails(doc, now)} hint="Abre el documento" last={last}
      icon={ROW_ICONS[rowIconKind(doc)]} onPress={() => onOpen(doc)}
      actions={<DocActionMenu doc={doc} onAction={onAction} triggerLabel={'Más acciones de ' + title} />} />
  );
});
