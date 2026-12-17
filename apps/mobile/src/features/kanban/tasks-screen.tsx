// Tareas (KanbanModule.jsx). EQUIPO: kanban.
// Barra de herramientas (filtros, ⋯ del tablero), tablero con arrastre,
// diálogos del tablero y la barra de deshacer. El detalle de una tarea es la
// ruta /tasks/[cardId] (hoja), como #kanban-card:<id> en la web.
import { useLaunchReady } from '@/shell/launch-ready';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ModuleTitle } from '@/shell';
import { channelStore } from '@/core';
import { toast } from '@/lib/toast';
import { routeEnter } from '@/theme/motion';
import { layout } from '@/theme/tokens';

import { Button, control, FilterMenu, ToolbarButton, ToolbarMenu, Text, ToggleGroup, type MenuItem } from '@/ui';
import { NO_PROJECT_FILTER, cardsInColumn, defaultColumnId, doneColumnId, filterCards, todayIso } from '@bardo/shared/kanban/kanban-store.js';
import { moveToColumn, openThread, shareTaskLink } from './actions';
import { KanbanBoardView, type KanbanBoardHandle } from './board';
import { ProjectChip, TagChip } from './chips';
import type { ColumnActions } from './column';
import { ArchivedCardsDialog, ColumnNameDialog, DeleteColumnDialog, ProjectsDialog, TagsDialog } from './dialogs';
import { boardGeometry, countsByColumn, FILTER_LABELS, filterSummary, STATUS_TEXT, type KanbanCard, type KanbanColumn, type KanbanFilter } from './model';
import {
  archiveWithUndo,
  currentUserId,
  getKanbanEngine,
  reloadKanban,
  undoStore,
  useKanbanPolling,
  useKanbanSnapshot,
  useQuickAddRequest,
  useUndoEntry,
} from './runtime';
import { BoardLoadError, BoardSkeleton, UndoBar } from './states';

// Último pedido de alta rápida ya atendido (sobrevive a desmontar la pestaña).
let lastHandledQuickAdd = 0;

function usePollingWhileFocused() {
  const [focused, setFocused] = useState(true);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  useKanbanPolling(focused);
}

export function TasksScreen() {
  usePollingWhileFocused();
  const engine = getKanbanEngine();
  const snapshot = useKanbanSnapshot();
  const { view, status, loaded, loadError, remote } = snapshot;
  useLaunchReady(loaded || Boolean(loadError));
  const board = view.board;
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const geometry = boardGeometry(width, board?.columns.length ?? 3);
  const columns = useMemo(() => board?.columns || [], [board]);
  const tags = useMemo(() => board?.tags || [], [board]);
  const projects = useMemo(() => board?.projects || [], [board]);
  const [filter, setFilter] = useState<KanbanFilter>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [projectChoice, setProjectFilter] = useState<string | null>(null);
  const [quickAddColumnId, setQuickAddColumnId] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<{ mode: 'add' | 'rename'; column?: KanbanColumn } | null>(null);
  const [deleteColumn, setDeleteColumn] = useState<KanbanColumn | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [boardHeight, setBoardHeight] = useState(0);
  const undo = useUndoEntry();
  const boardRef = useRef<KanbanBoardHandle>(null);
  const today = todayIso();
  const doneId = doneColumnId(board);
  const userId = currentUserId();

  // Si otra persona elimina el proyecto filtrado, se vuelve a ver todo.
  const activeProject = projects.find(project => project.id === projectChoice) || null;
  const projectFilter = activeProject ? activeProject.id : projectChoice === NO_PROJECT_FILTER ? NO_PROJECT_FILTER : null;
  const projectFilterLabel = activeProject?.name || (projectFilter ? 'Sin proyecto' : 'Todos los proyectos');

  const visibleCards = useMemo(
    () => filter === 'all' && !tagFilter && !projectFilter ? view.cards : filterCards(view.cards, { filter, userId, tagId: tagFilter, projectId: projectFilter, today, doneId } as never) as Record<string, KanbanCard>,
    [view.cards, filter, userId, tagFilter, projectFilter, today, doneId],
  );
  const allCounts = useMemo(() => countsByColumn(view.cards), [view.cards]);
  const isFiltered = filter !== 'all' || Boolean(tagFilter) || Boolean(projectFilter);

  // El estado de guardado se anuncia (aria-live en la web).
  const statusText = STATUS_TEXT[status];
  useEffect(() => {
    if (statusText) AccessibilityInfo.announceForAccessibility(statusText);
  }, [statusText]);

  // «Nueva tarea» (aquí o desde Inicio): alta rápida en la primera columna abierta.
  const quickAddRequest = useQuickAddRequest();
  const startQuickAdd = useCallback(() => {
    const target = defaultColumnId(engine.getSnapshot().view.board);
    setFilter('all');
    setTagFilter(null);
    setProjectFilter(null);
    setQuickAddColumnId(target);
    if (target) boardRef.current?.scrollToColumn(target);
  }, [engine]);

  useFocusEffect(useCallback(() => {
    if (!quickAddRequest || quickAddRequest <= lastHandledQuickAdd || !board) return;
    lastHandledQuickAdd = quickAddRequest;
    startQuickAdd();
  }, [quickAddRequest, board, startQuickAdd]));

  const openCard = useCallback((id: string) => router.push({ pathname: '/tasks/[cardId]', params: { cardId: id } } as never), []);

  // Enlaces de Inicio y de arranque (shell/links.ts): /tasks?card=<id> abre la
  // tarea; /tasks?new=1 abre el alta rápida (#kanban-card:<id> y «Nueva tarea»).
  const params = useLocalSearchParams<{ card?: string; new?: string }>();
  useFocusEffect(useCallback(() => {
    if (!params.card && params.new !== '1') return;
    if (params.new === '1' && !board) return;
    router.setParams({ card: undefined, new: undefined } as never);
    if (params.card) openCard(String(params.card));
    else startQuickAdd();
  }, [params.card, params.new, board, openCard, startQuickAdd]));

  // Con un proyecto filtrado, la tarea nueva es de ese proyecto.
  const projectForNewCards = activeProject?.id;
  const createCard = useCallback((columnId: string, title: string) => {
    return engine.createCard({ title, columnId, ...(projectForNewCards ? { projectId: projectForNewCards } : {}) });
  }, [engine, projectForNewCards]);

  const archiveCard = useCallback((id: string) => {
    const card = archiveWithUndo(id);
    if (card) AccessibilityInfo.announceForAccessibility(`Tarea #${card.number} archivada`);
  }, []);

  const threadAction = useCallback((card: KanbanCard) => void openThread(card, engine.getSnapshot().view.board), [engine]);
  const shareAction = useCallback((card: KanbanCard) => void shareTaskLink(card), []);
  const dropCard = useCallback((id: string, columnId: string, position: { afterId: string | null; beforeId: string | null }) => engine.moveCard(id, columnId, position), [engine]);
  const dragStateChange = useCallback((dragging: boolean) => (dragging ? engine.pausePolling() : engine.resumePolling()), [engine]);

  const columnActions = useMemo<ColumnActions>(() => ({
    onRename: column => setNameDialog({ mode: 'rename', column }),
    onSetDone: id => {
      engine.setDoneColumn(id);
      toast('Las tareas que lleguen a esta columna cuentan como terminadas.');
    },
    onMoveColumn: (id, delta) => {
      const order = columns.map(column => column.id);
      const index = order.indexOf(id);
      const target = index + delta;
      if (index === -1 || target < 0 || target >= order.length) return;
      [order[index], order[target]] = [order[target], order[index]];
      engine.reorderColumns(order);
    },
    onDelete: column => setDeleteColumn(column),
  }), [engine, columns]);

  const addColumn = useCallback(() => setNameDialog({ mode: 'add' }), []);
  const loadArchived = useCallback(() => engine.listArchived(), [engine]);
  const dismissUndo = useCallback(() => undoStore.set(null), []);
  const applyUndo = useCallback(() => {
    const entry = undoStore.get();
    if (entry?.card) getKanbanEngine().restoreCard(entry.card);
    undoStore.set(null);
  }, []);

  // NativeTabs ya incluye la barra en el área segura del controlador.
  const bottomInset = Math.max(insets.bottom, layout.hubBarHeight + layout.hubBarGap + 8);

  if (!loaded) {
    return (
      <Animated.View entering={routeEnter} className="flex-1 bg-background" style={{ paddingTop: 8, paddingBottom: bottomInset }}>
        {loadError ? (
          <BoardLoadError
            status={loadError.status}
            onRetry={() => void reloadKanban()}
            onReauth={() => {
              void channelStore.getToken({ force: true }).then(token => {
                if (token) void reloadKanban();
              });
            }}
          />
        ) : (
          <BoardSkeleton columnWidth={geometry.columnWidth} gutter={geometry.gutter} gap={geometry.gap} />
        )}
      </Animated.View>
    );
  }

  const deleteCount = deleteColumn ? (cardsInColumn(view.cards, deleteColumn.id) as KanbanCard[]).length : 0;

  const filterWidth = filter === 'overdue' ? 112 : 90;
  const projectSpace = width - 32 - 2 * control.side - 3 * control.gap - filterWidth;
  const compactProject = geometry.phone && (projectSpace < 108 || fontScale > 1.3);
  const filterItems: MenuItem[] = (['all', 'mine', 'overdue'] as KanbanFilter[]).map(value => ({
    type: 'checkbox' as const,
    label: FILTER_LABELS[value],
    checked: filter === value,
    disabled: value === 'mine' && !userId,
    onCheckedChange: () => setFilter(value),
  }));
  const projectItems: MenuItem[] = [
    { type: 'checkbox', label: 'Todos los proyectos', checked: !projectFilter, onCheckedChange: () => setProjectFilter(null) },
    ...projects.map(project => ({ type: 'checkbox' as const, label: project.name, icon: 'folder.fill' as const, checked: projectFilter === project.id, onCheckedChange: () => setProjectFilter(project.id) })),
    { type: 'checkbox', label: 'Sin proyecto', checked: projectFilter === NO_PROJECT_FILTER, onCheckedChange: () => setProjectFilter(NO_PROJECT_FILTER) },
  ];
  const boardMenu: MenuItem[] = [
    ...(tags.length
      ? [
          {
            type: 'section' as const,
            title: 'Filtrar por etiqueta',
            items: tags.map(tag => ({ type: 'checkbox' as const, label: tag.name, checked: tagFilter === tag.id, onCheckedChange: (checked: boolean) => setTagFilter(checked ? tag.id : null) })),
          },
          { type: 'separator' as const },
        ]
      : []),
    { label: 'Proyectos…', icon: 'folder', onSelect: () => setProjectsOpen(true) },
    { label: 'Etiquetas…', icon: 'tag', onSelect: () => setTagsOpen(true) },
    { label: 'Tareas archivadas', icon: 'archivebox', onSelect: () => setArchivedOpen(true) },
  ];

  return (
    <Animated.View entering={routeEnter} className="flex-1 bg-background" style={{ paddingTop: 8, paddingBottom: bottomInset }}>
      <View style={{ paddingHorizontal: 12 }} className="gap-3">
        <ModuleTitle variant="display">Tareas</ModuleTitle>
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            {projects.length > 0 ? (
              <FilterMenu
                label={'Filtrar por proyecto: ' + projectFilterLabel}
                title={projectFilter ? projectFilterLabel : 'Proyectos'}
                active={Boolean(projectFilter)}
                compactIcon={compactProject ? 'folder' : undefined}
                width={compactProject ? Math.min(60, Math.max(44, projectSpace)) : Math.min(projectFilter ? 180 : 118, geometry.phone ? projectSpace : 208)}
                items={projectItems}
              />
            ) : null}
            {geometry.phone ? (
              <FilterMenu label={'Filtrar tareas: ' + FILTER_LABELS[filter]} title={FILTER_LABELS[filter]}
                items={filterItems} width={filterWidth} active={filter !== 'all'} />
            ) : (
              <ToggleGroup
                value={filter}
                onValueChange={value => setFilter(value)}
                variant="outline"
                size="sm"
                accessibilityLabel="Filtrar tareas"
                items={(['all', 'mine', 'overdue'] as KanbanFilter[]).map(value => ({ value, label: FILTER_LABELS[value], disabled: value === 'mine' && !userId }))}
              />
            )}
            <View className="flex-1" />
            <ToolbarMenu label="Más opciones del tablero" items={boardMenu} />
          </View>
          <ToolbarButton label="Nueva tarea" onPress={startQuickAdd} />
        </View>
        {statusText ? <Text variant="caption" tone="muted">{statusText}</Text> : null}

        {isFiltered ? (
          <View accessibilityLiveRegion="polite" className="flex-row flex-wrap items-center justify-between gap-2">
            <View className="shrink flex-row flex-wrap items-center gap-1">
              <Text variant="caption" tone="muted">{filterSummary(filter, tagFilter)}</Text>
              {projectFilter ? (
                <>
                  <Text variant="caption" tone="muted">·</Text>
                  {activeProject ? <ProjectChip project={activeProject} /> : <Text variant="caption" tone="muted">Sin proyecto</Text>}
                </>
              ) : null}
              {tagFilter ? (
                <>
                  <Text variant="caption" tone="muted">·</Text>
                  <TagChip tag={tags.find(tag => tag.id === tagFilter)} />
                </>
              ) : null}
            </View>
            <Button
              variant="ghost"
              size="xs"
              textClassName="text-primary"
              onPress={() => {
                setFilter('all');
                setTagFilter(null);
                setProjectFilter(null);
              }}
            >
              Quitar filtros
            </Button>
          </View>
        ) : null}
      </View>

      <View className="flex-1" style={{ marginTop: geometry.phone ? 12 : 16 }} onLayout={event => setBoardHeight(event.nativeEvent.layout.height)}>
        {boardHeight > 0 ? (
          <KanbanBoardView
            ref={boardRef}
            columns={columns}
            cards={visibleCards}
            allCounts={allCounts}
            tags={tags}
            projects={projects}
            today={today}
            doneId={doneId}
            height={boardHeight}
            filtered={isFiltered}
            quickAddColumnId={quickAddColumnId}
            onQuickAddChange={setQuickAddColumnId}
            onCreate={createCard}
            onOpenCard={openCard}
            onMoveCard={moveToColumn}
            onArchiveCard={archiveCard}
            onOpenThread={remote ? threadAction : null}
            onShare={shareAction}
            onDropCard={dropCard}
            onDragStateChange={dragStateChange}
            columnActions={columnActions}
            onAddColumn={addColumn}
          />
        ) : null}
      </View>

      <ColumnNameDialog
        open={Boolean(nameDialog)}
        title={nameDialog?.mode === 'rename' ? 'Renombrar columna' : 'Nueva columna'}
        submitLabel={nameDialog?.mode === 'rename' ? 'Guardar' : 'Agregar columna'}
        initialName={nameDialog?.column?.name || ''}
        onClose={() => setNameDialog(null)}
        onSubmit={name => {
          if (nameDialog?.mode === 'rename' && nameDialog.column) {
            engine.renameColumn(nameDialog.column.id, name);
            boardRef.current?.scrollToColumn(nameDialog.column.id);
          } else {
            const id = engine.addColumn(name);
            boardRef.current?.scrollToColumn(id);
          }
          setNameDialog(null);
        }}
      />
      <DeleteColumnDialog
        column={deleteColumn}
        columns={columns}
        cardCount={deleteCount}
        onClose={() => setDeleteColumn(null)}
        onConfirm={(id, moveTo) => {
          engine.deleteColumn(id, moveTo);
          setDeleteColumn(null);
          if (moveTo) boardRef.current?.scrollToColumn(moveTo);
        }}
      />
      <ArchivedCardsDialog
        open={archivedOpen}
        remote={remote}
        loadArchived={loadArchived}
        onRestore={card => engine.restoreCard(card)}
        onClose={() => setArchivedOpen(false)}
      />
      <TagsDialog
        open={tagsOpen}
        tags={tags}
        onAdd={(name, color) => engine.addTag(name, color)}
        onUpdate={(id, fields) => engine.updateTag(id, fields)}
        onDelete={id => {
          engine.deleteTag(id);
          if (tagFilter === id) setTagFilter(null);
        }}
        onClose={() => setTagsOpen(false)}
      />
      <ProjectsDialog
        open={projectsOpen}
        projects={projects}
        cards={view.cards}
        onAdd={(name, color) => engine.addProject(name, color)}
        onUpdate={(id, fields) => engine.updateProject(id, fields)}
        onDelete={id => engine.deleteProject(id)}
        onClose={() => setProjectsOpen(false)}
      />
      <UndoBar entry={undo} onUndo={applyUndo} onDismiss={dismissUndo} />
    </Animated.View>
  );
}
