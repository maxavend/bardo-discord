// Editor de documentos (ruta /docs/<id>/edit y /docs/new/edit?space=…).
// La cabecera, la barra sobre el teclado, el diálogo de enlace y el guardado son
// nativos; el contenido es Plate dentro de un DOM component (dom/plate-editor.dom).
// Mismo flujo que BardoEditor.jsx + App.jsx de la web: guardado automático a
// 1,5 s, copia de seguridad a 250 ms, «Listo» guarda y vuelve al lector, un
// documento nuevo vacío no se crea y un conflicto guarda tu versión como copia.
import { canEditDoc, isPersonalDoc } from '@bardo/shared/doc-space.js';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, Stack, usePreventRemove } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardStickyView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Easing, Keyframe, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { docsHref } from '@/features/docs/navigation';
import { pickVoiceNote, recordVoiceNote } from '@/features/voice';
import { duration, easing } from '@/theme/motion';
import { useColorScheme, useTokens } from '@/theme/theme';
import { Button, Skeleton, Text, toast } from '@/ui';

import { bodyMarkdown, changeActorName, createdActorName, formatChangeTime, isImportBlocked, type BardoDocument } from '../model/doc';
import { editorColorsFrom } from '../dom/editor-css';
import PlateEditorDom, { type PlateEditorRef } from '../dom/plate-editor.dom';
import {
  EMPTY_UI_STATE,
  type EditorCommand,
  type EditorInit,
  type EditorSnapshot,
  type EditorUiState,
  type LinkRequest,
  type SnapshotReason,
  type VoiceAction,
} from '../dom/protocol';
import {
  clearDraft,
  createDocument,
  journalEditorSnapshot,
  readDraft,
  redirectFor,
  saveDraft,
  saveEditorSnapshot,
  subscribeRedirect,
} from '../sync/docs-store';
import { useDocument } from '../sync/use-document';
import { EditorToolbar, TOOLBAR_HEIGHT } from './editor-toolbar';
import { LinkDialog } from './link-dialog';
import { SaveState, type SaveStateProps } from './save-state';

export const NEW_DOC_ID = 'new';
const FLUSH_TIMEOUT_MS = 1500;
const EXIT_MS = duration.quick;
const easeIn = Easing.bezier(0.42, 0, 1, 1);

// Cortos a propósito: caben junto a «Listo» (SYNC_LABELS de la web).
const SYNC_LABELS = {
  saving: 'Guardando…',
  saved: 'Guardado',
  offline: 'Sin conexión',
  error: 'No se guardó',
  conflict: 'Se guardó una copia',
} as const;

/** Entrada de la ruta (doc-route-enter): opacidad 0,8 → 1 en 150 ms. */
const routeEnter = new Keyframe({
  0: { opacity: 0.8 },
  100: { opacity: 1, easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(ReduceMotion.System);

/** El DOM component vuelve a recibir todas sus props en cada render nativo: memo con props estables. */
const EditorSurface = memo(PlateEditorDom);

export interface EditorScreenProps {
  docId: string;
  /** Solo para un documento nuevo. */
  space?: 'channel' | 'personal';
  /** Título sugerido por un enlace `new-doc:<título>` (solo sin borrador). */
  initialTitle?: string;
}

export function EditorScreen({ docId, space = 'channel', initialTitle = '' }: EditorScreenProps) {
  const isNew = docId === NEW_DOC_ID;
  const tokens = useTokens();
  const scheme = useColorScheme();
  const { doc, revision, status, load, reload } = useDocument(isNew ? null : docId);
  const editorRef = useRef<PlateEditorRef>(null);

  // Documento nuevo: el borrador guardado (si lo hay) se retoma.
  const [draft] = useState(() => (isNew ? readDraft() : null));
  const newSpace: 'channel' | 'personal' = space === 'personal' ? 'personal' : 'channel';
  const personal = isNew ? newSpace === 'personal' : Boolean(doc && isPersonalDoc(doc));
  const readOnly = !isNew && Boolean(doc && isImportBlocked(doc));
  const readOnlyMessage = !isNew && doc?.importStatus === 'failed'
    ? 'No pudimos leer este archivo, así que no se puede editar. Ábrelo para descargar el original o eliminarlo.'
    : '';

  // Sin permiso para editar: al lector (App.jsx:2406-2410).
  useEffect(() => {
    if (!isNew && doc && !canEditDoc(doc)) router.replace(docsHref.reader(doc.id) as never);
  }, [doc, isNew]);

  // El editor se monta una vez por documento y revisión, con el contenido de ese momento.
  const [init, setInit] = useState<EditorInit | null>(() =>
    isNew
      ? { key: `new:${Date.now()}`, title: draft?.title ?? initialTitle.slice(0, 200), description: draft?.description ?? '', body: draft?.body ?? '', readOnly: false, autoFocusTitle: !draft }
      : null,
  );
  const initRevision = useRef(revision);
  const [initDoc, setInitDoc] = useState<BardoDocument | null>(null);
  useEffect(() => {
    if (isNew || !doc || (init && initRevision.current === revision)) return;
    initRevision.current = revision;
    setInitDoc(doc);
    setInit({
      key: `${doc.id}:${revision}`,
      title: doc.title,
      description: doc.description,
      body: bodyMarkdown(doc.markdown, doc.title),
      readOnly,
      autoFocusTitle: false,
    });
  }, [doc, init, isNew, readOnly, revision]);

  const [dirty, setDirty] = useState(false);
  const [localSaveFailed, setLocalSaveFailed] = useState(false);
  const [uiState, setUiState] = useState<EditorUiState>(EMPTY_UI_STATE);
  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null);
  const [exiting, setExiting] = useState(false);
  const exitingRef = useRef(false);
  const flushWaiters = useRef(new Map<string, (snapshot: EditorSnapshot | null) => void>());
  const flushSeq = useRef(0);
  const state = useRef({ isNew, docId, revision, newSpace, readOnly });
  useEffect(() => {
    state.current = { isNew, docId, revision: initRevision.current, newSpace, readOnly };
  });

  /** Guarda un snapshot del editor (onAutosave / onJournal de la web). */
  const persist = useCallback((reason: SnapshotReason, snapshot: EditorSnapshot): boolean => {
    const current = state.current;
    if (current.readOnly) return true;
    const { empty: _empty, ...snap } = snapshot;
    if (current.isNew) {
      const ok = saveDraft({ ...snap, space: current.newSpace });
      if (reason !== 'journal') setLocalSaveFailed(!ok);
      return ok;
    }
    if (reason === 'journal') {
      journalEditorSnapshot(current.docId, current.revision, snap);
      return true;
    }
    const ok = saveEditorSnapshot(current.docId, current.revision, snap);
    setLocalSaveFailed(!ok);
    return ok;
  }, []);

  const onSnapshot = useCallback(async (reason: SnapshotReason, requestId: string | null, snapshot: EditorSnapshot, changed: boolean) => {
    // «Listo» y el paso a segundo plano también piden el contenido sin cambios.
    // En ese caso no hay que reescribir Markdown ni cambiar el autor de la edición.
    const saved = (!changed && !localSaveFailed) || persist(reason === 'flush' ? 'autosave' : reason, snapshot);
    if (requestId) {
      flushWaiters.current.get(requestId)?.(saved ? snapshot : null);
      flushWaiters.current.delete(requestId);
    }
  }, [localSaveFailed, persist]);

  /** Pide al editor su contenido actual y lo guarda. null si el WebView no respondió. */
  const flush = useCallback((): Promise<EditorSnapshot | null> => {
    const id = `f${(flushSeq.current += 1)}`;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        flushWaiters.current.delete(id);
        resolve(null);
      }, FLUSH_TIMEOUT_MS);
      flushWaiters.current.set(id, snapshot => {
        clearTimeout(timer);
        resolve(snapshot);
      });
      editorRef.current?.flush(id);
    });
  }, []);

  // Al pasar a segundo plano, guardar lo que haya.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') void flush();
    });
    return () => subscription.remove();
  }, [flush]);

  // Conflicto o documento recreado: el editor sigue en la copia (App.jsx: redirectsRef).
  useEffect(() => {
    if (isNew) return undefined;
    return subscribeRedirect((fromId, toId) => {
      if (fromId !== docId || exitingRef.current) return;
      void flush().then(() => router.replace(docsHref.editor(toId) as never));
    });
  }, [docId, flush, isNew]);

  // Salida: opacidad → 0 y 4 px hacia arriba en 150 ms (editor-transition-is-exiting).
  const exit = useSharedValue(0);
  const exitStyle = useAnimatedStyle(() => ({
    opacity: 1 - exit.value,
    transform: [{ translateY: -4 * exit.value }],
  }));

  const leave = useCallback((go: () => boolean | void) => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setExiting(true);
    exit.set(withTiming(1, { duration: EXIT_MS, easing: easeIn, reduceMotion: ReduceMotion.System }));
    setTimeout(() => {
      let completed = false;
      try {
        completed = go() !== false;
      } catch (error) {
        if (__DEV__) console.warn('Bardo Docs: no se pudo terminar el guardado', error);
      }
      if (!completed) {
        // Crear el documento falló: el editor vuelve para reintentar con «Listo».
        exitingRef.current = false;
        setExiting(false);
        exit.set(withTiming(0, { duration: EXIT_MS, easing: easing.smoothOut, reduceMotion: ReduceMotion.System }));
        setLocalSaveFailed(true);
      }
    }, EXIT_MS);
  }, [exit]);

  const finish = useCallback(async () => {
    if (exitingRef.current) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const current = state.current;
    if (current.readOnly) {
      leave(() => router.dismissTo(docsHref.reader(current.docId) as never));
      return;
    }
    const snapshot = await flush();
    if (!snapshot) {
      if (dirty) setLocalSaveFailed(true);
      else toast('El editor no respondió. Vuelve a intentarlo.');
      return;
    }
    if (current.isNew) {
      if (snapshot.empty) {
        // Nada escrito: no se crea un documento vacío «Sin título».
        clearDraft();
        leave(() => (router.canGoBack() ? router.back() : router.replace(docsHref.library(current.newSpace) as never)));
        return;
      }
      leave(() => {
        const created = createDocument({
          title: snapshot.title,
          description: snapshot.description,
          body: snapshot.body,
          space: current.newSpace,
          origin: 'Creado en Bardo',
        });
        if (!created) return false;
        clearDraft();
        toast(current.newSpace === 'personal' ? 'Documento personal creado' : 'Documento creado');
        router.replace(docsHref.reader(created.id, { prompt: current.newSpace === 'personal' ? null : 'share' }) as never);
        return true;
      });
      return;
    }
    leave(() => {
      const targetId = redirectFor(current.docId) || current.docId;
      router.dismissTo(docsHref.reader(targetId) as never);
    });
  }, [dirty, flush, leave]);

  // Volver (gesto o botón): guardar antes de salir si quedó algo sin guardar.
  usePreventRemove((dirty || localSaveFailed) && !exiting, ({ repeat }) => {
    void flush().then(snapshot => {
      if (snapshot) repeat();
      else setLocalSaveFailed(true);
    });
  });

  const onCommand = useCallback((command: EditorCommand) => editorRef.current?.command(command), []);

  const onVoice = useCallback((action: VoiceAction) => {
    const insert = (note: { id: string; name: string }) => editorRef.current?.insertVoiceNote(note.id, note.name, action);
    if (action === 'record') {
      if (recordVoiceNote(insert) === false) editorRef.current?.cancelVoice(action);
    } else {
      pickVoiceNote(insert);
    }
  }, []);

  // Props del DOM component, estables entre renders.
  const colors = useMemo(() => editorColorsFrom(tokens), [tokens]);
  const meta = useMemo(() => {
    if (isNew) return { badge: personal ? 'Documento personal' : 'Borrador privado', edited: null };
    const source = initDoc || doc;
    return {
      badge: `Creado por ${createdActorName(source)}`,
      edited: source ? `Editado por ${changeActorName(source)} · ${formatChangeTime(source)}` : null,
    };
  }, [doc, initDoc, isNew, personal]);
  const notice = useMemo(() => {
    if (localSaveFailed) {
      return { tone: 'error' as const, text: 'No pudimos guardar los cambios. Mantén Bardo abierto y pulsa Listo para reintentar, o copia el texto desde «Ver más».' };
    }
    if (readOnly) return { tone: 'muted' as const, text: readOnlyMessage || 'Procesando archivo…' };
    return null;
  }, [localSaveFailed, readOnly, readOnlyMessage]);
  // En iOS react-native-webview inserta el objeto inicial en un literal JS.
  // Evitar que saltos de línea, comillas o código Markdown se interpreten en él.
  const payload = useMemo(() => encodeURIComponent(JSON.stringify({ init, meta, notice })), [init, meta, notice]);
  const voice = useMemo(() => ({ pick: true, record: true }), []);
  const dom = useMemo(() => ({
    useExpoDOMWebView: false,
    hideKeyboardAccessoryView: true,
    bounces: true,
    contentInsetAdjustmentBehavior: 'automatic' as const,
    style: { flex: 1, backgroundColor: 'transparent' },
    containerStyle: { flex: 1 },
  }), []);
  const [readyKey, setReadyKey] = useState<string>();
  const editorKey = init?.key;
  const onReady = useCallback(async () => setReadyKey(editorKey), [editorKey]);
  const onDirty = useCallback(async (next: boolean) => {
    setDirty(next);
    if (next) setLocalSaveFailed(false);
  }, []);
  const onUiState = useCallback(async (next: EditorUiState) => setUiState(next), []);
  const onLinkRequest = useCallback(async (request: LinkRequest) => setLinkRequest(request), []);
  const onCopyText = useCallback(async (text: string) => {
    const copied = await Clipboard.setStringAsync(text).catch(() => false);
    toast(copied !== false ? 'Texto copiado' : 'No se pudo copiar. Selecciona el texto y cópialo manualmente.');
  }, []);
  const onToast = useCallback(async (message: string) => toast(message), []);
  const onVoiceCommand = useCallback(async (action: VoiceAction) => onVoice(action), [onVoice]);

  // Estado de guardado (saveState / saveStateTitle de la web).
  const save = saveStateFor({ isNew, readOnly, readOnlyMessage, dirty, localSaveFailed, personal, status });

  const { progress } = useReanimatedKeyboardAnimation();
  const toolbarStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  const header = (
    <Stack.Screen
      options={{
        title: '',
        headerBackTitle: personal ? 'Personal' : 'Documentos',
        headerBackButtonDisplayMode: 'default',
        headerShadowVisible: false,
        headerRight: () => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SaveState {...save} />
            <Button size="sm" onPress={() => void finish()} disabled={exiting || !editorKey || readyKey !== editorKey} haptic={false}>
              Listo
            </Button>
          </View>
        ),
      }}
    />
  );

  if (!init) {
    return (
      <View style={{ flex: 1, backgroundColor: tokens.background }}>
        {header}
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ flexGrow: 1 }}>
          <EditorFallback load={load} onRetry={reload} />
        </ScrollView>
      </View>
    );
  }

  return (
    <Animated.View entering={routeEnter} style={{ flex: 1, backgroundColor: tokens.background }}>
      {header}
      <Animated.View style={[{ flex: 1 }, exitStyle]}>
        <EditorSurface
          key={init.key}
          ref={editorRef}
          dom={dom}
          payload={payload}
          colors={colors}
          scheme={scheme}
          bottomInset={TOOLBAR_HEIGHT}
          voice={voice}
          onReady={onReady}
          onDirty={onDirty}
          onSnapshot={onSnapshot}
          onUiState={onUiState}
          onLinkRequest={onLinkRequest}
          onCopyText={onCopyText}
          onToast={onToast}
          onVoiceCommand={onVoiceCommand}
        />
        {readyKey !== editorKey && (
          <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: tokens.background }]} contentInsetAdjustmentBehavior="automatic">
            <EditorFallback load="loading" onRetry={reload} />
          </ScrollView>
        )}
      </Animated.View>
      {!readOnly ? (
        <KeyboardStickyView style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          <Animated.View style={toolbarStyle} pointerEvents={uiState.anyFocused ? 'auto' : 'none'}>
            <EditorToolbar state={uiState} voice={voice} onCommand={onCommand} onVoice={onVoice} />
          </Animated.View>
        </KeyboardStickyView>
      ) : null}
      <LinkDialog
        request={linkRequest}
        onCancel={() => setLinkRequest(null)}
        onApply={url => {
          setLinkRequest(null);
          editorRef.current?.applyLink(url);
        }}
        onRemove={() => {
          setLinkRequest(null);
          editorRef.current?.removeLink();
        }}
      />
    </Animated.View>
  );
}

function saveStateFor({
  isNew,
  readOnly,
  readOnlyMessage,
  dirty,
  localSaveFailed,
  personal,
  status,
}: {
  isNew: boolean;
  readOnly: boolean;
  readOnlyMessage: string;
  dirty: boolean;
  localSaveFailed: boolean;
  personal: boolean;
  status: { state: keyof typeof SYNC_LABELS; message?: string };
}): SaveStateProps {
  if (readOnly) return { label: readOnlyMessage ? 'Solo lectura' : 'Procesando…', tone: 'default', icon: null };
  if (localSaveFailed) {
    return {
      label: 'No se guardó',
      tone: 'destructive',
      icon: null,
      hint: 'No pudimos guardar en este dispositivo. Mantén Bardo abierto y vuelve a pulsar Listo.',
    };
  }
  if (isNew) {
    return {
      label: dirty ? 'Guardando…' : 'Borrador',
      tone: 'default',
      icon: dirty ? 'saving' : null,
      hint: personal ? 'Al pulsar Listo se guarda en tu espacio personal. Solo tú lo ves.' : 'Solo tú lo ves hasta que pulses Listo.',
    };
  }
  const key = dirty ? 'saving' : status.state;
  const label = SYNC_LABELS[key] || 'Guardado';
  return {
    label,
    tone: key === 'offline' ? 'warning' : key === 'error' ? 'destructive' : 'default',
    icon: key === 'saving' ? 'saving' : key === 'saved' ? 'saved' : null,
    hint: (!dirty && status.message) || (key === 'offline' ? 'Tus cambios se enviarán cuando vuelva la conexión.' : undefined),
  };
}

function EditorFallback({ load, onRetry }: { load: string; onRetry: () => void }) {
  if (load === 'missing' || load === 'error') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
        <Text tone="muted" className="text-center" accessibilityRole="text">
          {load === 'error' ? 'No se pudo cargar el documento.' : 'Este documento ya no existe o no está compartido en este canal.'}
        </Text>
        {load === 'error' ? <Button variant="secondary" onPress={onRetry}>Reintentar</Button> : null}
        <Button variant="secondary" onPress={() => router.dismissTo(docsHref.library() as never)}>Volver a Documentos</Button>
      </View>
    );
  }
  return (
    <View style={{ padding: 16, gap: 14 }} accessibilityLabel="Abriendo el editor…" accessibilityRole="progressbar">
      <Skeleton width="40%" height={14} />
      <Skeleton width="80%" height={30} />
      <Skeleton width="60%" height={16} />
      <View style={{ height: 20 }} />
      <Skeleton width="100%" height={14} />
      <Skeleton width="92%" height={14} />
      <Skeleton width="96%" height={14} />
    </View>
  );
}
