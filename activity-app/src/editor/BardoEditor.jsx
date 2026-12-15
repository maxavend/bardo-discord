import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Plate, PlateContainer } from 'platejs/react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Check, Clock, ChevronLeft } from '@keyline-icons/react';
import { toast } from '@/lib/toast';

import { createBardoEditor } from './bardo-editor-kit.js';
import { htmlToPlateValue, plateValueToHtml } from './bardo-editor-serialization.js';
import { BardoToolbar } from './BardoToolbar.jsx';
import { BardoEditorSurface } from './BardoEditorSurface.jsx';
import { BardoSlashMenu } from './BardoSlashMenu.jsx';
import { BardoBlockDragHandle } from './BardoBlockDragHandle.jsx';
import { DOCS_KEYS, scopedDocsKey } from '../docs-storage.js';
import { flattenPastedTitle, htmlToPlainText } from '../docs-text.js';
import { copyTextToClipboard } from '../docs-clipboard.js';
import {isVoiceNoteId, voiceNoteIdFromClipboard, voiceNoteName, voiceNoteNode} from '../voice/document-voice-reference.js';
import {currentVoiceStorage} from '../voice/voice-storage.js';
import '../voice/DocumentVoicePlayer.jsx';

const AUTOSAVE_DELAY_MS = 1500;
// Copia local de seguridad mientras se escribe: no depende de que el navegador
// alcance a disparar pagehide/visibilitychange (Discord puede matar el iframe).
const JOURNAL_DELAY_MS = 250;
const UNTITLED = 'Sin título';

// Cortos a propósito: deben caber junto a "Listo" en Discord móvil (~380 px).
const SYNC_LABELS = {
  saving: 'Guardando…',
  saved: 'Guardado',
  offline: 'Sin conexión',
  error: 'No se guardó',
  conflict: 'Se guardó una copia',
};

const SYNC_HINTS = {
  offline: 'Tus cambios se enviarán cuando vuelva la conexión.',
};


// La navegación necesita consultar el estado de inmediato. Solo el indicador
// se suscribe para que la primera tecla no vuelva a renderizar todo Plate.
function createDirtyState() {
  let dirty = false;
  const listeners = new Set();
  return {
    get: () => dirty,
    set(value) {
      if (dirty === value) return;
      dirty = value;
      listeners.forEach(notify => notify());
    },
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
}

function SaveIndicator({dirty, localSaveFailed, syncState, remoteSync, personal, isNew, readOnly, readOnlyMessage}) {
  const isDirty = useSyncExternalStore(dirty.subscribe, dirty.get);
  const syncKey = isDirty ? 'saving' : remoteSync ? (syncState?.state || 'saved') : 'saved';
  const saveState = readOnly
    ? (readOnlyMessage ? 'Solo lectura' : 'Procesando…')
    : localSaveFailed
      ? 'No se guardó'
    : isNew
      ? (isDirty ? 'Guardando…' : 'Borrador')
      : (SYNC_LABELS[syncKey] || 'Guardado');
  const saveStateTitle = localSaveFailed
    ? 'No pudimos guardar en este dispositivo. Mantén esta página abierta y vuelve a pulsar Listo.'
    : isNew
    ? (personal ? 'Al pulsar Listo se guarda en tu espacio personal. Solo tú lo ves.' : 'Solo tú lo ves hasta que pulses Listo.')
    : (!isDirty && remoteSync && syncState?.message) || SYNC_HINTS[syncKey] || undefined;

  return (
    <span
      className="save-state text-xs"
      data-dirty={isDirty ? 'true' : 'false'}
      data-sync-state={localSaveFailed ? 'error' : isDirty ? 'dirty' : syncState?.state || 'saved'}
      title={saveStateTitle}
      aria-live="polite"
    >
      {!readOnly && !localSaveFailed && (saveState === 'Guardando…' ? <Clock width={14} height={14} aria-hidden="true" /> : saveState === 'Guardado' ? <Check width={14} height={14} aria-hidden="true" /> : null)}
      <span className="save-state-label">{saveState}</span>
    </span>
  );
}

function initialSyncState(docId, remoteSync) {
  if (!remoteSync || !docId) return {state: 'saved'};
  try {
    return window.__bardoDocSyncState?.(docId) || {state: 'saved'};
  } catch {
    return {state: 'saved'};
  }
}

function singleLinePaste(e) {
  e.preventDefault();
  const text = flattenPastedTitle(e.clipboardData.getData('text/plain'));
  const input = e.currentTarget;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  const next = input.value.slice(0, start) + text + input.value.slice(end);
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, next);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  requestAnimationFrame(() => input.setSelectionRange(start + text.length, start + text.length));
}

function normalizeLinkUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return `https://${value}`;
}

function changeActorName(doc) {
  return doc?.updatedByName || doc?.createdByName || 'alguien';
}

function createdActorName(doc) {
  return doc?.createdByName || 'alguien';
}

function formatChangeTime(doc) {
  const stamp = new Date(doc?.updatedAt || doc?.createdAt || Date.now()).getTime();
  if (!Number.isFinite(stamp)) return 'ahora';
  const diff = Math.max(0, Date.now() - stamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours === 1 ? '1 hora' : `${hours} horas`}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days === 1 ? '1 día' : `${days} días`}`;

  const parts = new Intl.DateTimeFormat('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    // es-CL usa 12 h por defecto y aquí no se muestra «p. m.»: 18:00 salía como 06:00.
    hourCycle: 'h23',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date(stamp));
  const value = type => parts.find(part => part.type === type)?.value || '';
  return `a las ${value('hour')}:${value('minute')} del ${value('day')}/${value('month')}/${value('year')}`;
}

export function BardoEditor({
  doc,
  isNew,
  readOnly = false,
  readOnlyMessage = '',
  remoteSync = false,
  // Documento del espacio personal (o que se creará ahí): cambia «volver» y la etiqueta.
  personal = false,
  onBack,
  onFinish,
  onAutosave,
  onJournal,
  onOpenLink,
  voiceNotes,
  themeModeMenu: ThemeModeMenu,
}) {
  const initialDraft = useMemo(() => {
    if (!isNew) return null;
    try {
      return JSON.parse(localStorage.getItem(scopedDocsKey(DOCS_KEYS.draft)) || 'null');
    } catch {
      return null;
    }
  }, [isNew]);

  // "Sin título" es el valor por defecto del servidor: se muestra como placeholder.
  const initialTitle = doc ? (doc.title === UNTITLED ? '' : doc.title ?? '') : initialDraft?.title ?? '';
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(doc?.description ?? initialDraft?.description ?? '');
  const [dirty] = useState(createDirtyState);
  const [localSaveFailed, setLocalSaveFailed] = useState(false);
  const [syncState, setSyncState] = useState(() => initialSyncState(doc?.id, remoteSync && !isNew));
  const docId = doc?.id;
  const [isExiting, setIsExiting] = useState(false);

  // El editor se crea una sola vez por montaje (App usa una key por documento y
  // revisión), así los autosaves que cambian `doc.body` no reinician el contenido.
  const [editor] = useState(() => createBardoEditor(
    htmlToPlateValue(doc?.body ?? initialDraft?.body ?? '<p><br></p>')
  ));

  const shellRef = useRef(null);
  const bodyRef = useRef(null);
  const titleInputRef = useRef(null);
  const descriptionInputRef = useRef(null);
  const toolbarContainerRef = useRef(null);
  const saveTimer = useRef(null);
  const journalTimer = useRef(null);
  const exitTimer = useRef(null);

  const titleRef = useRef(title);
  const descriptionRef = useRef(description);
  titleRef.current = title;
  descriptionRef.current = description;

  const currentSnapshot = useCallback(() => {
    const bodyHtml = plateValueToHtml(editor.children);
    return {
      title: titleRef.current.trim(),
      description: descriptionRef.current.trim(),
      body: bodyHtml,
      updatedAt: new Date().toISOString(),
    };
  }, [editor]);

  const onAutosaveRef = useRef(onAutosave);
  onAutosaveRef.current = onAutosave;
  const onJournalRef = useRef(onJournal);
  onJournalRef.current = onJournal;

  const flushSave = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    clearTimeout(journalTimer.current);
    journalTimer.current = null;
    const snap = currentSnapshot();
    if (readOnly) return snap;
    let saved = false;
    try {
      saved = onAutosaveRef.current?.(snap) !== false;
    } catch (error) {
      console.warn('Bardo Docs: no se pudo guardar el documento', error);
    }
    if (!saved) {
      // Keep both the editor and its freshest recovery snapshot alive. A quota
      // error must not clear dirty state or navigate away from the only copy.
      try { onJournalRef.current?.(snap); } catch {}
      dirty.set(true);
      setLocalSaveFailed(true);
      return null;
    }
    setLocalSaveFailed(false);
    dirty.set(false);
    if (remoteSync && !isNew && docId) {
      setSyncState(initialSyncState(docId, true));
    }
    return snap;
  }, [dirty, currentSnapshot, docId, isNew, readOnly, remoteSync]);

  const flushRef = useRef(flushSave);
  flushRef.current = flushSave;

  const markDirty = useCallback(() => {
    if (readOnly) return;
    dirty.set(true);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => flushRef.current(), AUTOSAVE_DELAY_MS);
    if (!journalTimer.current) {
      journalTimer.current = setTimeout(() => {
        journalTimer.current = null;
        if (!dirty.get()) return;
        try {
          onJournalRef.current?.(currentSnapshot());
        } catch (error) {
          console.warn('Bardo Docs: no se pudo guardar la copia local de seguridad', error);
        }
      }, JOURNAL_DELAY_MS);
    }
  }, [dirty, currentSnapshot, readOnly]);

  // Guardar siempre antes de perder el editor: al ocultar/cerrar la página,
  // al cambiar de ruta y al desmontar.
  useEffect(() => {
    const flushIfDirty = () => {
      if (dirty.get()) flushRef.current();
    };
    // The router invokes this before changing the mounted route (including
    // browser history). A hashchange listener alone runs too late to stop it.
    const beforeNavigate = () => !dirty.get() || flushRef.current() !== null;
    const previousBeforeNavigate = window.__bardoBeforeNavigate;
    window.__bardoBeforeNavigate = beforeNavigate;
    // Al cerrar u ocultar: encolar el último snapshot y enviarlo de inmediato con
    // keepalive. Los listeners van en fase de captura para correr ANTES que los
    // del bridge (que se registraron antes y envían la cola con keepalive).
    const flushForUnload = (event) => {
      flushIfDirty();
      if (event?.type === 'beforeunload' && dirty.get()) {
        event.preventDefault();
        event.returnValue = '';
      }
      try {
        window.__bardoDocsSync?.flushKeepalive?.();
      } catch {}
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushForUnload();
    };
    window.addEventListener('pagehide', flushForUnload, {capture: true});
    window.addEventListener('beforeunload', flushForUnload, {capture: true});
    window.addEventListener('hashchange', flushIfDirty);
    document.addEventListener('visibilitychange', onVisibility, {capture: true});
    return () => {
      if (window.__bardoBeforeNavigate === beforeNavigate) {
        if (previousBeforeNavigate) window.__bardoBeforeNavigate = previousBeforeNavigate;
        else delete window.__bardoBeforeNavigate;
      }
      window.removeEventListener('pagehide', flushForUnload, {capture: true});
      window.removeEventListener('beforeunload', flushForUnload, {capture: true});
      window.removeEventListener('hashchange', flushIfDirty);
      document.removeEventListener('visibilitychange', onVisibility, {capture: true});
      flushIfDirty();
    };
  }, [dirty]);

  // Estado real de sincronización con el servidor (modo Discord).
  useEffect(() => {
    if (!remoteSync || isNew || !docId) return undefined;
    const onStatus = event => {
      const detail = event.detail || {};
      if (detail.scope !== 'docs' || detail.id !== docId) return;
      setSyncState({state: detail.state, message: detail.message});
    };
    window.addEventListener('bardo-sync-status', onStatus);
    return () => window.removeEventListener('bardo-sync-status', onStatus);
  }, [docId, isNew, remoteSync]);

  const leaveEditor = useCallback((callback) => {
    if (exitTimer.current) return;
    setIsExiting(true);
    exitTimer.current = setTimeout(() => {
      exitTimer.current = null;
      let completed = false;
      try {
        completed = callback() !== false;
      } catch (error) {
        console.warn('Bardo Docs: no se pudo terminar el guardado', error);
      }
      if (!completed) {
        // Publishing a draft can fail after its own autosave succeeded.
        // Restore the editor so another press of Listo can retry that write.
        setIsExiting(false);
        dirty.set(true);
        setLocalSaveFailed(true);
      }
    }, 150);
  }, [dirty]);

  const finish = () => {
    if (isExiting) return;
    if (readOnly) {
      leaveEditor(onBack);
      return;
    }
    const snap = flushSave();
    if (!snap) return;
    leaveEditor(() => onFinish(snap));
  };

  useLayoutEffect(() => {
    [titleInputRef.current, descriptionInputRef.current].forEach(input => {
      if (!input) return;
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
    });
  }, [title, description]);

  useEffect(() => () => {
    clearTimeout(saveTimer.current);
    clearTimeout(journalTimer.current);
    clearTimeout(exitTimer.current);
  }, []);

  // Título y descripción: Ctrl/Cmd+Z es el deshacer nativo de cada campo (no
  // toca el cuerpo). Enter pasa al siguiente campo.
  const handleTitleKey = e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      descriptionInputRef.current?.focus();
    }
  };

  const handleDescriptionKey = e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor.tf.focus();
    }
  };

  const handleCopyAll = useCallback(async () => {
    const plain = htmlToPlainText(plateValueToHtml(editor.children));
    const copied = await copyTextToClipboard(plain);
    toast(copied ? 'Texto copiado' : 'No se pudo copiar. Selecciona el texto y cópialo manualmente.');
  }, [editor]);

  const handleRemoveFormat = useCallback(() => {
    editor.tf.focus();
    ['bold', 'italic', 'underline', 'strikethrough', 'code'].forEach(mark => {
      editor.tf.removeMarks([mark]);
    });
    toast('Formato limpiado');
  }, [editor]);

  const handleOpenLinkModal = useCallback(() => {
    const savedSelection = editor.selection;
    const isCollapsed = !savedSelection || editor.api.isCollapsed();
    const linkEntry = savedSelection ? editor.api.above({ match: n => n.type === 'a' }) : null;
    const restoreSelection = () => {
      editor.tf.focus();
      if (savedSelection) {
        try { editor.tf.select(savedSelection); } catch {}
      }
    };
    onOpenLink?.({
      isCollapsed,
      initialUrl: linkEntry?.[0]?.url || '',
      isEditing: Boolean(linkEntry),
      apply: (rawUrl) => {
        const url = normalizeLinkUrl(rawUrl);
        if (!url) return;
        restoreSelection();
        if (linkEntry) {
          editor.tf.setNodes({ url }, { at: linkEntry[1] });
        } else if (isCollapsed) {
          editor.tf.insertNodes({
            type: 'a',
            url,
            target: '_blank',
            children: [{ text: url }],
          });
        } else {
          editor.tf.wrapNodes({
            type: 'a',
            url,
            target: '_blank',
            children: [],
          }, { split: true });
        }
        markDirty();
      },
      remove: linkEntry ? () => {
        restoreSelection();
        editor.tf.unwrapNodes({ at: linkEntry[1], match: n => n.type === 'a' });
        markDirty();
      } : undefined,
    });
  }, [editor, markDirty, onOpenLink]);

  const insertVoiceNote = useCallback((note, position) => {
    // A recording can finish after the user has switched to another document.
    if (readOnly || !shellRef.current?.isConnected || !isVoiceNoteId(note?.id)) return;
    const node = voiceNoteNode(note.id, note.name);
    if (position) editor.tf.select(position);
    const cursor = editor.selection?.focus;
    const currentIndex = cursor?.path[0];
    const current = editor.children[currentIndex];
    let index = current ? currentIndex + 1 : editor.children.length;
    editor.tf.withoutNormalizing(() => {
      // Split ordinary paragraphs at the caret. In a table, list or other
      // structured block, attach below it so its contents remain intact.
      if (current?.type === 'p' && !current.listStyleType && editor.api.isCollapsed()) {
        if (editor.api.isStart(cursor, [currentIndex])) index = currentIndex;
        else if (!editor.api.isEnd(cursor, [currentIndex])) {
          editor.tf.splitNodes({at: cursor, match: node => node === current});
        }
      }
      const next = editor.children[index];
      editor.tf.insertNodes(node, {at: [index]});
      if (!next || editor.api.isVoid(next)) {
        editor.tf.insertNodes({type: 'p', children: [{text: ''}]}, {at: [index + 1]});
      }
      editor.tf.select(editor.api.start([index + 1]));
    });
    editor.tf.focus();
    markDirty();
  }, [editor, markDirty, readOnly]);

  // Track the command position even while the author writes during a recording.
  const insertionPoints = useRef({});
  useEffect(() => {
    const points = insertionPoints.current;
    return () => Object.values(points).forEach(point => point?.unref());
  }, [editor]);
  function openVoiceCommand(action) {
    editor.tf.focus();
    const cursor = editor.selection?.focus || editor.api.end([]);
    const point = editor.api.pointRef(cursor, {affinity: 'backward'});
    const started = voiceNotes[action](note => {
      const position = point.unref();
      delete insertionPoints.current[action];
      insertVoiceNote(note, position);
    });
    if (started === false) {
      point.unref();
      return;
    }
    insertionPoints.current[action]?.unref();
    insertionPoints.current[action] = point;
  }
  const voiceActions = {
    pick: voiceNotes?.pick && (() => openVoiceCommand('pick')),
    record: voiceNotes?.record && (() => openVoiceCommand('record')),
  };

  // Al empezar a componer justo después del foco, Firefox puede entregar
  // compositionstart antes de selectionchange. Slate necesita el rango para
  // confirmar el texto en el modelo, incluso al autoguardar de inmediato.
  const syncCompositionSelection = event => {
    if (readOnly || editor.selection || event.target !== event.currentTarget) return;
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (!selection?.rangeCount || !event.currentTarget.contains(selection.anchorNode) ||
        !event.currentTarget.contains(selection.focusNode)) return;
    const range = editor.api.toSlateRange(selection, {exactMatch: false, suppressThrow: true});
    if (range) editor.tf.select(range);
  };

  const onBodyPaste = event => {
    if (readOnly || !voiceNotes?.pick) return;
    const id = voiceNoteIdFromClipboard(event.clipboardData?.getData('text/plain'));
    if (!id) return;
    event.preventDefault();
    insertVoiceNote({id});
    void currentVoiceStorage()?.getPersonalMetadata(id).then(meta => {
      if (!meta || !shellRef.current?.isConnected) return;
      editor.tf.setNodes({noteName: voiceNoteName(meta.name)}, {
        at: [], match: node => node.type === 'voice_note' && node.noteId === id && node.noteName === 'Nota de voz',
      });
    }).catch(() => {});
    return true;
  };

  return (
    <section className={`doc-route route-active editing-route ${isExiting ? 'editor-transition-is-exiting' : ''}`}>
      <header className="doc-topbar app-host-header">
        <div className="topbar-left flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (isExiting) return;
              if (!flushSave()) return;
              leaveEditor(onBack);
            }}
            className="back-button"
            aria-label={personal ? 'Volver a Personal' : 'Volver a Documentos'}
          >
            <ChevronLeft width={16} height={16} aria-hidden="true" />
            <span className="header-label">{personal ? 'Personal' : 'Documentos'}</span>
          </Button>

        </div>
        <div className="topbar-right flex items-center gap-2">
          <SaveIndicator dirty={dirty} localSaveFailed={localSaveFailed} syncState={syncState}
            remoteSync={remoteSync} personal={personal} isNew={isNew} readOnly={readOnly} readOnlyMessage={readOnlyMessage} />
          {/* Un solo botón: el contenido ya se guarda solo; "Listo" vuelve al lector.
              El tema va último, igual que en el resto de las barras. */}
          <Button variant="default" size="sm" onClick={finish} className="save-action-button">
            <span className="save-action-label">Listo</span>
          </Button>
          {ThemeModeMenu && <ThemeModeMenu />}
        </div>
      </header>

      <Plate
        editor={editor}
        readOnly={readOnly}
        onChange={({ editor: changed }) => {
          // Ignorar cambios que solo mueven el cursor/selección.
          const ops = changed?.operations || [];
          if (ops.length && ops.every(op => op.type === 'set_selection')) return;
          markDirty();
        }}
      >
        <PlateContainer>
          <article
            ref={shellRef}
            className="document-shell editor-shell relative"
          >
            {!readOnly && <BardoBlockDragHandle shellRef={shellRef} bodyRef={bodyRef} />}

            <header className="doc-intro">
              <div className="doc-meta flex items-center gap-2 flex-wrap">
                <Badge variant="secondary" className="text-xs">
                  {isNew ? (personal ? 'Documento personal' : 'Borrador privado') : `Creado por ${createdActorName(doc)}`}
                </Badge>
                {!isNew && (
                  <span className="text-xs text-muted-foreground">
                    Editado por {changeActorName(doc)} · {formatChangeTime(doc)}
                  </span>
                )}
              </div>
              <textarea
                ref={titleInputRef}
                className="doc-title doc-title-input"
                aria-label="Título"
                rows={1}
                value={title}
                readOnly={readOnly}
                placeholder={UNTITLED}
                onChange={e => {
                  const nextTitle = e.target.value;
                  titleRef.current = nextTitle;
                  setTitle(nextTitle);
                  markDirty();
                }}
                onKeyDown={handleTitleKey}
                onPaste={singleLinePaste}
              />
              <textarea
                ref={descriptionInputRef}
                className="doc-description doc-description-input"
                aria-label="Descripción"
                rows={1}
                value={description}
                readOnly={readOnly}
                placeholder="Agrega una descripción…"
                onChange={e => {
                  const nextDescription = e.target.value;
                  descriptionRef.current = nextDescription;
                  setDescription(nextDescription);
                  markDirty();
                }}
                onKeyDown={handleDescriptionKey}
                onPaste={singleLinePaste}
              />
            </header>

            {localSaveFailed && (
              <div className="import-pending-banner text-sm" role="alert">
                No pudimos guardar los cambios. Mantén esta página abierta y pulsa Listo para reintentar, o copia el texto desde «Ver más».
              </div>
            )}

            {readOnly ? (
              <div className="import-pending-banner text-sm text-muted-foreground" role="status">
                {readOnlyMessage || 'Procesando archivo…'}
              </div>
            ) : (
              <div className="editor-toolbar-sticky">
                <BardoToolbar
                  toolbarContainerRef={toolbarContainerRef}
                  voiceActions={voiceActions}
                  onOpenLink={handleOpenLinkModal}
                  onCopyAll={handleCopyAll}
                  onRemoveFormat={handleRemoveFormat}
                />
              </div>
            )}

            <BardoEditorSurface ref={bodyRef} readOnly={readOnly} onPaste={onBodyPaste}
              onCompositionStartCapture={syncCompositionSelection} />

            {!readOnly && <BardoSlashMenu voiceActions={voiceActions} />}
          </article>
        </PlateContainer>
      </Plate>
    </section>
  );
}
export default BardoEditor;
