// Campos del detalle de una tarea (KanbanCardDialog.jsx). En la web los
// selectores son popovers; dentro de la hoja del iPhone se despliegan en el
// lugar (fundido de 100 ms, como el popover) para no apilar otra hoja encima.
import { Check, FileText, Folder, ListChecks as ListChecksIcon, Plus, UserRound, X } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { channelJson } from '@/core';
import { cn } from '@/lib/cn';
import { popoverEnter } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { Button, Calendar, Checkbox, FieldTrigger, Icon, IconButton, Input, SearchField, Text, TitleInput } from '@/ui';
import { KANBAN_LIMITS } from '@bardo/shared/kanban/kanban-shared.js';
import { newKanbanId } from '@bardo/shared/kanban/kanban-sync.js';
import { ColorPicker, MemberAvatar, ProjectChip, TagChip } from './chips';
import { dateFromIso, isoFromDate, labelHex, normalizeSearch, type KanbanCard, type KanbanColor, type KanbanLabel } from './model';

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Animated.View entering={popoverEnter} className={cn('gap-1 rounded-2xl border border-border-60 bg-popover p-2', className)}>
      {children}
    </Animated.View>
  );
}

export function SectionLabel({ icon, children }: { icon?: typeof Folder; children: ReactNode }) {
  return (
    <View accessibilityRole="header" className="flex-row items-center gap-1.5">
      {icon ? <Icon as={icon} size={14} color="mutedForeground" /> : null}
      <Text variant="caption" weight="semibold" tone="muted">{children}</Text>
    </View>
  );
}

/** Título: sin borde, Enter confirma, vacío revierte (KanbanCardDialog.jsx:78-114). */
export function TitleField({ card, onCommit }: { card: KanbanCard; onCommit: (title: string) => void }) {
  const [draft, setDraft] = useState(card.title);
  const [focused, setFocused] = useState(false);
  const commit = () => {
    const value = draft.trim().slice(0, KANBAN_LIMITS.title);
    if (!value) setDraft(card.title);
    else if (value !== card.title) onCommit(value);
  };
  return (
    <TitleInput
      value={focused ? draft : card.title}
      maxLength={KANBAN_LIMITS.title}
      onFocus={() => { setDraft(card.title); setFocused(true); }}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onChangeText={text => setDraft(text.replace(/\n/g, ' '))}
      submitBehavior="blurAndSubmit"
      returnKeyType="done"
      accessibilityLabel="Título de la tarea"
    />
  );
}

// ---------------------------------------------------------------------------
export function AssigneeTrigger({ assignee, expanded, onPress }: { assignee: KanbanCard['assignee']; expanded: boolean; onPress: () => void }) {
  return (
    <FieldTrigger label={assignee ? `Responsable: ${assignee.name}. Cambiar` : 'Elegir responsable'} expanded={expanded} onPress={onPress}>
      {assignee ? <MemberAvatar id={assignee.id} name={assignee.name} size="md" /> : <Icon as={UserRound} size={18} color="mutedForeground" />}
      <Text weight="medium" tone={assignee ? 'default' : 'muted'} numberOfLines={1} className="shrink text-15">{assignee?.name || 'Sin responsable'}</Text>
    </FieldTrigger>
  );
}

/** Calendario con «Quitar fecha» y «Hoy» (components/ui/calendar.jsx). */
export function DatePanel({ value, today, onChange }: { value: string | null; today: string; onChange: (iso: string | null) => void }) {
  return (
    <Panel className="p-1">
      <Calendar value={dateFromIso(value || today)} onChange={date => onChange(isoFromDate(date))} title="Fecha límite" />
      <View className="flex-row justify-between px-2 pb-1">
        <Button variant="ghost" size="sm" disabled={!value} onPress={() => onChange(null)}>Quitar fecha</Button>
        <Button variant="ghost" size="sm" onPress={() => onChange(today)}>Hoy</Button>
      </View>
    </Panel>
  );
}

export function ProjectPanel({ card, projects, onChange, onCreateProject }: {
  card: KanbanCard;
  projects: KanbanLabel[];
  onChange: (projectId: string | null) => void;
  onCreateProject: (name: string) => string;
}) {
  const [name, setName] = useState('');
  const full = projects.length >= KANBAN_LIMITS.projects;
  const choose = (id: string | null) => {
    if (id !== (card.projectId || null)) onChange(id);
    else onChange(id);
  };
  const create = () => {
    const value = name.trim().slice(0, KANBAN_LIMITS.projectName);
    if (!value) return;
    const existing = projects.find(project => project.name.toLowerCase() === value.toLowerCase());
    if (existing) choose(existing.id);
    else if (!full) choose(onCreateProject(value));
    setName('');
  };
  const options: Array<KanbanLabel | null> = [null, ...projects];
  return (
    <Panel>
      <View accessibilityRole="radiogroup" accessibilityLabel="Proyecto de la tarea" className="gap-0.5">
        {options.map(project => {
          const selected = (project?.id ?? null) === (card.projectId || null);
          return (
            <Pressable
              key={project?.id ?? 'none'}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={project?.name ?? 'Sin proyecto'}
              onPress={() => choose(project?.id ?? null)}
              className="min-h-11 flex-row items-center gap-2 rounded-lg px-1.5 py-1 active:bg-muted"
            >
              <View style={{ opacity: selected ? 1 : 0 }}><Icon as={Check} size={14} /></View>
              {project ? <ProjectChip project={project} wrap /> : <Text variant="caption" tone="muted">Sin proyecto</Text>}
            </Pressable>
          );
        })}
      </View>
      <View className="mt-1 gap-2 border-t border-border-60 pt-2">
        <Input
          value={name}
          editable={!full}
          maxLength={KANBAN_LIMITS.projectName}
          onChangeText={setName}
          onSubmitEditing={create}
          returnKeyType="done"
          placeholder={full ? `Máximo ${KANBAN_LIMITS.projects} proyectos por tablero` : 'Nuevo proyecto'}
          accessibilityLabel="Nombre del nuevo proyecto"
        />
        <Button size="sm" disabled={!name.trim() || full} onPress={create}>Crear y asignar</Button>
      </View>
    </Panel>
  );
}

export function ProjectTrigger({ project, expanded, onPress }: { project: KanbanLabel | null; expanded: boolean; onPress: () => void }) {
  const tokens = useTokens();
  const color = project ? labelHex(project.color) : tokens.mutedForeground;
  return (
    <FieldTrigger label={project ? `Proyecto: ${project.name}. Cambiar` : 'Elegir proyecto'} expanded={expanded} onPress={onPress}>
      <Folder size={17} color={color} fill={project ? color : 'none'} />
      <Text weight="medium" tone={project ? 'default' : 'muted'} numberOfLines={1} className="shrink text-15">{project?.name || 'Sin proyecto'}</Text>
    </FieldTrigger>
  );
}

/** Etiquetas de la tarea: chips con X y el panel para aplicar o crear. */
export function TagField({ card, tags, onToggle, onCreateTag }: {
  card: KanbanCard;
  tags: KanbanLabel[];
  onToggle: (tagId: string) => void;
  onCreateTag: (name: string, color: KanbanColor) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<KanbanColor>('blue');
  const selected = new Set(card.tagIds || []);
  const boardFull = tags.length >= KANBAN_LIMITS.tags;
  const create = () => {
    const value = name.trim().slice(0, KANBAN_LIMITS.tagName);
    if (!value || boardFull) return;
    const existing = tags.find(tag => tag.name.toLowerCase() === value.toLowerCase());
    if (existing) {
      if (!selected.has(existing.id)) onToggle(existing.id);
    } else {
      onCreateTag(value, color);
    }
    setName('');
  };
  return (
    <View className="gap-1.5">
      <View className="flex-row flex-wrap items-center gap-1.5">
        {(card.tagIds || []).map(id => tags.find(tag => tag.id === id)).filter(Boolean).map(tag => (
          <TagChip key={tag!.id} tag={tag} className="py-0.5 pr-0.5">
            <IconButton label={`Quitar etiqueta ${tag!.name}`} onPress={() => onToggle(tag!.id)}>
              <Icon as={X} color="mutedForeground" />
            </IconButton>
          </TagChip>
        ))}
        <Button variant="ghost" size="xs" textClassName="text-muted-foreground" accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)}>
          <Icon as={Plus} color="mutedForeground" />
          Etiqueta
        </Button>
      </View>
      {open ? (
        <Panel>
          {tags.length > 0 ? (
            <View accessibilityLabel="Etiquetas del tablero" className="gap-0.5">
              {tags.map(tag => (
                <Pressable
                  key={tag.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected.has(tag.id) }}
                  accessibilityLabel={tag.name}
                  onPress={() => onToggle(tag.id)}
                  className="min-h-11 flex-row items-center gap-2 rounded-lg px-1.5 py-1 active:bg-muted"
                >
                  <Checkbox checked={selected.has(tag.id)} onCheckedChange={() => onToggle(tag.id)} accessibilityLabel={tag.name} />
                  <TagChip tag={tag} />
                </Pressable>
              ))}
            </View>
          ) : null}
          <View className="mt-1 gap-2 border-t border-border-60 pt-2">
            <Input
              value={name}
              editable={!boardFull}
              maxLength={KANBAN_LIMITS.tagName}
              onChangeText={setName}
              onSubmitEditing={create}
              returnKeyType="done"
              placeholder={boardFull ? `Máximo ${KANBAN_LIMITS.tags} etiquetas por tablero` : 'Nueva etiqueta'}
              accessibilityLabel="Nombre de la nueva etiqueta"
            />
            {!boardFull ? <ColorPicker value={color} onChange={setColor} label="Color de la etiqueta" /> : null}
            <Button size="sm" disabled={!name.trim() || boardFull} onPress={create}>Crear y aplicar</Button>
          </View>
        </Panel>
      ) : null}
    </View>
  );
}

/** Subtareas con contador «d de t» (KanbanCardDialog.jsx:116-176). */
export function SubtaskList({ card, onChange }: { card: KanbanCard; onChange: (subtasks: NonNullable<KanbanCard['subtasks']>) => void }) {
  const [text, setText] = useState('');
  const subtasks = card.subtasks || [];
  const done = subtasks.filter(item => item.done).length;
  const full = subtasks.length >= KANBAN_LIMITS.subtasks;
  const add = () => {
    const value = text.trim().slice(0, KANBAN_LIMITS.subtaskText);
    if (!value || full) return;
    onChange([...subtasks, { id: newKanbanId(), text: value, done: false }]);
    setText('');
  };
  return (
    <View className="gap-2" accessibilityLabel="Subtareas">
      <View className="flex-row items-center justify-between">
        <SectionLabel icon={ListChecksIcon}>Subtareas</SectionLabel>
        {subtasks.length > 0 ? <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>{done} de {subtasks.length}</Text> : null}
      </View>
      {subtasks.length > 0 ? (
        <View className="gap-0.5">
          {subtasks.map(item => (
            <View key={item.id} className="min-h-11 flex-row items-center gap-2 rounded-lg px-1.5 py-1">
              <Checkbox
                checked={item.done}
                onCheckedChange={checked => onChange(subtasks.map(entry => (entry.id === item.id ? { ...entry, done: Boolean(checked) } : entry)))}
                accessibilityLabel={item.text}
              />
              <Text tone={item.done ? 'muted' : 'default'} className={cn('min-w-0 flex-1 text-13', item.done && 'line-through')}>{item.text}</Text>
              <IconButton label={`Quitar subtarea «${item.text}»`} onPress={() => onChange(subtasks.filter(entry => entry.id !== item.id))}>
                <Icon as={X} color="mutedForeground" />
              </IconButton>
            </View>
          ))}
        </View>
      ) : null}
      <View className="flex-row items-center gap-2">
        <Input
          value={text}
          editable={!full}
          maxLength={KANBAN_LIMITS.subtaskText}
          onChangeText={setText}
          onSubmitEditing={add}
          submitBehavior="submit"
          returnKeyType="done"
          placeholder={full ? `Máximo ${KANBAN_LIMITS.subtasks} subtareas` : 'Agregar subtarea'}
          accessibilityLabel="Nueva subtarea"
          style={{ borderCurve: 'continuous' }}
          className="flex-1"
        />
        <Button variant="secondary" size="sm" disabled={!text.trim() || full} onPress={add}>Agregar</Button>
      </View>
    </View>
  );
}


export interface ChannelDoc {
  id: string;
  title?: string | null;
  archived?: boolean;
  archivedAt?: string | null;
}

/** Documentos del canal para enlazar (GET /api/docs). */
export function useChannelDocs() {
  const [docs, setDocs] = useState<ChannelDoc[]>([]);
  useEffect(() => {
    let cancelled = false;
    channelJson<{ documents?: ChannelDoc[] }>('/api/docs')
      .then(data => {
        if (!cancelled) setDocs(data.documents || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return docs;
}

export function DocLinks({ card, docs, onChange, onOpenDoc }: { card: KanbanCard; docs: ChannelDoc[]; onChange: (docIds: string[]) => void; onOpenDoc: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const docIds = card.docIds || [];
  const linked = docIds.map(id => ({ id, doc: docs.find(doc => doc.id === id) }));
  const available = docs.filter(doc => !docIds.includes(doc.id) && !doc.archived && !doc.archivedAt);
  const q = normalizeSearch(query);
  const matches = q ? available.filter(doc => normalizeSearch(`${doc.title || 'Sin título'} ${doc.id}`).includes(q)) : available;
  const full = docIds.length >= KANBAN_LIMITS.docs;
  return (
    <View className="gap-1.5">
      {linked.length > 0 ? (
        <View className="gap-1">
          {linked.map(({ id, doc }) => (
            <View key={id} className="flex-row items-center gap-1 rounded-lg border border-border-60 px-2 py-1">
              {doc ? (
                <Pressable accessibilityRole="link" onPress={() => onOpenDoc(id)} className="min-h-11 min-w-0 flex-1 flex-row items-center gap-1.5">
                  <Icon as={FileText} size={14} color="mutedForeground" />
                  <Text weight="medium" numberOfLines={1} className="shrink text-13">{doc.title || 'Sin título'}</Text>
                </Pressable>
              ) : (
                <Text tone="muted" className="flex-1 text-13">Documento no disponible</Text>
              )}
              <IconButton label={`Quitar enlace a ${doc?.title || 'documento'}`} onPress={() => onChange(docIds.filter(entry => entry !== id))}>
                <Icon as={X} color="mutedForeground" />
              </IconButton>
            </View>
          ))}
        </View>
      ) : null}
      <Button variant="ghost" size="xs" disabled={full} className="self-start" textClassName="text-muted-foreground" accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)}>
        <Icon as={Plus} color="mutedForeground" />
        {full ? `Máximo ${KANBAN_LIMITS.docs} documentos` : 'Enlazar documento'}
      </Button>
      {open && !full ? (
        <Panel>
          <SearchField value={query} onChangeText={setQuery} autoFocus
            placeholder="Buscar documento del canal…" accessibilityLabel="Buscar documento del canal" />
          {matches.length ? (
            matches.slice(0, 30).map(doc => (
              <Pressable
                key={doc.id}
                accessibilityRole="button"
                accessibilityLabel={doc.title || 'Sin título'}
                onPress={() => {
                  onChange([...docIds, doc.id]);
                  setOpen(false);
                  setQuery('');
                }}
                className="min-h-11 flex-row items-center gap-2 rounded-lg px-1.5 active:bg-muted"
              >
                <Icon as={FileText} size={14} color="mutedForeground" />
                <Text variant="caption" numberOfLines={1} className="flex-1">{doc.title || 'Sin título'}</Text>
              </Pressable>
            ))
          ) : (
            <Text variant="caption" tone="muted" className="px-1.5 py-3 text-center">
              {docs.length ? 'Ningún documento coincide con la búsqueda.' : 'Este canal todavía no tiene documentos.'}
            </Text>
          )}
        </Panel>
      ) : null}
    </View>
  );
}
