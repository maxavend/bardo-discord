import {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useDroppable} from '@dnd-kit/core';
import {SortableContext, verticalListSortingStrategy} from '@dnd-kit/sortable';
import {ArrowLeft, ArrowRight, MoreHorizontal, Plus} from '@keyline-icons/react';
import { CheckCircle2, Pencil, Trash2 } from '@keyline-icons/react/shadcn';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {cn} from '@/lib/utils';
import {KANBAN_LIMITS} from './kanban-shared.js';
import {KanbanCard} from './KanbanCard.jsx';

export function QuickAddCard({columnId, columnName, active, onActiveChange, onCreate}) {
  const [title, setTitle] = useState('');
  const inputRef = useRef(null);
  const buttonRef = useRef(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (active) inputRef.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [active]);
  const close = () => {
    restoreFocus.current = true;
    setTitle('');
    onActiveChange(null);
  };

  if (!active) {
    return (
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        onClick={() => onActiveChange(columnId)}
        className="kanban-quick-add w-full justify-start gap-1.5 h-8 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <Plus className="size-3.5" aria-hidden="true" /> Agregar tarea
      </Button>
    );
  }

  const submit = () => {
    const value = title.trim();
    if (!value) return;
    onCreate(columnId, value.slice(0, KANBAN_LIMITS.title));
    setTitle('');
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <Input
        ref={inputRef}
        value={title}
        maxLength={KANBAN_LIMITS.title}
        onChange={event => setTitle(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        }}
        onBlur={() => {
          if (!title.trim()) onActiveChange(null);
        }}
        placeholder="¿Qué hay que hacer?"
        aria-label={`Nueva tarea en ${columnName}`}
        className="h-9 text-[13px]"
      />
      <div className="flex items-center gap-1.5">
        <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={!title.trim()}>Agregar</Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          onMouseDown={event => event.preventDefault()}
          onClick={close}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function ColumnMenu({column, index, columnCount, onRename, onMoveColumn, onSetDone, onDelete}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(
          <Button variant="ghost" size="icon-xs" aria-label={`Opciones de la columna ${column.name}`} className="rounded-full text-muted-foreground hover:text-foreground">
            <MoreHorizontal className="size-3.5" />
          </Button>
        )}
      />
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onRename(column)} className="cursor-pointer">
            <Pencil className="size-4 text-muted-foreground" /> <span>Renombrar</span>
          </DropdownMenuItem>
          {!column.isDone && (
            <DropdownMenuItem onClick={() => onSetDone(column.id)} className="cursor-pointer">
              <CheckCircle2 className="size-4 text-muted-foreground" /> <span>Usar como columna «Hecho»</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={index === 0} onClick={() => onMoveColumn(column.id, -1)} className="cursor-pointer">
            <ArrowLeft className="size-4 text-muted-foreground" /> <span>Mover a la izquierda</span>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index === columnCount - 1} onClick={() => onMoveColumn(column.id, 1)} className="cursor-pointer">
            <ArrowRight className="size-4 text-muted-foreground" /> <span>Mover a la derecha</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={column.isDone || columnCount <= 1}
          onClick={() => onDelete(column)}
          className="cursor-pointer"
          variant="destructive"
        >
          <Trash2 className="size-4" />
          <span>{column.isDone ? 'La columna «Hecho» no se puede eliminar' : 'Eliminar columna'}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function KanbanColumnImpl({
  column,
  index,
  columnCount,
  cardIds,
  visibleCount,
  activeCardId,
  revealedCardIds,
  onShowThrough,
  batchSize,
  cardsById,
  totalCount,
  columns,
  tagsById,
  projectsById,
  today,
  doneId,
  quickAddActive,
  onQuickAddChange,
  onCreate,
  onOpenCard,
  onMoveCard,
  onArchiveCard,
  onOpenThread,
  columnActions,
  dragDisabled,
  hideHeader = false,
  filtered = false,
}) {
  const {setNodeRef, isOver} = useDroppable({id: `column:${column.id}`, data: {type: 'column', columnId: column.id}});
  const listRef = useRef(null);
  const setListRef = useCallback(node => {
    listRef.current = node;
    setNodeRef(node);
  }, [setNodeRef]);
  const headingId = `kanban-col-${column.id}`;
  const focusAfterReveal = useRef(null);
  const visibleIds = useMemo(() => {
    if (cardIds.length <= visibleCount) return cardIds;
    const shown = cardIds.slice(0, visibleCount);
    // Las altas y los movimientos al final se ven sin montar toda la columna.
    if (!activeCardId && !revealedCardIds.length) return shown;
    for (let i = visibleCount; i < cardIds.length; i++) {
      const id = cardIds[i];
      if (id === activeCardId || revealedCardIds.includes(id)) shown.push(id);
    }
    return shown;
  }, [cardIds, visibleCount, activeCardId, revealedCardIds]);
  const remainingCount = cardIds.length - visibleIds.length;

  useEffect(() => {
    if (focusAfterReveal.current === null) return;
    const firstRevealed = listRef.current?.children[focusAfterReveal.current];
    focusAfterReveal.current = null;
    firstRevealed?.querySelector('.kanban-card-open')?.focus();
  }, [visibleCount]);

  const renderCard = id => cardsById[id] && (
    <KanbanCard
      key={id}
      card={cardsById[id]}
      columns={columns}
      tagsById={tagsById}
      projectsById={projectsById}
      today={today}
      doneId={doneId}
      onOpen={onOpenCard}
      onMove={onMoveCard}
      onArchive={onArchiveCard}
      onOpenThread={onOpenThread}
      dragDisabled={dragDisabled}
    />
  );

  return (
    <section
      aria-labelledby={hideHeader ? undefined : headingId}
      aria-label={hideHeader ? column.name : undefined}
      className={cn(
        'kanban-column flex min-h-0 flex-col gap-2 rounded-2xl bg-muted/50 p-2',
        isOver && 'ring-2 ring-primary/30',
      )}
    >
      {!hideHeader && (
        <header className="flex items-center gap-1.5 px-1.5 pt-0.5 min-h-8">
          <h2 id={headingId} className="flex min-w-0 items-center gap-1.5 font-heading text-base font-semibold text-foreground">
            {column.isDone && <CheckCircle2 className="size-3.5 shrink-0 text-primary" aria-label="Columna «Hecho»" />}
            <span className="truncate">{column.name}</span>
          </h2>
          <span className="text-xs tabular-nums text-muted-foreground" aria-label={totalCount === 1 ? '1 tarea' : `${totalCount} tareas`}>{totalCount}</span>
          <span className="ml-auto">
            {columnActions && <ColumnMenu column={column} index={index} columnCount={columnCount} {...columnActions} />}
          </span>
        </header>
      )}
      <SortableContext id={column.id} items={visibleIds} strategy={verticalListSortingStrategy}>
        <ul ref={setListRef} className="kanban-column-list scroll-fade flex min-h-12 flex-col gap-2" aria-label={`Tareas en ${column.name}`}>
          {visibleIds.slice(0, visibleCount).map(renderCard)}
          {cardIds.length === 0 && (
            <li className="kanban-column-empty rounded-xl border border-dashed border-border/70 px-3 py-4 text-center text-xs text-muted-foreground">
              {filtered && totalCount > 0 ? 'Ninguna tarea coincide con los filtros.' : column.isDone ? 'Aquí aparecen las tareas que muevas a esta columna.' : 'Todavía no hay tareas en esta columna.'}
            </li>
          )}
          {remainingCount > 0 && (
            <li>
              <Button
                variant="ghost"
                size="sm"
                disabled={Boolean(activeCardId)}
                className="h-8 w-full justify-start px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                onClick={() => {
                  focusAfterReveal.current = visibleCount;
                  onShowThrough(column.id, visibleCount + batchSize);
                }}
              >
                Mostrar más tareas ({remainingCount})
              </Button>
            </li>
          )}
          {visibleIds.slice(visibleCount).map(renderCard)}
        </ul>
      </SortableContext>
      {columnActions && !column.isDone && (
        <QuickAddCard
          columnId={column.id}
          columnName={column.name}
          active={quickAddActive}
          onActiveChange={onQuickAddChange}
          onCreate={(columnId, title) => {
            onCreate(columnId, title);
            // La tarea nueva queda al final: se muestra aunque la columna tenga scroll.
            requestAnimationFrame(() => {
              const list = listRef.current;
              if (list) list.scrollTop = list.scrollHeight;
            });
          }}
        />
      )}
    </section>
  );
}

export const KanbanColumn = memo(KanbanColumnImpl);
