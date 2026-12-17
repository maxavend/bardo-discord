// Biblioteca de documentos (Library, App.jsx:828-1079): espacios «Este canal» /
// «Personal», búsqueda, borrador sin terminar, continuar lectura, Activos /
// Archivados, lista paginada con «Cargar más», estados vacíos y menú de
// acciones por fila. Barra de acciones junto a los espacios. EQUIPO: docs.
import { useLaunchReady } from '@/shell/launch-ready';
import { docSpace } from '@bardo/shared/doc-space.js';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Archive, File, Lock, Plus, Search } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ModuleTitle } from '@/shell';
import { channelStore, useChannelState } from '@/core';
import { libraryContentEnter, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { layout } from '@/theme/tokens';
import {
  Button,
  ToolbarButton,
  Select,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Icon,
  LibraryFilters, SearchField,
  LibraryPanel, ListItem, ListSkeleton, SectionHeading,
  Text,
} from '@/ui';

import { fetchDocument, fetchDocumentPage } from './api';
import { DocRow } from './doc-row';
import { listDetails } from './format';
import { applyPatch, docsLibrary, useDocsLibrary } from './library-store';
import { docsHref, go } from './navigation';
import { readDraft, readLastOpened } from './storage';
import type { DocDraft, DocSpace, DocSummary, LastOpened, LibraryTab } from './types';
import { useDocActions } from './use-doc-actions';
import { useDocumentHistory } from './use-document-history';

const SPACE_OPTIONS: { value: DocSpace; label: string }[] = [
  { value: 'channel', label: 'Este canal' },
  { value: 'personal', label: 'Personal' },
];

const openRow = (item: DocSummary) => go(docsHref.reader(item.id));

function EmptyState({ query, isArchived, archivedCount, space, onClearSearch, onShowArchived, onNewDoc, onUpload, uploading }: {
  query: string;
  isArchived: boolean;
  archivedCount: number;
  space: DocSpace;
  onClearSearch: () => void;
  onShowArchived: () => void;
  onNewDoc: () => void;
  uploading: boolean;
  onUpload: () => void;
}) {
  const personal = space === 'personal';
  return (
    <Empty className="my-4 flex-none border-0 px-3">
      <EmptyMedia variant="icon">
        <Icon as={personal && !query && !isArchived ? Lock : isArchived ? Archive : Search} size={20} color="mutedForeground" />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          {query ? 'Sin resultados' : isArchived ? 'No hay documentos archivados' : personal ? 'Tu espacio personal está vacío' : 'Todavía no hay documentos'}
        </EmptyTitle>
        {query || !isArchived ? (
          <EmptyDescription>
            {query
              ? (!isArchived && archivedCount > 0 ? `Ningún documento activo coincide con «${query}».` : `Ningún documento coincide con «${query}».`)
              : personal
                ? 'Guarda documentos para ti y compártelos por enlace cuando quieras.'
                : 'Crea uno o sube un archivo Word, PDF o de texto.'}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {query ? (
        <EmptyContent className="flex-row flex-wrap justify-center gap-2">
          <Button variant="secondary" size="sm" onPress={onClearSearch}>Limpiar búsqueda</Button>
          {!isArchived && archivedCount > 0 ? <Button variant="ghost" size="sm" onPress={onShowArchived}>Buscar en Archivados</Button> : null}
        </EmptyContent>
      ) : !isArchived ? (
        <EmptyContent className="flex-row flex-wrap justify-center gap-2">
          <Button variant="secondary" size="sm" onPress={onNewDoc}>
            <Icon as={Plus} />
            Nuevo documento
          </Button>
          <Button variant="secondary" size="sm" disabled={uploading} onPress={onUpload}>
            <Icon as={File} />
            Subir archivo
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

export function DocsLibraryScreen() {
  const tokens = useTokens();
  const motion = useMotion();
  const params = useLocalSearchParams<{ space?: string; new?: string; draft?: string; title?: string }>();
  const { session } = useChannelState(channelStore);
  const library = useDocsLibrary();
  const space: DocSpace = (params.new ?? params.space) === 'personal' ? 'personal' : 'channel';
  const setSpace = (value: DocSpace) => router.setParams({ space: value });
  const [tab, setTab] = useState<LibraryTab>('active');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<DocDraft | null>(null);
  const [lastOpened, setLastOpened] = useState<LastOpened | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pulling, setPulling] = useState(false);
  const actions = useDocActions();

  // Enlaces de Inicio y de arranque: /docs?new=channel|personal[&title=][&draft=1].
  // Pasan por startNewDoc para ofrecer el borrador sin terminar, como la web.
  const { startNewDoc, continueDraft } = actions;
  useEffect(() => {
    const target = params.new;
    if (target !== 'channel' && target !== 'personal') return;
    router.setParams({ space: target, new: undefined, draft: undefined, title: undefined });
    if (params.draft === '1') continueDraft();
    else startNewDoc(target, typeof params.title === 'string' ? params.title : '');
  }, [params.new, params.draft, params.title, startNewDoc, continueDraft]);

  const history = useDocumentHistory({
    space,
    archived: tab === 'archived',
    query,
    revision: library.revision,
    fetchPage: fetchDocumentPage,
    onPage: (rows, { first, startedAt }) => {
      docsLibrary.remember(rows);
      if (first) docsLibrary.settlePatches(startedAt);
    },
  });

  // Al volver a la biblioteca (del lector o el editor): borrador, posición de
  // lectura y lista al día, sin parpadeo.
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      setDraft(readDraft());
      setLastOpened(readLastOpened());
      setNow(Date.now());
      if (focusedOnce.current) docsLibrary.refresh();
      focusedOnce.current = true;
    }, []),
  );

  // «Continuar lectura»: si el documento no vino en la primera página, se pide una vez.
  const lastOpenedId = lastOpened?.id ?? null;
  const knownLastOpened = lastOpenedId ? library.seen[lastOpenedId] : undefined;
  useEffect(() => {
    if (!lastOpenedId || knownLastOpened || !session) return;
    let active = true;
    fetchDocument(lastOpenedId)
      .then(doc => {
        if (active && doc) docsLibrary.remember([doc]);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [lastOpenedId, knownLastOpened, session]);

  const isArchivedTab = tab === 'archived';
  const docs = useMemo(
    () => history.rows
      .map(doc => applyPatch(doc, library.patches))
      .filter((doc): doc is DocSummary => Boolean(doc) && Boolean(doc!.archived) === isArchivedTab && docSpace(doc) === space),
    [history.rows, library.patches, isArchivedTab, space],
  );
  const continueDoc = useMemo(() => {
    const doc = knownLastOpened ? applyPatch(knownLastOpened, library.patches) : null;
    return doc && !doc.archived ? doc : null;
  }, [knownLastOpened, library.patches]);

  const counts = history.counts;
  const activeCount = counts?.active ?? null;
  const archivedCount = counts?.archived ?? null;
  const waitingForFirstPage = history.state === 'loading' && docs.length === 0;
  useLaunchReady(!waitingForFirstPage);
  const personal = space === 'personal';
  const showDraft = draft && !query && !isArchivedTab && docSpace(draft) === space;
  const showContinue = continueDoc && !query && !isArchivedTab && docSpace(continueDoc) === space;

  const statusOptions: { id: LibraryTab; label: string }[] = [
    { id: 'active', label: `Activos${activeCount != null ? ` (${activeCount})` : ''}` },
    { id: 'archived', label: `Archivados${archivedCount != null ? ` (${archivedCount})` : ''}` },
  ];

  const onUpload = () => void actions.upload(space);
  const onNew = () => actions.startNewDoc(space);

  return (
    <>
      <ScrollView
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: layout.hubContentInset }}
        refreshControl={
          <RefreshControl
            tintColor={tokens.mutedForeground}
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true);
              docsLibrary.refresh();
              setNow(Date.now());
              setTimeout(() => setPulling(false), 400);
            }}
          />
        }
      >
        <Animated.View
          entering={libraryContentEnter}
          style={{ width: '100%', maxWidth: layout.libraryColumn, alignSelf: 'center', paddingHorizontal: 12, paddingTop: 12 }}
        >
          <View className="flex-row items-center gap-2">
            <View className="flex-1"><ModuleTitle variant="display">Documentos</ModuleTitle></View>
            <ToolbarButton label={actions.uploading ? 'Subiendo archivo…' : 'Subir archivo'} secondary busy={actions.uploading} icon="square.and.arrow.up" onPress={onUpload} />
            <ToolbarButton label="Nuevo documento" onPress={onNew} />
          </View>
          <View className="mt-4">
            <LibraryFilters>
              <View className="gap-2">
                <Select variant="segmented" accessibilityLabel="Espacio de documentos"
                  value={space} onValueChange={setSpace}
                  options={SPACE_OPTIONS} />
                {personal && !isArchivedTab && (activeCount ?? 0) > 0 ? (
                  <Text variant="small" tone="muted" className="leading-normal">
                    Solo tú los ves, desde cualquier servidor. Comparte su enlace cuando quieras.
                  </Text>
                ) : null}
              </View>
              <SearchField
                  placeholder={isArchivedTab ? 'Buscar en archivados…' : personal ? 'Buscar en Personal…' : 'Buscar documentos…'}
                  value={query}
                  maxLength={200}
                  onChangeText={setQuery}
                  accessibilityLabel="Buscar documentos"
              />
            </LibraryFilters>
          </View>

          {showDraft ? (
            <View className="mb-4">
              <LibraryPanel featured>
                <SectionHeading title="Borrador sin terminar" icon="pencil" />
                <ListItem last chevron
                  title={draft!.title || 'Sin título'}
                  detail="Solo tú lo ves, en este dispositivo"
                  hint="Sigue editando el borrador"
                  onPress={actions.continueDraft}
                />
              </LibraryPanel>
            </View>
          ) : null}

          {showContinue ? (
            <View className="mb-4">
              <LibraryPanel featured={!showDraft}>
                <SectionHeading title="Continuar lectura" icon="book" />
                <ListItem last chevron
                  title={continueDoc!.title || 'Sin título'}
                  detail={listDetails(continueDoc!, now)}
                  hint="Abre el documento donde lo dejaste"
                  onPress={() => go(docsHref.reader(continueDoc!.id, { resume: true }))}
                />
              </LibraryPanel>
            </View>
          ) : null}

          <LibraryPanel>
            <View className="mb-2 gap-2">
              <Select variant="segmented" accessibilityLabel="Mostrar documentos" value={tab} onValueChange={setTab}
                options={statusOptions.map(option => ({ value: option.id, label: option.label }))} />
              {query && history.state === 'ready' ? (
                <Text variant="caption" tone="muted" accessibilityLiveRegion="polite">
                  {`${docs.length}${history.nextCursor ? '+' : ''} ${docs.length === 1 ? 'resultado' : 'resultados'}`}
                </Text>
              ) : null}
            </View>

            {docs.length > 0 ? (
              // La lista entra de nuevo al cambiar de pestaña o de espacio (no al buscar).
              <Animated.View key={`${space}:${tab}`} entering={motion.tabSwap}>
                {docs.map((doc, index) => (
                  <DocRow last={index === docs.length - 1} key={doc.id} doc={doc} now={now} onOpen={openRow} onAction={actions.run} />
                ))}
              </Animated.View>
            ) : waitingForFirstPage ? (
              <ListSkeleton label="Cargando documentos…" />
            ) : history.state === 'ready' ? (
              <EmptyState
                query={query.trim()}
                isArchived={isArchivedTab}
                archivedCount={archivedCount ?? 0}
                space={space}
                onClearSearch={() => setQuery('')}
                onShowArchived={() => setTab('archived')}
                onNewDoc={onNew}
                uploading={actions.uploading}
                onUpload={onUpload}
              />
            ) : null}

            {!waitingForFirstPage && (history.state === 'loading' || history.error || history.nextCursor) ? (
              <View className="mt-3 flex-row flex-wrap items-center justify-center gap-2">
                {history.state === 'loading' || history.error ? (
                  <Text tone="muted" accessibilityLiveRegion="polite">
                    {history.state === 'loading' ? 'Cargando documentos…' : history.error}
                  </Text>
                ) : null}
                {history.nextCursor || history.error ? (
                  <Button variant="secondary" size="sm" disabled={history.state === 'loading'} onPress={history.loadMore}>
                    {history.error ? 'Reintentar' : 'Cargar más documentos'}
                  </Button>
                ) : null}
              </View>
            ) : null}
          </LibraryPanel>
        </Animated.View>
      </ScrollView>
      {actions.dialogs}
    </>
  );
}
