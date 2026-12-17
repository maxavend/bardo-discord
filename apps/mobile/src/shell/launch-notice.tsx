// Aviso al abrir un enlace que no se puede mostrar (LaunchNoticeDialog de la
// web): sin acceso, documento archivado (con «Restaurar») o que ya no existe.
import { useState } from 'react';

import { toast } from '@/lib/toast';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui';
import { clearLaunchNotice, restoreLaunchDocument, useLaunchNotice } from './launch';
import { launchNoticeCopy } from './model';

export function LaunchNoticeDialog() {
  const notice = useLaunchNotice();
  const [restoring, setRestoring] = useState(false);
  if (!notice) return null;
  const copy = launchNoticeCopy(notice);

  const restore = async () => {
    if (notice.kind !== 'archived') return;
    setRestoring(true);
    const ok = await restoreLaunchDocument(notice.id);
    setRestoring(false);
    if (!ok) toast('No se pudo restaurar el documento. Inténtalo de nuevo.');
  };

  return (
    <Dialog open dismissible={!restoring} onOpenChange={open => !open && !restoring && clearLaunchNotice()} accessibilityLabel={copy.title}>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        {notice.kind === 'archived' ? (
          <>
            <Button variant="outline" disabled={restoring} onPress={clearLaunchNotice}>Cerrar</Button>
            <Button loading={restoring} onPress={() => void restore()} haptic>Restaurar</Button>
          </>
        ) : (
          <Button onPress={clearLaunchNotice}>Entendido</Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
