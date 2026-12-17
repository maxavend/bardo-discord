// Acciones sobre documentos (docAction, App.jsx:2340-2405) y sus diálogos, para
// la biblioteca y —con context 'reader'— para la cabecera del lector del
// equipo editor. Renderiza `dialogs` una vez en la pantalla que usa el hook.
import { canEditDoc, docRole, docSpace, isPersonalDoc, isSharedWithMe } from '@bardo/shared/doc-space.js';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { channelStore, useChannelState } from '@/core';
import { toast } from '@/ui';

import {
  DocsError,
  UNSAVED_MESSAGE,
  archiveDocument,
  createDocument,
  deleteDocumentPermanently,
  fetchDocument,
  moveDocumentToChannel,
  publishDocument,
  restoreDocument,
  setDocumentLinkAccess,
} from './api';
import { DeleteDocDialog, MoveToChannelDialog, NewDocChoiceDialog, PersonalShareDialog, ShareConfirmDialog, TextPreviewSheet } from './dialogs';
import { exportDocument } from './export-file';
import { bodyMarkdown, channelLabel, newLocalId, remoteMarkdown } from './format';
import { ImportError, UPLOAD_TYPES, convertPickedFile } from './import-file';
import { docsLibrary, settleDocument } from './library-store';
import type { DocAction } from './menu';
import { docsHref, go } from './navigation';
import { documentPlainText } from './plain-text';
import { shareBardoLinkWithFeedback } from '@/shell/share-link';
import { clearDraft, readDraft } from './storage';
import type { DocDraft, DocSpace, DocSummary, LinkAccess } from './types';

type Modal =
  | { type: 'delete'; doc: DocSummary; action: 'archive' | 'permanent-delete' | 'remove-failed-import' }
  | { type: 'share'; doc: DocSummary; plannerSessionId?: string | null }
  | { type: 'personal-share'; doc: DocSummary }
  | { type: 'move-to-channel'; doc: DocSummary }
  | { type: 'text-preview'; doc: DocSummary }
  | { type: 'new-doc-choice'; draft: DocDraft; space: DocSpace; title: string };

export interface UseDocActionsOptions {
  context?: 'row' | 'reader';
  /** El documento abierto dejó de estar disponible (archivado o eliminado): volver a la biblioteca. */
  onLeaveDocument?: (doc: DocSummary) => void;
  /** Se compartió en el canal (el lector oculta su aviso «¿Quieres compartirlo…?»). */
  onPublished?: (id: string) => void;
  /** El servidor devolvió una versión nueva del documento (enlace, espacio). */
  onDocumentChanged?: (doc: DocSummary) => void;
}

/** Lector de bytes del archivo elegido (expo-file-system). */
const readPickedBytes = async (uri: string) => new File(uri).bytes();

let uploadingGlobal = false;

export function useDocActions({ context = 'row', onLeaveDocument, onPublished, onDocumentChanged }: UseDocActionsOptions = {}) {
  const { context: channelContext } = useChannelState(channelStore);
  const channel = channelLabel(channelContext?.channelName);
  const [modal, setModal] = useState<Modal | null>(null);
  const [uploading, setUploading] = useState(false);
  const close = useCallback(() => setModal(null), []);
  const leaveRef = useRef(onLeaveDocument);
  useLayoutEffect(() => { leaveRef.current = onLeaveDocument; }, [onLeaveDocument]);

  /** Documento completo (con cuerpo): la lista paginada solo trae resúmenes. */
  const loadFull = useCallback(async (doc: DocSummary): Promise<DocSummary | null> => {
    if (doc.markdown) return doc;
    try {
      const full = await fetchDocument(doc.id);
      if (!full) {
        docsLibrary.patch(doc.id, { deleted: true });
        docsLibrary.confirm(doc.id);
        docsLibrary.refresh();
        toast('Este documento ya no está disponible.');
        return null;
      }
      docsLibrary.remember([full]);
      return full;
    } catch {
      toast('No se pudo abrir el documento. Inténtalo de nuevo.');
      return null;
    }
  }, []);

  const duplicate = useCallback(async (doc: DocSummary) => {
    const source = await loadFull(doc);
    if (!source) return;
    const title = `${source.title || 'Sin título'} (copia)`;
    try {
      const created = await createDocument({
        id: newLocalId(),
        title,
        description: source.description,
        markdown: remoteMarkdown(title, bodyMarkdown(source.markdown, source.title)),
        // Una copia de algo compartido contigo es tuya: queda en tu espacio personal.
        space: docSpace(source),
      }, 'No se pudo duplicar el documento. Inténtalo de nuevo.');
      docsLibrary.remember([created]);
      docsLibrary.refresh();
      toast(isSharedWithMe(source) ? 'Copia guardada en Personal' : 'Documento duplicado');
      go(docsHref.reader(created.id));
    } catch (error) {
      toast((error as Error).message);
    }
  }, [loadFull]);

  const archive = useCallback((doc: DocSummary) => {
    // Optimista como la web: el documento sale de Activos al instante.
    docsLibrary.patch(doc.id, { archived: true, archivedAt: new Date().toISOString() });
    toast('Documento archivado');
    if (context === 'reader') leaveRef.current?.(doc);
    archiveDocument(doc.id)
      .then(() => {
        docsLibrary.confirm(doc.id);
        docsLibrary.refresh();
      })
      .catch((error: Error) => {
        docsLibrary.unpatch(doc.id);
        docsLibrary.refresh();
        toast(error.message);
      });
  }, [context]);

  const restore = useCallback(async (doc: DocSummary) => {
    docsLibrary.patch(doc.id, { archived: false, archivedAt: null });
    toast('Documento restaurado');
    try {
      const restored = await restoreDocument(doc.id);
      docsLibrary.confirm(doc.id);
      if (restored) onDocumentChanged?.(restored);
      docsLibrary.refresh();
    } catch (error) {
      docsLibrary.unpatch(doc.id);
      docsLibrary.refresh();
      toast((error as Error).message);
    }
  }, [onDocumentChanged]);

  const removePermanently = useCallback(async (doc: DocSummary) => {
    try {
      await deleteDocumentPermanently(doc.id);
    } catch (error) {
      toast((error as Error).message);
      return;
    }
    docsLibrary.patch(doc.id, { deleted: true });
    docsLibrary.confirm(doc.id);
    docsLibrary.forget(doc.id);
    docsLibrary.refresh();
    toast('Documento eliminado');
    leaveRef.current?.(doc);
  }, []);

  /** Importación que no se pudo leer: archivar y luego eliminar definitivamente (App.jsx:2014-2040). */
  const removeFailedImport = useCallback(async (doc: DocSummary) => {
    docsLibrary.patch(doc.id, { archived: true, archivedAt: new Date().toISOString() });
    leaveRef.current?.(doc);
    try {
      await archiveDocument(doc.id);
      docsLibrary.confirm(doc.id);
      if (!(await settleDocument(doc.id))) {
        throw new DocsError('No pudimos conectar con Bardo. El documento quedó archivado: vuelve a intentarlo desde Archivados.');
      }
      await deleteDocumentPermanently(doc.id);
      docsLibrary.patch(doc.id, { deleted: true });
      docsLibrary.confirm(doc.id);
      docsLibrary.forget(doc.id);
      toast('Documento eliminado');
    } catch (error) {
      toast(error instanceof DocsError && error.status === 403
        ? 'Lo archivamos, pero solo quien subió el archivo o quien modera el canal puede eliminarlo definitivamente.'
        : (error as Error)?.message || 'No se pudo eliminar el documento. Inténtalo de nuevo.');
    } finally {
      docsLibrary.refresh();
    }
  }, []);

  const publish = useCallback(async (doc: DocSummary, plannerSessionId: string | null = null) => {
    try {
      if (!(await settleDocument(doc.id))) throw new DocsError(UNSAVED_MESSAGE);
      await publishDocument(doc.id, { plannerSessionId });
      onPublished?.(doc.id);
      toast(`Documento compartido en ${channel}`);
    } catch (error) {
      toast((error as Error)?.message || 'No se pudo compartir el documento en el canal. Inténtalo de nuevo.');
    }
  }, [channel, onPublished]);

  const adopt = useCallback((doc: DocSummary) => {
    docsLibrary.patch(doc.id, { space: doc.space, role: doc.role, linkAccess: doc.linkAccess, ownerId: doc.ownerId });
    docsLibrary.confirm(doc.id);
    docsLibrary.remember([doc]);
    docsLibrary.refresh();
    onDocumentChanged?.(doc);
  }, [onDocumentChanged]);

  const changeLinkAccess = useCallback(async (id: string, linkAccess: LinkAccess) => {
    if (!(await settleDocument(id))) throw new DocsError(UNSAVED_MESSAGE);
    const updated = await setDocumentLinkAccess(id, linkAccess);
    adopt(updated);
    setModal(current => (current?.type === 'personal-share' && current.doc.id === id ? { ...current, doc: { ...current.doc, ...updated } } : current));
  }, [adopt]);

  const move = useCallback(async (doc: DocSummary) => {
    try {
      if (!(await settleDocument(doc.id))) throw new DocsError(UNSAVED_MESSAGE);
      adopt(await moveDocumentToChannel(doc.id));
      toast(`Ahora está en ${channel}`);
    } catch (error) {
      toast((error as Error)?.message || 'No se pudo llevar el documento a este canal. Inténtalo de nuevo.');
    }
  }, [adopt, channel]);

  const shareLink = useCallback(async (doc: DocSummary) => {
    await shareBardoLinkWithFeedback('doc', { id: doc.id, title: doc.title });
  }, []);

  const run = useCallback(async (action: DocAction, doc: DocSummary) => {
    switch (action) {
      case 'open':
        go(docsHref.reader(doc.id));
        return;
      case 'edit':
        if (canEditDoc(doc)) go(docsHref.editor(doc.id));
        return;
      case 'duplicate':
        await duplicate(doc);
        return;
      case 'archive':
      case 'permanent-delete':
      case 'remove-failed-import':
        setModal({ type: 'delete', doc, action });
        return;
      case 'restore':
        await restore(doc);
        return;
      case 'copy': {
        const full = await loadFull(doc);
        if (!full) return;
        const copied = await Clipboard.setStringAsync(documentPlainText(full)).catch(() => false);
        if (copied !== false) toast('Texto copiado');
        else {
          toast('No se pudo copiar automáticamente. Selecciona el texto y cópialo desde aquí.');
          setModal({ type: 'text-preview', doc: full });
        }
        return;
      }
      case 'publish':
        setModal({ type: 'share', doc });
        return;
      case 'share-link':
        // Un personal propio primero decide quién puede abrir el enlace.
        if (isPersonalDoc(doc) && docRole(doc) === 'owner') setModal({ type: 'personal-share', doc });
        else await shareLink(doc);
        return;
      case 'move-to-channel':
        setModal({ type: 'move-to-channel', doc });
        return;
      case 'text-preview': {
        const full = await loadFull(doc);
        if (full) setModal({ type: 'text-preview', doc: full });
        return;
      }
      case 'markdown': {
        const full = await loadFull(doc);
        if (full) await exportDocument(full, 'md');
        return;
      }
      case 'pdf':
      case 'docx':
        await exportDocument(doc, action);
        return;
    }
  }, [duplicate, loadFull, restore, shareLink]);

  /** «Nuevo»: con un borrador guardado, pregunta (NewDocChoiceDialog). */
  const startNewDoc = useCallback((space: DocSpace = 'channel', title = '') => {
    const draft = readDraft();
    if (draft) {
      setModal({ type: 'new-doc-choice', draft, space, title });
      return;
    }
    clearDraft();
    go(docsHref.newDoc(space, title));
  }, []);

  const continueDraft = useCallback(() => {
    const draft = readDraft();
    setModal(null);
    go(docsHref.newDoc(docSpace(draft)));
  }, []);

  /** «Subir archivo»: selector de iOS → conversión → POST /api/docs → lector. */
  const upload = useCallback(async (space: DocSpace = 'channel') => {
    if (uploadingGlobal) {
      toast('Ya se está subiendo un archivo. Espera a que termine para subir otro.');
      return;
    }
    const picked = await DocumentPicker.getDocumentAsync({ type: UPLOAD_TYPES, copyToCacheDirectory: true, multiple: false }).catch(() => null);
    const asset = picked && !picked.canceled ? picked.assets?.[0] : null;
    if (!asset) return;
    uploadingGlobal = true;
    setUploading(true);
    try {
      toast(`Subiendo «${asset.name || 'archivo'}»…`);
      const imported = await convertPickedFile(
        { uri: asset.uri, name: asset.name, size: asset.size, mimeType: asset.mimeType },
        readPickedBytes,
      );
      const created = await createDocument({
        id: newLocalId(),
        title: imported.title,
        description: '',
        markdown: remoteMarkdown(imported.title, bodyMarkdown(imported.markdown, imported.title)),
        space,
      }, 'No se pudo crear el documento. Inténtalo de nuevo.');
      docsLibrary.remember([{ ...created, origin: 'Subido a Bardo' }]);
      docsLibrary.refresh();
      toast(space === 'personal' ? 'Documento personal creado a partir del archivo' : 'Documento creado a partir del archivo');
      go(docsHref.reader(created.id, { prompt: space === 'personal' ? null : 'share' }));
    } catch (error) {
      // Solo mensajes propios en español; nunca el texto interno del conversor.
      toast(error instanceof ImportError
        ? error.userMessage
        : error instanceof DocsError
          ? error.message
          : 'No pudimos leer este archivo. Puede estar dañado o en un formato que Bardo no reconoce.');
    } finally {
      uploadingGlobal = false;
      setUploading(false);
    }
  }, []);

  const dialogs = (
    <>
      <DeleteDocDialog
        doc={modal?.type === 'delete' ? modal.doc : null}
        action={modal?.type === 'delete' ? modal.action : 'archive'}
        onClose={close}
        onConfirm={async () => {
          if (modal?.type !== 'delete') return;
          if (modal.action === 'archive') archive(modal.doc);
          else if (modal.action === 'permanent-delete') await removePermanently(modal.doc);
          else void removeFailedImport(modal.doc);
        }}
      />
      <ShareConfirmDialog
        doc={modal?.type === 'share' ? modal.doc : null}
        channel={channel}
        onClose={close}
        onConfirm={async () => {
          if (modal?.type === 'share') await publish(modal.doc, modal.plannerSessionId ?? null);
        }}
      />
      <MoveToChannelDialog
        doc={modal?.type === 'move-to-channel' ? modal.doc : null}
        channel={channel}
        onClose={close}
        onConfirm={async () => {
          if (modal?.type === 'move-to-channel') await move(modal.doc);
        }}
      />
      <PersonalShareDialog
        doc={modal?.type === 'personal-share' ? modal.doc : null}
        onClose={close}
        onChangeAccess={changeLinkAccess}
        onShareLink={doc => void shareLink(doc)}
      />
      <TextPreviewSheet doc={modal?.type === 'text-preview' ? modal.doc : null} onClose={close} />
      <NewDocChoiceDialog
        draft={modal?.type === 'new-doc-choice' ? modal.draft : null}
        onClose={close}
        onContinue={continueDraft}
        onStartNew={() => {
          const space = modal?.type === 'new-doc-choice' ? modal.space : 'channel';
          setModal(null);
          clearDraft();
          toast('Borrador descartado');
          go(docsHref.newDoc(space, modal?.type === 'new-doc-choice' ? modal.title : ''));
        }}
      />
    </>
  );

  return {
    run,
    dialogs,
    uploading,
    upload,
    startNewDoc,
    continueDraft,
    /** Para el lector: compartir en el canal sin pasar por el menú (con su confirmación). */
    confirmPublish: (doc: DocSummary, plannerSessionId: string | null = null) => setModal({ type: 'share', doc, plannerSessionId }),
    channel,
  };
}
