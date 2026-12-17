import {workspaceReadOnly} from '../private-workspace.js';
import {memo} from 'react';
import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {Archive, ArrowRightLeft, SquareCheck as CheckSquare, GripVertical, Link, MessagesSquare, MoreHorizontal} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {cn} from '@/lib/utils';
import {shareBardoLinkWithFeedback} from '../share-link.js';
import {AssigneeAvatar, DueChip, PriorityBadge, ProjectChip, TagChip, subtaskProgress} from './kanban-ui.jsx';

/** Contenido visual de la tarjeta (también lo usa el "fantasma" al arrastrar). */
export function KanbanCardBody({card, tagsById, projectsById, today, doneId}) {
  const {total, done} = subtaskProgress(card);
  const tags = (card.tagIds || []).map(id => tagsById.get(id)).filter(Boolean);
  const project = card.projectId ? projectsById.get(card.projectId) : null;
  return (
    <>
      {/* El título encabeza la tarjeta y deja espacio al asa y al menú. */}
      <p className={cn('kanban-card-title min-h-5 pr-11 text-sm font-semibold leading-5 text-foreground wrap-anywhere line-clamp-3', card.columnId === doneId && 'text-muted-foreground')}>
        {card.title}
      </p>
      {(project || tags.length > 0) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {project && <ProjectChip project={project} className="text-xs" />}
          {tags.slice(0, 3).map(tag => <TagChip key={tag.id} tag={tag} className="border-0 p-0 text-xs text-muted-foreground" />)}
          {tags.length > 3 && <span className="text-xs text-muted-foreground">+{tags.length - 3}</span>}
        </div>
      )}
      <div className="kanban-card-meta flex min-h-6 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-xs text-muted-foreground tabular-nums">#{card.number}</span>
          <PriorityBadge priority={card.priority} />
          {total > 0 && (
            <span className={cn('inline-flex items-center gap-1 text-xs tabular-nums', done === total ? 'text-primary' : 'text-muted-foreground')}>
              <CheckSquare className="size-3" aria-hidden="true" />
              <span className="sr-only">Subtareas:</span>{done}/{total}
            </span>
          )}
          {card.threadId && (
            <span className="inline-flex text-muted-foreground" title="Tiene hilo en Discord">
              <MessagesSquare className="size-3" aria-hidden="true" /><span className="sr-only">Tiene hilo en Discord</span>
            </span>
          )}
        </div>
        {card.assignee && <span className="shrink-0"><AssigneeAvatar assignee={card.assignee} /></span>}
        <DueChip card={card} today={today} doneId={doneId} className="kanban-card-due shrink-0 text-right tabular-nums" />
      </div>
    </>
  );
}

function KanbanCardMenu({card, columns, onMove, onArchive, onOpenThread}) {
  const others = columns.filter(column => column.id !== card.columnId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Más acciones de la tarea #${card.number}`}
            className="kanban-card-menu relative z-10 rounded-full text-muted-foreground hover:text-foreground"
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        )}
      />
      <DropdownMenuContent align="end" className="w-52">
        {others.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-xs">Mover a</DropdownMenuLabel>
            {others.map(column => (
              <DropdownMenuItem key={column.id} onClick={() => onMove(card.id, column.id)} className="cursor-pointer">
                <ArrowRightLeft className="size-4 text-muted-foreground" />
                <span className="truncate">{column.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {onOpenThread && (
            <DropdownMenuItem onClick={() => onOpenThread(card)} className="cursor-pointer">
              <MessagesSquare className="size-4 text-muted-foreground" />
              <span>{card.threadId ? 'Ver hilo en Discord' : 'Crear hilo en Discord'}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => void shareBardoLinkWithFeedback('task', {id: card.id, title: card.title})} className="cursor-pointer">
            <Link className="size-4 text-muted-foreground" />
            <span>Compartir enlace</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onArchive(card.id)} className="cursor-pointer">
            <Archive className="size-4 text-muted-foreground" />
            <span>Archivar tarea</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function KanbanCardImpl({card, columns, tagsById, projectsById, today, doneId, onOpen, onMove, onArchive, onOpenThread, dragDisabled}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({id: card.id, data: {type: 'card', columnId: card.columnId}, disabled: dragDisabled || workspaceReadOnly()});

  const style = {transform: CSS.Translate.toString(transform), transition};

  return (
    <li
      ref={setNodeRef}
      style={style}
      // El mouse arrastra desde cualquier parte; teclado y touch, solo desde el asa.
      onMouseDown={listeners?.onMouseDown}
      data-card-id={card.id}
      className={cn(
        'kanban-card group/card relative rounded-xl border border-transparent bg-card px-3 py-2.5 dark:bg-popover',
        'transition-[border-color,background-color] duration-150 hover:border-border hover:bg-accent dark:hover:bg-accent',
        'has-[.kanban-card-open:focus-visible]:outline-2 has-[.kanban-card-open:focus-visible]:outline-ring',
        card.pending && 'kanban-card-pending',
        isDragging && 'opacity-40',
      )}
    >
      {/* Toda la tarjeta abre el detalle; es un botón real (no anida otros botones). */}
      <button
        type="button"
        className="kanban-card-open absolute inset-0 rounded-xl cursor-pointer focus-visible:outline-none"
        onClick={() => onOpen(card.id)}
        aria-label={`Abrir tarea #${card.number}: ${card.title}`}
      />
      <div className="pointer-events-none flex flex-col gap-1.5">
        <KanbanCardBody card={card} tagsById={tagsById} projectsById={projectsById} today={today} doneId={doneId} />
      </div>
      {!workspaceReadOnly() && <div className="absolute right-1.5 top-1.5 flex items-center">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Mover tarea #${card.number}`}
          aria-roledescription="tarea arrastrable"
          className="kanban-card-handle relative z-10 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring touch-none cursor-grab active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
        </button>
        <KanbanCardMenu card={card} columns={columns} onMove={onMove} onArchive={onArchive} onOpenThread={onOpenThread} />
      </div>}
    </li>
  );
}

export const KanbanCard = memo(KanbanCardImpl);
