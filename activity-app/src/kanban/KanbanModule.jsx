import {privateSpace, workspaceReadOnly} from '../private-workspace.js';
import {ModuleReveal} from '../loading/ModuleEntry.jsx';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ModuleSkeleton} from '../loading/LoadingSkeleton.jsx';
import {Archive, ChevronDown, Folder, MoreHorizontal, Plus, Tags} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {ToggleGroup, ToggleGroupItem} from '@/components/ui/toggle-group';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle} from '@/components/ui/empty';
import {toast} from '@/lib/toast';
import {openExternalUrl} from '../discord-links.js';
import {PlannerUndoToast} from '../planner/PlannerUndoToast.jsx';
import {
  NO_PROJECT_FILTER,
  cardsInColumn,
  defaultColumnId,
  doneColumnId,
  filterCards,
  todayIso,
} from './kanban-store.js';
import {
  currentUserId,
  getKanbanEngine,
  reloadKanban,
  useKanbanPolling,
  useKanbanSnapshot,
} from './kanban-runtime.js';
import {KanbanBoard} from './KanbanBoard.jsx';
import {KanbanCardDialog} from './KanbanCardDialog.jsx';
import {ArchivedCardsDialog, ColumnNameDialog, DeleteColumnDialog, ProjectsDialog, TagsDialog} from './KanbanDialogs.jsx';
import {ProjectChip, TagChip, discordChannelUrl, nextLabelColor} from './kanban-ui.jsx';

const FILTER_LABELS = {all: 'Todas', mine: 'Mías', overdue: 'Vencidas'};

/** Lleva una columna a la vista (carrusel en móvil, scroll horizontal en escritorio). */
function scrollColumnIntoView(columnId) {
  requestAnimationFrame(() => {
    const slot = document.querySelector(`[data-column-id="${CSS.escape(columnId)}"]`);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    slot?.scrollIntoView({inline: 'start', block: 'nearest', behavior: reduced ? 'auto' : 'smooth'});
  });
}

const STATUS_TEXT = {
  saving: 'Guardando…',
  offline: 'Sin conexión · tus cambios se guardarán al reconectar',
  error: 'No se pudieron guardar los cambios',
};

const THREAD_ERRORS = {
  threads_unsupported: 'Los hilos solo se pueden crear en canales de texto, no en canales de voz.',
  bot_missing_permissions: 'Bardo necesita permiso para crear hilos públicos en este canal. Pídeselo a quien administra el servidor.',
};

// Último pedido de alta rápida ya atendido; vive fuera del componente para
// sobrevivir a que Tareas se desmonte al cambiar de módulo.
let lastHandledQuickAdd = 0;

export function KanbanModule({cardId = null, docs = [], go, onOpenDoc, quickAddRequest = 0}) {
  useKanbanPolling(true);
  const engine = getKanbanEngine();
  const snapshot = useKanbanSnapshot();
  const {view, capabilities, status, loaded, loadError, remote} = snapshot;
  const board = view.board;
  const columns = useMemo(() => board?.columns || [], [board]);
  const tags = useMemo(() => board?.tags || [], [board]);
  const projects = useMemo(() => board?.projects || [], [board]);
  const [filter, setFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState(null);
  const [projectChoice, setProjectFilter] = useState(null);
  const mobileFilter = useRef(null);
  const allTasksFilter = useRef(null);
  const [quickAddColumnId, setQuickAddColumnId] = useState(null);
  const [nameDialog, setNameDialog] = useState(null);
  const [deleteColumn, setDeleteColumn] = useState(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [undo, setUndo] = useState(null);
  const [dialogCard, setDialogCard] = useState(null);
  const today = todayIso();
  const doneId = doneColumnId(board);
  const userId = currentUserId();
  const missingNotified = useRef(null);
  // Si otra persona elimina el proyecto que se está filtrando, se vuelve a ver todo.
  const activeProject = projects.find(project => project.id === projectChoice) || null;
  const projectFilter = activeProject ? activeProject.id : (projectChoice === NO_PROJECT_FILTER ? NO_PROJECT_FILTER : null);
  const projectFilterLabel = activeProject?.name || (projectFilter ? 'Sin proyecto' : 'Todos los proyectos');

  const isFiltered = filter !== 'all' || Boolean(tagFilter) || Boolean(projectFilter);
  const visibleCards = useMemo(
    () => !isFiltered ? view.cards : filterCards(view.cards, {filter, userId, tagId: tagFilter, projectId: projectFilter, today, doneId}),
    [view.cards, isFiltered, filter, userId, tagFilter, projectFilter, today, doneId],
  );
  const allCounts = useMemo(() => {
    const counts = {};
    for (const card of Object.values(view.cards)) counts[card.columnId] = (counts[card.columnId] || 0) + 1;
    return counts;
  }, [view.cards]);
  const openCard = cardId ? view.cards[cardId] : null;
  if (openCard && openCard !== dialogCard) setDialogCard(openCard);

  const startQuickAdd = useCallback(() => {
    const target = defaultColumnId(board);
    setFilter('all');
    setTagFilter(null);
    setProjectFilter(null);
    setQuickAddColumnId(target);
    scrollColumnIntoView(target);
  }, [board]);

  // Cada pedido desde Hoy se atiende una vez, aunque el tablero cargue después.
  useEffect(() => {
    if (!quickAddRequest || quickAddRequest <= lastHandledQuickAdd || !board) return;
    lastHandledQuickAdd = quickAddRequest;
    startQuickAdd();
  }, [quickAddRequest, board, startQuickAdd]);

  // Enlace a una tarjeta que ya no está: se busca una vez y, si no existe, se explica.
  useEffect(() => {
    if (!cardId || !loaded || openCard || missingNotified.current === cardId) return;
    missingNotified.current = cardId;
    const close = () => go('#kanban', {replace: true, skipTransition: true});
    if (!remote) {
      toast('Esa tarea ya no existe o está archivada.');
      close();
      return;
    }
    engine.fetchCard(cardId).then(data => {
      if (data?.card?.archivedAt) {
        toast(`La tarea #${data.card.number} está archivada. Puedes restaurarla desde «Tareas archivadas», en el menú del tablero.`);
        close();
      }
    }).catch(() => {
      toast('Esa tarea ya no está disponible.');
      close();
    });
  }, [cardId, loaded, openCard, remote, engine, go]);

  const openCardById = useCallback(id => go(`#kanban-card:${id}`, {skipTransition: true}), [go]);
  const closeCard = useCallback(() => {
    engine.flushNow();
    go('#kanban', {skipTransition: true, replace: true});
  }, [engine, go]);

  // Con un proyecto filtrado, la tarea nueva es de ese proyecto: si no, se
  // perdería de vista justo al crearla.
  const projectForNewCards = activeProject?.id;
  const createCard = useCallback((columnId, title) => (
    engine.createCard({title, columnId, ...(projectForNewCards ? {projectId: projectForNewCards} : {})})
  ), [engine, projectForNewCards]);

  const moveToColumn = useCallback((id, columnId) => {
    const last = cardsInColumn(engine.getSnapshot().view.cards, columnId).filter(card => card.id !== id).at(-1);
    engine.moveCard(id, columnId, {afterId: last?.id ?? null});
    const name = engine.getSnapshot().view.board?.columns.find(column => column.id === columnId)?.name;
    if (name) toast(`Movida a «${name}».`);
  }, [engine]);

  const archiveCard = useCallback(id => {
    const card = engine.archiveCard(id);
    if (cardId === id) go('#kanban', {skipTransition: true, replace: true});
    if (card) setUndo({id: `undo-${card.id}`, card, message: `Tarea #${card.number} archivada`});
  }, [engine, cardId, go]);

  const openThread = useCallback(async (card, url) => {
    const existing = url || discordChannelUrl(card, board);
    if (existing) {
      const opened = await openExternalUrl(existing);
      if (!opened) toast('No se pudo abrir el hilo. Búscalo en el canal de Discord.');
      return;
    }
    try {
      const data = await engine.openThread(card.id);
      const link = discordChannelUrl(data?.card, board);
      toast(data?.card?.threadId ? 'Hilo creado en el canal.' : 'Creando el hilo…');
      if (link) void openExternalUrl(link);
    } catch (error) {
      toast(THREAD_ERRORS[error?.code] || error?.message || 'No se pudo crear el hilo. Inténtalo de nuevo en unos segundos.');
    }
  }, [engine, board]);

  const retryNotice = useCallback(async id => {
    try {
      await engine.retryNotice(id);
      toast('Reenviando el aviso…');
    } catch (error) {
      toast(error?.message || 'No se pudo reenviar el aviso. Inténtalo de nuevo en unos segundos.');
    }
  }, [engine]);

  const columnActions = useMemo(() => ({
    onRename: column => setNameDialog({mode: 'rename', column}),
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

  const addColumn = useCallback(() => setNameDialog({mode: 'add'}), []);
  const loadArchived = useCallback(() => engine.listArchived(), [engine]);

  if (!loaded) {
    if (!loadError) return <ModuleSkeleton variant="board" label="Cargando tareas…" />;
    const expired = loadError.status === 401;
    return (
      <section className="kanban-page">
        <div className="kanban-inner">
          <Empty className="mt-10">
            <EmptyHeader>
              <EmptyTitle>{expired ? 'Tu sesión de Bardo terminó' : 'No se pudieron cargar las tareas'}</EmptyTitle>
              <EmptyDescription>{expired
                ? 'Vuelve a entrar para sincronizar tus cambios pendientes.'
                : loadError.status === 403 ? 'No tienes acceso al tablero.' : 'Revisa tu conexión e inténtalo de nuevo.'}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="secondary" size="sm" onClick={() => expired ? window.location.reload() : void reloadKanban()}>
                {expired ? 'Volver a entrar' : 'Reintentar'}
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      </section>
    );
  }

  const deleteCount = deleteColumn ? cardsInColumn(view.cards, deleteColumn.id).length : 0;

  return (
    <ModuleReveal as="section" className="kanban-page route-active" aria-labelledby="kanban-title">
      <div className="kanban-inner">
        <header className="kanban-page-header">
          <h1 id="kanban-title" tabIndex={-1}>Tareas</h1>
          {!workspaceReadOnly() && <Button size="lg" className="kanban-create-button" onClick={startQuickAdd}>
            <Plus data-icon="inline-start" aria-hidden="true" /> Nueva tarea
          </Button>}
        </header>
        <div className="kanban-toolbar flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {projects.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={(
                    <Button variant="outline" size="sm" data-kanban-toolbar-control="" aria-label={`Filtrar por proyecto: ${projectFilterLabel}`} className="h-8 min-w-0 max-w-36 gap-1 px-3 text-xs md:max-w-52">
                      <span className="truncate">{projectFilterLabel}</span> <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                    </Button>
                  )}
                />
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuRadioGroup value={projectFilter || 'all'} onValueChange={value => setProjectFilter(value === 'all' ? null : value)}>
                    <DropdownMenuRadioItem value="all" className="cursor-pointer">Todos los proyectos</DropdownMenuRadioItem>
                    {projects.map(project => (
                      <DropdownMenuRadioItem key={project.id} value={project.id} className="cursor-pointer">
                        <ProjectChip project={project} />
                      </DropdownMenuRadioItem>
                    ))}
                    <DropdownMenuRadioItem value={NO_PROJECT_FILTER} className="cursor-pointer">Sin proyecto</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {/* Móvil: un solo chip de filtro en vez de tres botones. */}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={(
                  <Button ref={mobileFilter} variant="outline" size="sm" data-kanban-toolbar-control="" aria-label={`Filtrar tareas: ${FILTER_LABELS[filter]}`} className="h-8 gap-1 px-3 text-xs md:hidden">
                    {FILTER_LABELS[filter]} <ChevronDown className="size-3.5" aria-hidden="true" />
                  </Button>
                )}
              />
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuRadioGroup value={filter} onValueChange={value => setFilter(value || 'all')}>
                  <DropdownMenuRadioItem value="all" className="cursor-pointer">Todas</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="mine" disabled={!userId} className="cursor-pointer">Mías</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="overdue" className="cursor-pointer">Vencidas</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <ToggleGroup
              indicator
              value={[filter]}
              onValueChange={value => setFilter(value.at(-1) || 'all')}
              variant="outline"
              size="sm"
              aria-label="Filtrar tareas"
              className="hidden md:flex"
            >
              <ToggleGroupItem ref={allTasksFilter} value="all" className="h-8 px-3 text-xs">Todas</ToggleGroupItem>
              <ToggleGroupItem value="mine" className="h-8 px-3 text-xs" disabled={!userId}>Mías</ToggleGroupItem>
              <ToggleGroupItem value="overdue" className="h-8 px-3 text-xs">Vencidas</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {STATUS_TEXT[status] && (
              <span className="text-xs text-muted-foreground" role="status" aria-live="polite">{STATUS_TEXT[status]}</span>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={(
                  <Button variant="ghost" size="icon-sm" data-kanban-toolbar-control="" aria-label="Más opciones del tablero" className="rounded-full text-muted-foreground hover:text-foreground">
                    <MoreHorizontal className="size-4" />
                  </Button>
                )}
              />
              <DropdownMenuContent align="end" className="w-56">
                {tags.length > 0 && (
                  <>
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-xs">Filtrar por etiqueta</DropdownMenuLabel>
                      {tags.map(tag => (
                        <DropdownMenuCheckboxItem
                          key={tag.id}
                          checked={tagFilter === tag.id}
                          onCheckedChange={checked => setTagFilter(checked ? tag.id : null)}
                          className="cursor-pointer"
                        >
                          <TagChip tag={tag} />
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuGroup>
                  {!workspaceReadOnly() && <DropdownMenuItem onClick={() => setProjectsOpen(true)} className="cursor-pointer">
                    <Folder className="size-4 text-muted-foreground" /> Proyectos…
                  </DropdownMenuItem>}
                  {!workspaceReadOnly() && <DropdownMenuItem onClick={() => setTagsOpen(true)} className="cursor-pointer">
                    <Tags className="size-4 text-muted-foreground" /> Etiquetas…
                  </DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => setArchivedOpen(true)} className="cursor-pointer">
                    <Archive className="size-4 text-muted-foreground" /> Tareas archivadas
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isFiltered && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span role="status">
              {filter === 'mine' ? 'Solo tus tareas' : filter === 'overdue' ? 'Solo tareas vencidas' : tagFilter ? 'Filtrado por etiqueta' : 'Filtrado por proyecto'}
              {projectFilter && <> · {activeProject ? <ProjectChip project={activeProject} /> : 'Sin proyecto'}</>}
              {tagFilter && <> · <TagChip tag={tags.find(tag => tag.id === tagFilter)} /></>}
            </span>
            <Button variant="ghost" size="sm" className="px-2 text-xs" onClick={() => {
              setFilter('all');
              setTagFilter(null);
              setProjectFilter(null);
              const target = mobileFilter.current?.offsetWidth ? mobileFilter.current : allTasksFilter.current;
              target?.focus();
            }}>
              Quitar filtros
            </Button>
          </div>
        )}
      </div>

      {/* En escritorio el tablero ocupa todo el ancho y alto disponibles: las
          columnas no se cortan en el borde del contenido y la barra horizontal
          queda al borde inferior de la pantalla. */}
      <div className="kanban-board-region">
        <KanbanBoard
          columns={columns}
          cards={visibleCards}
          allCounts={allCounts}
          tags={tags}
          projects={projects}
          today={today}
          doneId={doneId}
          quickAddColumnId={quickAddColumnId}
          onQuickAddChange={setQuickAddColumnId}
          onCreate={createCard}
          onOpenCard={openCardById}
          onMoveCard={moveToColumn}
          onArchiveCard={archiveCard}
          onOpenThread={remote && !privateSpace() ? openThread : null}
          onDropCard={(id, columnId, position) => engine.moveCard(id, columnId, position)}
          onDragStateChange={dragging => (dragging ? engine.pausePolling() : engine.resumePolling())}
          columnActions={workspaceReadOnly() ? null : columnActions}
          onAddColumn={workspaceReadOnly() ? null : addColumn}
          filtered={isFiltered}
        />
      </div>

      {dialogCard && (
        <KanbanCardDialog
          key={dialogCard.id}
          open={Boolean(openCard)}
          card={dialogCard}
          board={board}
          docs={docs}
          capabilities={capabilities}
          remote={remote}
          today={today}
          onClose={closeCard}
          onPatch={(id, fields) => engine.patchCard(id, fields)}
          onMove={moveToColumn}
          onArchive={archiveCard}
          onCreateTag={(name, color) => engine.addTag(name, color)}
          onCreateProject={name => engine.addProject(name, nextLabelColor(projects))}
          onOpenThread={openThread}
          onRetryNotice={retryNotice}
          onOpenDoc={docId => {
            engine.flushNow();
            onOpenDoc(docId, `#kanban-card:${dialogCard.id}`);
          }}
        />
      )}

      <ColumnNameDialog
        open={Boolean(nameDialog)}
        title={nameDialog?.mode === 'rename' ? 'Renombrar columna' : 'Nueva columna'}
        submitLabel={nameDialog?.mode === 'rename' ? 'Guardar' : 'Agregar columna'}
        initialName={nameDialog?.column?.name || ''}
        onClose={() => setNameDialog(null)}
        onSubmit={name => {
          if (nameDialog?.mode === 'rename') {
            engine.renameColumn(nameDialog.column.id, name);
          } else {
            const id = engine.addColumn(name);
            scrollColumnIntoView(id);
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
          if (moveTo) scrollColumnIntoView(moveTo);
        }}
      />
      <ArchivedCardsDialog
        open={archivedOpen}
        remote={remote}
        loadArchived={loadArchived}
        onRestore={workspaceReadOnly() ? null : card => engine.restoreCard(card)}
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
      <PlannerUndoToast
        toast={undo}
        onUndo={() => {
          if (undo?.card) engine.restoreCard(undo.card);
          setUndo(null);
        }}
        onDismiss={() => setUndo(null)}
      />
    </ModuleReveal>
  );
}

export default KanbanModule;
