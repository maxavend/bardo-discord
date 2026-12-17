import { LoadingSkeleton } from '@/shell/boot-screen';
// Diálogos del tablero (KanbanDialogs.jsx): nombre de columna, eliminar
// columna (con destino de sus tareas), tareas archivadas, etiquetas y
// proyectos. Usan el desplazamiento de la hoja nativa.
import { Pencil, RotateCcw, Trash2 } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { KANBAN_LIMITS } from '@bardo/shared/kanban/kanban-shared.js';
import { cn } from '@/lib/cn';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Icon, IconButton, Input, Text, ToolbarButton } from '@/ui';
import { ColorPicker, ProjectChip, TagChip } from './chips';
import { deleteColumnDescription, projectRemoveNotice, type KanbanCard, type KanbanColor, type KanbanColumn, type KanbanLabel } from './model';

/** Nombre de una columna nueva o renombrada. */
export function ColumnNameDialog({ open, title, submitLabel, initialName = '', onSubmit, onClose }: {
  open: boolean;
  title: string;
  submitLabel: string;
  initialName?: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(initialName);
  }
  const value = name.trim();
  const submit = () => {
    if (!value) return;
    onSubmit(value.slice(0, KANBAN_LIMITS.columnName));
  };
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }} accessibilityLabel={title} className="gap-5">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <Input
        autoFocus
        value={name}
        maxLength={KANBAN_LIMITS.columnName}
        onChangeText={setName}
        onSubmitEditing={submit}
        returnKeyType="done"
        accessibilityLabel="Nombre"
      />
      <DialogFooter>
        <Button variant="outline" onPress={onClose}>Cancelar</Button>
        <Button disabled={!value} onPress={submit}>{submitLabel}</Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Eliminar una columna: si tiene tareas, pide a dónde moverlas. */
export function DeleteColumnDialog({ column, columns, cardCount, onConfirm, onClose }: {
  column: KanbanColumn | null;
  columns: KanbanColumn[];
  cardCount: number;
  onConfirm: (id: string, moveTo: string | null) => void;
  onClose: () => void;
}) {
  const targets = columns.filter(item => item.id !== column?.id);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [previousId, setPreviousId] = useState<string>();
  const [shown, setShown] = useState(column);
  if (previousId !== column?.id) {
    setPreviousId(column?.id);
    if (column) {
      setShown(column);
      setMoveTo(targets.find(item => !item.isDone)?.id ?? targets[0]?.id ?? null);
    }
  }
  const title = `¿Eliminar la columna «${shown?.name || ''}»?`;
  return (
    <Dialog open={Boolean(column)} onOpenChange={next => { if (!next) onClose(); }} dismissible={false} accessibilityLabel={title}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{deleteColumnDescription(cardCount)}</DialogDescription>
      </DialogHeader>
      {cardCount > 0 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Mover sus tareas a" className="gap-1">
          {targets.map(target => {
            const selected = moveTo === target.id;
            return (
              <Pressable
                key={target.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={target.name}
                onPress={() => setMoveTo(target.id)}
                className={cn('min-h-11 flex-row items-center justify-between rounded-xl border px-3 py-2', selected ? 'border-primary bg-primary-4' : 'border-border-75 active:bg-muted')}
              >
                <Text numberOfLines={1} weight={selected ? 'medium' : 'regular'} className="shrink">{target.name}</Text>
                {selected ? <Text variant="caption" tone="primary">Destino</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onPress={onClose}>Cancelar</Button>
        <Button
          variant="destructive"
          haptic
          disabled={cardCount > 0 && !moveTo}
          onPress={() => column && onConfirm(column.id, cardCount > 0 ? moveTo : null)}
        >
          Eliminar columna
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function ArchivedCardsDialog({ open, remote, loadArchived, onRestore, onClose }: {
  open: boolean;
  remote: boolean;
  loadArchived: () => Promise<KanbanCard[]>;
  onRestore: (card: KanbanCard) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ loading: boolean; cards: KanbanCard[]; error: string | null }>({ loading: false, cards: [], error: null });
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setState({ loading: true, cards: [], error: null });
  }
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    loadArchived()
      .then(cards => { if (!cancelled) setState({ loading: false, cards, error: null }); })
      .catch(error => {
        if (!cancelled) setState({ loading: false, cards: [], error: error?.message || 'No se pudieron cargar las tareas archivadas. Revisa tu conexión e inténtalo de nuevo.' });
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadArchived]);
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }} accessibilityLabel="Tareas archivadas">
      <View className="flex-row items-center gap-3">
        <DialogTitle className="flex-1">Tareas archivadas</DialogTitle>
        <ToolbarButton secondary icon="xmark" label="Cerrar" onPress={onClose} />
      </View>
      {!remote ? (
        <Text tone="muted">En este dispositivo, archivar solo se puede deshacer en el momento.</Text>
      ) : state.loading ? (
        <LoadingSkeleton rows={2} />
      ) : state.error ? (
        <Text tone="destructive" accessibilityRole="alert">{state.error}</Text>
      ) : state.cards.length === 0 ? (
        <Text tone="muted">No hay tareas archivadas en este canal.</Text>
      ) : (
        <View className="gap-1">
          {state.cards.map(card => (
            <View key={card.id} className="flex-row items-center gap-2 rounded-xl border border-border-60 px-3 py-2">
              <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>#{card.number}</Text>
              <Text numberOfLines={1} className="min-w-0 flex-1">{card.title}</Text>
              <Button
                variant="secondary"
                size="sm"
                accessibilityLabel={`Restaurar tarea #${card.number}`}
                onPress={() => {
                  onRestore(card);
                  setState(previous => ({ ...previous, cards: previous.cards.filter(item => item.id !== card.id) }));
                }}
              >
                <Icon as={RotateCcw} />
                Restaurar
              </Button>
            </View>
          ))}
        </View>
      )}
    </Dialog>
  );
}

interface LabelCopy {
  title: string;
  description: string;
  empty: string;
  placeholder: string;
  full: string;
  duplicate: string;
  newName: string;
  newColor: string;
  color: (name: string) => string;
  rename: (name: string) => string;
  remove: (name: string) => string;
  confirmRemove?: (name: string) => string;
}

const TAG_COPY: LabelCopy = {
  title: 'Etiquetas del tablero',
  description: 'Borrar una etiqueta la quita de sus tareas.',
  empty: 'Todavía no hay etiquetas.',
  placeholder: 'Nueva etiqueta',
  full: `Máximo ${KANBAN_LIMITS.tags} etiquetas`,
  duplicate: 'Ya existe una etiqueta con ese nombre.',
  newName: 'Nombre de la nueva etiqueta',
  newColor: 'Color de la nueva etiqueta',
  color: name => `Color de la etiqueta ${name}`,
  rename: name => `Renombrar etiqueta ${name}`,
  remove: name => `Eliminar etiqueta ${name}`,
};

const PROJECT_COPY: LabelCopy = {
  title: 'Proyectos del tablero',
  description: 'El proyecto dice a qué pertenece una tarea, y cada tarea tiene uno solo. Las etiquetas son para todo lo demás.',
  empty: 'Todavía no hay proyectos.',
  placeholder: 'Nuevo proyecto',
  full: `Máximo ${KANBAN_LIMITS.projects} proyectos`,
  duplicate: 'Ya existe un proyecto con ese nombre.',
  newName: 'Nombre del nuevo proyecto',
  newColor: 'Color del nuevo proyecto',
  color: name => `Color del proyecto ${name}`,
  rename: name => `Renombrar proyecto ${name}`,
  remove: name => `Eliminar proyecto ${name}`,
  confirmRemove: name => `¿Eliminar el proyecto «${name}»?`,
};

interface LabelRowProps {
  item: KanbanLabel;
  items: KanbanLabel[];
  copy: LabelCopy;
  maxName: number;
  renderChip: (item: KanbanLabel) => ReactNode;
  removeNotice?: (item: KanbanLabel) => string;
  onUpdate: (id: string, fields: { name?: string; color?: string }) => void;
  onDelete: (id: string) => void;
}

function LabelRow({ item, items, copy, maxName, renderChip, removeNotice, onUpdate, onDelete }: LabelRowProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const editing = draft !== null;
  const value = (draft ?? '').trim();
  const duplicate = editing && items.some(other => other.id !== item.id && other.name.toLowerCase() === value.toLowerCase());
  const commit = () => {
    if (value && !duplicate && value !== item.name) onUpdate(item.id, { name: value.slice(0, maxName) });
    setDraft(null);
  };

  // Se confirma en la misma fila (sin un segundo diálogo encima).
  if (confirming && copy.confirmRemove) {
    return (
      <View className="gap-2 rounded-xl border border-border-60 px-2.5 py-2">
        <Text variant="caption">
          <Text variant="caption" weight="medium">{copy.confirmRemove(item.name)}</Text> <Text variant="caption" tone="muted">{removeNotice?.(item)}</Text>
        </Text>
        <View className="flex-row justify-end gap-2">
          <Button variant="ghost" size="sm" onPress={() => setConfirming(false)}>Cancelar</Button>
          <Button variant="destructive" size="sm" haptic onPress={() => onDelete(item.id)}>Sí, eliminar</Button>
        </View>
      </View>
    );
  }

  return (
    <View className="gap-1 rounded-xl border border-border-60 px-2.5 py-1.5">
      <View className="flex-row items-center gap-1">
        <View className="min-w-0 flex-1 flex-row items-center">
          {editing ? (
            <Input
              autoFocus
              value={draft ?? ''}
              maxLength={maxName}
              onChangeText={setDraft}
              onBlur={commit}
              onSubmitEditing={commit}
              returnKeyType="done"
              invalid={duplicate}
              accessibilityLabel={copy.rename(item.name)}
            />
          ) : renderChip(item)}
        </View>
        <IconButton label={copy.rename(item.name)} onPress={() => setDraft(item.name)}>
          <Icon as={Pencil} color="mutedForeground" />
        </IconButton>
        <IconButton label={copy.remove(item.name)} onPress={() => (removeNotice ? setConfirming(true) : onDelete(item.id))}>
          <Icon as={Trash2} color="mutedForeground" />
        </IconButton>
      </View>
      {/* En el teléfono los colores van en su propia línea, a todo el ancho de la fila. */}
      <ColorPicker compact value={item.color} onChange={color => onUpdate(item.id, { color })} label={copy.color(item.name)} />
    </View>
  );
}

function LabelsDialog({ open, items, copy, maxItems, maxName, renderChip, removeNotice, onAdd, onUpdate, onDelete, onClose }: {
  open: boolean;
  items: KanbanLabel[];
  copy: LabelCopy;
  maxItems: number;
  maxName: number;
  renderChip: (item: KanbanLabel) => ReactNode;
  removeNotice?: (item: KanbanLabel) => string;
  onAdd: (name: string, color: KanbanColor) => void;
  onUpdate: (id: string, fields: { name?: string; color?: string }) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<KanbanColor>('blue');
  const full = items.length >= maxItems;
  const value = name.trim();
  const duplicate = items.some(item => item.name.toLowerCase() === value.toLowerCase());
  const submit = () => {
    if (!value || full || duplicate) return;
    onAdd(value.slice(0, maxName), color);
    setName('');
  };
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }} accessibilityLabel={copy.title}>
      <DialogHeader>
        <View className="flex-row items-center gap-3">
          <DialogTitle className="flex-1">{copy.title}</DialogTitle>
          <ToolbarButton secondary icon="xmark" label="Cerrar" onPress={onClose} />
        </View>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      {items.length > 0 ? (
        <View className="gap-1">
          {items.map(item => (
            <LabelRow
              key={item.id}
              item={item}
              items={items}
              copy={copy}
              maxName={maxName}
              renderChip={renderChip}
              removeNotice={removeNotice}
              onUpdate={onUpdate}
              onDelete={onDelete}
            />
          ))}
        </View>
      ) : (
        <Text tone="muted">{copy.empty}</Text>
      )}
      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <Input
            value={name}
            editable={!full}
            maxLength={maxName}
            onChangeText={setName}
            onSubmitEditing={submit}
            returnKeyType="done"
            placeholder={full ? copy.full : copy.placeholder}
            accessibilityLabel={copy.newName}
            invalid={duplicate}
            className="flex-1"
          />
          <Button disabled={!value || full || duplicate} onPress={submit}>Agregar</Button>
        </View>
        {duplicate ? <Text variant="caption" tone="destructive">{copy.duplicate}</Text> : null}
        {!full ? <ColorPicker value={color} onChange={setColor} label={copy.newColor} /> : null}
      </View>
    </Dialog>
  );
}

const renderTagChip = (tag: KanbanLabel) => <TagChip tag={tag} wrap />;
const renderProjectChip = (project: KanbanLabel) => <ProjectChip project={project} wrap />;

type LabelsDialogProps = Omit<Parameters<typeof LabelsDialog>[0], 'items' | 'copy' | 'maxItems' | 'maxName' | 'renderChip' | 'removeNotice'>;

export function TagsDialog({ tags, ...props }: LabelsDialogProps & { tags: KanbanLabel[] }) {
  return <LabelsDialog {...props} items={tags} copy={TAG_COPY} maxItems={KANBAN_LIMITS.tags} maxName={KANBAN_LIMITS.tagName} renderChip={renderTagChip} />;
}

export function ProjectsDialog({ projects, cards, ...props }: LabelsDialogProps & { projects: KanbanLabel[]; cards: Record<string, KanbanCard> }) {
  return (
    <LabelsDialog
      {...props}
      items={projects}
      copy={PROJECT_COPY}
      maxItems={KANBAN_LIMITS.projects}
      maxName={KANBAN_LIMITS.projectName}
      renderChip={renderProjectChip}
      removeNotice={project => projectRemoveNotice(project.id, cards)}
    />
  );
}
