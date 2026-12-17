// Lector de documentos (ruta /docs/<id>): Reader + cabecera de documento de la
// web (App.jsx:778-800 y 1107-1173). Cuerpo nativo (reader-body), tareas que se
// marcan sin abrir el editor, índice «En este documento», avisos (archivado,
// compartido contigo, compartir tras crear, procesando) y estado de archivo
// que no se pudo leer. Las acciones del menú «⋮» son las de Docs (useDocActions).
import { canEditDoc, canManageDoc, docRole, isPersonalDoc, isSharedWithMe } from '@bardo/shared/doc-space.js';
import { router, Stack, useFocusEffect } from 'expo-router';
import { Download, Link as LinkIcon, Pencil, Send, Trash2, TriangleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { Keyframe, ReduceMotion } from 'react-native-reanimated';

import { DocActionMenu, currentDocsScope, docsHref, downloadOriginal, useDocActions, type DocSummary } from '@/features/docs';
import { duration, easing, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { fonts, radius } from '@/theme/tokens';
import { Button, Icon, IconButton, Skeleton, Text } from '@/ui';

import { changeActorName, formatChangeTime, isImportBlocked, UNTITLED, type BardoDocument } from '../model/doc';
import { inlinesText, readerModelFromMarkdown } from '../model/reader-model';
import { importFailureFor, normalizePendingImport } from '../import/normalize-pending';
import { adoptServerDocument, forgetDocument, lastOpened, rememberLastOpened, toggleChecklistItem } from '../sync/docs-store';
import { useDocument } from '../sync/use-document';
import { ReaderBody } from './reader-body';
import { ReaderOutline } from './reader-outline';

/** Entrada de la ruta: opacidad 0,8 → 1 en 150 ms (doc-route-enter). */
const routeEnter = new Keyframe({
  0: { opacity: 0.8 },
  100: { opacity: 1, easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(ReduceMotion.System);

export interface ReaderScreenProps {
  docId: string;
  /** «Continuar lectura»: volver a la posición guardada. */
  resume?: boolean;
  /** Recién creado: ofrecer compartirlo en el canal. */
  prompt?: 'share' | null;
}

export function ReaderScreen({ docId, resume = false, prompt = null }: ReaderScreenProps) {
  const tokens = useTokens();
  const motion = useMotion();
  const { doc: rawDoc, load, reload } = useDocument(docId);
  const [sharePrompt, setSharePrompt] = useState(prompt === 'share');

  // Importación que no se pudo leer en este dispositivo: mostrar el error.
  const doc = useMemo<BardoDocument | null>(() => {
    if (!rawDoc || rawDoc.importStatus !== 'pending') return rawDoc;
    const failure = importFailureFor(rawDoc.id);
    return failure ? { ...rawDoc, importStatus: 'failed', importError: failure } : rawDoc;
  }, [rawDoc]);

  // PDF/Word pendiente: convertir en el dispositivo (si el importador está montado).
  useEffect(() => {
    if (doc?.importStatus === 'pending') normalizePendingImport(doc).catch(() => {});
  }, [doc]);

  const actions = useDocActions({
    context: 'reader',
    onLeaveDocument: left => {
      forgetDocument(left.id);
      router.dismissTo(docsHref.library(left.space) as never);
    },
    onPublished: () => setSharePrompt(false),
    onDocumentChanged: changed => adoptServerDocument(changed),
  });
  const summary = doc as unknown as DocSummary | null;

  const model = useMemo(() => (doc && doc.importStatus === 'ready' ? readerModelFromMarkdown(doc.markdown, doc.title) : null), [doc]);
  const canToggle = Boolean(doc && doc.importStatus === 'ready' && canEditDoc(doc));
  const onToggleTask = useCallback((index: number, done: boolean) => {
    toggleChecklistItem(docId, { index, done });
  }, [docId]);

  // Índice: posición de cada sección y sección actual según el desplazamiento.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const bodyTop = useRef(0);
  const sectionY = useRef<number[]>([]);
  const scrollY = useRef(0);
  const viewport = useRef(0);
  const [currentSection, setCurrentSection] = useState(0);
  const onSectionLayout = useCallback((section: number, y: number) => {
    sectionY.current[section] = y;
  }, []);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    scrollY.current = contentOffset.y;
    viewport.current = layoutMeasurement.height;
    const sections = sectionY.current;
    if (!sections.length) return;
    const line = contentOffset.y + 120;
    let index = 0;
    sections.forEach((y, i) => {
      if (y !== undefined && bodyTop.current + y <= line) index = i;
    });
    if (contentOffset.y > 0 && contentOffset.y + layoutMeasurement.height >= contentSize.height - 2) index = sections.length - 1;
    setCurrentSection(previous => (previous === index ? previous : index));
  }, []);
  const jump = useCallback((index: number) => {
    const y = sectionY.current[index];
    if (y === undefined) return;
    setCurrentSection(index);
    const target = Math.max(0, bodyTop.current + y - 12);
    const nearby = Math.abs(target - scrollY.current) < (viewport.current || 800);
    scrollRef.current?.scrollTo({ y: target, animated: !motion.reduced && nearby });
  }, [motion.reduced]);

  // Última lectura (Continuar lectura) y restaurar la posición.
  const [initialOffset] = useState(() => {
    const saved = resume ? lastOpened() : null;
    return saved?.id === docId ? saved.offset ?? 0 : 0;
  });
  const restored = useRef(!initialOffset);
  useFocusEffect(useCallback(() => {
    const scope = currentDocsScope();
    const savePosition = () => {
      if (scope && currentDocsScope() === scope) rememberLastOpened(docId, restored.current ? scrollY.current : initialOffset);
    };
    savePosition();
    return savePosition;
  }, [docId, initialOffset]));
  const onContentSizeChange = useCallback(() => {
    if (restored.current || !doc || !scrollRef.current) return;
    restored.current = true;
    scrollRef.current.scrollTo({ y: initialOffset, animated: false });
  }, [doc, initialOffset]);

  const header = doc ? (
    <Stack.Screen
      options={{
        title: '',
        headerShadowVisible: false,
        headerRight: () => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {!isImportBlocked(doc) ? (
              <>
                {isPersonalDoc(doc) ? (
                  !doc.archived ? (
                    <IconButton label={docRole(doc) === 'owner' ? 'Compartir' : 'Compartir enlace'} onPress={() => summary && actions.run('share-link', summary)}>
                      <Icon as={LinkIcon} />
                    </IconButton>
                  ) : null
                ) : (
                  <IconButton label="Compartir en el canal" onPress={() => summary && actions.confirmPublish(summary)}>
                    <Icon as={Send} />
                  </IconButton>
                )}
                {canEditDoc(doc) ? (
                  <IconButton label="Editar" onPress={() => router.push(docsHref.editor(doc.id) as never)}>
                    <Icon as={Pencil} />
                  </IconButton>
                ) : null}
              </>
            ) : null}
            {summary ? <DocActionMenu doc={summary} context="reader" triggerLabel="Más acciones del documento" onAction={actions.run} /> : null}
          </View>
        ),
      }}
    />
  ) : (
    <Stack.Screen options={{ title: '', headerShadowVisible: false }} />
  );

  if (!doc) {
    return (
      <View style={{ flex: 1, backgroundColor: tokens.background }}>
        {header}
        {load === 'missing' || load === 'error' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 }}>
            <Text tone="muted" accessibilityRole="text" className="mb-2 text-center" variant="title" weight="regular">
              {load === 'error' ? 'No se pudo cargar el documento.' : 'Este documento ya no existe o no está compartido en este canal.'}
            </Text>
            {load === 'error' ? <Button variant="secondary" onPress={reload}>Reintentar</Button> : null}
            <Button variant="secondary" onPress={() => router.dismissTo(docsHref.library() as never)}>Volver a Documentos</Button>
          </View>
        ) : (
          <ScrollView scrollEnabled={false} contentInsetAdjustmentBehavior="automatic">
            <ReaderSkeleton />
          </ScrollView>
        )}
      </View>
    );
  }

  const failed = doc.importStatus === 'failed';
  const pending = doc.importStatus === 'pending';
  const actor = changeActorName(doc);
  const first = model?.blocks[0];
  const repeatedSummary = first?.type === 'paragraph' && inlinesText(first.inlines).trim() === doc.description?.trim();

  return (
    <Animated.View entering={routeEnter} style={{ flex: 1, backgroundColor: tokens.background }}>
      {header}
      {actions.dialogs}
      <ScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        onScroll={onScroll}
        scrollEventThrottle={32}
        onContentSizeChange={onContentSizeChange}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 104, maxWidth: 690 + 32, width: '100%', alignSelf: 'center' }}
      >
        <Text variant="caption" tone="muted" className="mb-3">
          {actor ? `Editado por ${actor} · ` : 'Editado '}
          {formatChangeTime(doc)}
        </Text>
        <Text
          accessibilityRole="header"
          selectable
          tone="inherit"
          maxFontSizeMultiplier={1.5}
          style={{ fontFamily: fonts.headingSemibold, fontSize: 28, lineHeight: 32, letterSpacing: 28 * -0.02, color: tokens.foreground }}
        >
          {doc.title || UNTITLED}
        </Text>
        {doc.description && !repeatedSummary ? (
          <Text selectable tone="inherit" style={{ marginTop: 6, fontFamily: fonts.sans, fontSize: 16, lineHeight: 24, letterSpacing: -0.16, color: tokens.mutedForeground }}>
            {doc.description}
          </Text>
        ) : null}

        {doc.archived ? (
          <Notice text="Este documento está archivado." role="status">
            {canManageDoc(doc) && summary ? <Button variant="secondary" size="sm" onPress={() => actions.run('restore', summary)}>Restaurar</Button> : null}
          </Notice>
        ) : null}
        {isSharedWithMe(doc) && !doc.archived ? (
          <Notice
            role="note"
            text={docRole(doc) === 'viewer'
              ? `${doc.createdByName || 'Otra persona'} te lo compartió para leer. Para cambiarlo, guarda una copia personal.`
              : `${doc.createdByName || 'Otra persona'} te lo compartió. Puedes editarlo; los cambios los ve quien tenga el enlace.`}
          >
            {docRole(doc) === 'viewer' && summary ? <Button variant="secondary" size="sm" onPress={() => actions.run('duplicate', summary)}>Guardar una copia</Button> : null}
          </Notice>
        ) : null}
        {sharePrompt && !doc.archived && !isPersonalDoc(doc) ? (
          <Notice text={`Documento creado. ¿Quieres compartirlo en ${actions.channel}?`} role="status">
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button size="sm" onPress={() => summary && actions.confirmPublish(summary)}>Compartir en el canal</Button>
              <Button variant="ghost" size="sm" onPress={() => setSharePrompt(false)}>Ahora no</Button>
            </View>
          </Notice>
        ) : null}
        {pending ? (
          <View style={{ marginTop: 16, padding: 12, borderRadius: radius.xl, backgroundColor: tokens.muted }} accessibilityRole="text" accessibilityLiveRegion="polite">
            <Text variant="body" tone="muted">Procesando archivo…</Text>
          </View>
        ) : null}

        {model && model.sections.length >= 3 ? <ReaderOutline sections={model.sections} current={currentSection} onJump={jump} /> : null}

        {failed ? (
          <ImportFailedState
            doc={doc}
            onDownload={() => void downloadOriginal(doc.id)}
            onRemove={() => summary && actions.run('remove-failed-import', summary)}
          />
        ) : model ? (
          <View style={{ marginTop: 36 }} onLayout={event => (bodyTop.current = event.nativeEvent.layout.y)}>
            <ReaderBody blocks={model.blocks} onToggleTask={canToggle ? onToggleTask : undefined} onSectionLayout={onSectionLayout} />
          </View>
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}

function Notice({ text, role, children }: { text: string; role: 'status' | 'note'; children?: ReactNode }) {
  const tokens = useTokens();
  return (
    <View
      accessibilityRole={role === 'status' ? 'text' : 'summary'}
      style={{
        marginTop: 16,
        paddingVertical: 12,
        paddingHorizontal: 14,
        gap: 10,
        borderWidth: 1,
        borderColor: tokens.border,
        borderRadius: radius.xl,
        backgroundColor: tokens.card,
      }}
    >
      <Text variant="body" style={{ lineHeight: 20 }}>{text}</Text>
      {children ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View> : null}
    </View>
  );
}

function ImportFailedState({ doc, onDownload, onRemove }: { doc: BardoDocument; onDownload: () => void; onRemove: () => void }) {
  const tokens = useTokens();
  return (
    <View
      accessibilityRole="alert"
      style={{ marginTop: 32, padding: 16, borderWidth: 1, borderColor: tokens.destructive, borderRadius: radius.xl, backgroundColor: tokens.card }}
    >
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <Icon as={TriangleAlert} size={20} color="destructive" />
        <View style={{ flex: 1 }}>
          <Text weight="semibold">No pudimos leer este archivo</Text>
          <Text variant="body" tone="muted" className="mt-1">
            {doc.importError || 'El archivo puede estar dañado, protegido con contraseña o ser un escaneo sin texto.'}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
        {doc.hasSource !== false ? (
          <Button variant="secondary" size="sm" onPress={onDownload}>
            <Icon as={Download} />
            Descargar original
          </Button>
        ) : null}
        <Button variant="destructive" size="sm" onPress={onRemove}>
          <Icon as={Trash2} />
          Eliminar
        </Button>
      </View>
    </View>
  );
}

function ReaderSkeleton() {
  return (
    <View style={{ padding: 16, gap: 14 }} accessibilityRole="progressbar" accessibilityLabel="Cargando documento…">
      <Skeleton width="35%" height={12} />
      <Skeleton width="75%" height={30} />
      <Skeleton width="55%" height={16} />
      <View style={{ height: 24 }} />
      {[100, 94, 97, 88, 60].map((width, index) => (
        <Skeleton key={index} width={`${width}%`} height={14} />
      ))}
    </View>
  );
}
