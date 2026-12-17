// Detalle de una tarea (KanbanCardDialog.jsx) como hoja de la ruta
// /tasks/[cardId]. Cada cambio va al motor al momento (los parches se agrupan
// 800 ms); al cerrar se envía lo pendiente.
import { openDocument } from '@/shell/links';
import { MemberIdPicker } from '@/shell/people';
import { router, useLocalSearchParams } from 'expo-router';
import { AlertCircle, CalendarDays, FileText, MessagesSquare, Tag } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KANBAN_LIMITS, KANBAN_PRIORITIES, KANBAN_PRIORITY_LABELS } from '@bardo/shared/kanban/kanban-shared.js';
import { doneColumnId, todayIso } from '@bardo/shared/kanban/kanban-store.js';
import { toast } from '@/lib/toast';
import { FieldTrigger, Button, FilterMenu, Icon, Text, Textarea, Select, Skeleton, ToolbarButton, ToolbarMenu, useRouteSheetHeight, useSheetListSize, type MenuItem } from '@/ui';
import { moveToColumn, openThread, retryNotice, shareTaskLink, threadUrl } from './actions';
import {
  AssigneeTrigger,
  DatePanel,
  DocLinks,
  ProjectPanel,
  ProjectTrigger,
  SectionLabel,
  SubtaskList,
  TagField,
  TitleField,
  useChannelDocs,
} from './card-fields';
import { dueState, formatDue, nextLabelColor, noticeProblems, threadDisabledReason, type KanbanCard } from './model';
import { archiveWithUndo, getKanbanEngine, useKanbanPolling, useKanbanSnapshot } from './runtime';

type Picker = 'due' | 'project' | null;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text weight="medium" tone="muted">{label}</Text>
      {children}
    </View>
  );
}

/** Enlace a una tarea que ya no está: se busca una vez y se explica (KanbanModule.jsx:122-141). */
function useMissingCard(cardId: string, present: boolean, loaded: boolean, remote: boolean) {
  const notified = useRef(false);
  useEffect(() => {
    if (!cardId || !loaded || present || notified.current) return;
    notified.current = true;
    const close = () => (router.canGoBack() ? router.back() : router.replace('/tasks' as never));
    if (!remote) {
      toast('Esa tarea ya no existe o está archivada.');
      close();
      return;
    }
    getKanbanEngine().fetchCard(cardId).then(data => {
      if (data?.card?.archivedAt) {
        toast(`La tarea #${data.card.number} está archivada. Puedes restaurarla desde «Tareas archivadas», en el menú del tablero.`);
        close();
      }
    }).catch(() => {
      toast('Esa tarea ya no existe en este canal.');
      close();
    });
  }, [cardId, loaded, present, remote]);
}

export function CardSheetScreen() {
  const { cardId = '' } = useLocalSearchParams<{ cardId: string }>();
  useKanbanPolling(true);
  const engine = getKanbanEngine();
  const snapshot = useKanbanSnapshot();
  const { view, capabilities, loaded, remote } = snapshot;
  const card = view.cards[cardId] as KanbanCard | undefined;
  useMissingCard(cardId, Boolean(card), loaded, remote);
  const docs = useChannelDocs();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [picker, setPicker] = useState<Picker>(null);
  const reportHeight = useRouteSheetHeight(0.88);
  const measure = useSheetListSize(false, reportHeight);
  const [threadBusy, setThreadBusy] = useState(false);

  // Al cerrar la hoja se envía lo que quede en cola.
  useEffect(() => () => engine.flushNow(), [engine]);

  const close = useCallback(() => {
    engine.flushNow();
    if (router.canGoBack()) router.back();
  }, [engine]);

  const patch = useCallback((fields: Partial<KanbanCard>) => engine.patchCard(cardId, fields), [engine, cardId]);

  if (!card) return (
    <View className="flex-1 gap-5 bg-popover px-4 pt-6" accessibilityRole="progressbar" accessibilityLabel="Cargando tarea…">
      <Skeleton width="38%" height={44} className="rounded-full" />
      <Skeleton width="80%" height={24} />
      {[0, 1, 2].map(index => (
        <View key={index} className="gap-2">
          <Skeleton width="34%" height={14} />
          <Skeleton width="100%" height={44} className="rounded-3xl" />
        </View>
      ))}
    </View>
  );

  const board = view.board;
  const columns = board?.columns || [];
  const tags = board?.tags || [];
  const projects = board?.projects || [];
  const column = columns.find(item => item.id === card.columnId);
  const project = projects.find(item => item.id === card.projectId) || null;
  const today = todayIso();
  const doneId = doneColumnId(board);
  const due = dueState(card, today, doneId);
  const problems = noticeProblems(card);
  const toggle = (next: Exclude<Picker, null>) => setPicker(current => (current === next ? null : next));

  const columnItems: MenuItem[] = [
    {
      type: 'section',
      title: 'Mover a',
      items: columns.map(item => ({ label: item.name, disabled: item.id === card.columnId, onSelect: () => moveToColumn(card.id, item.id) })),
    },
  ];
  const moreItems: MenuItem[] = [
    ...(card.assignee && remote && problems.length ? [{ label: 'Reenviar aviso', icon: 'bell' as const, onSelect: () => void retryNotice(card.id) }] : []),
    { label: 'Compartir enlace', icon: 'link', onSelect: () => void shareTaskLink(card) },
    { type: 'separator' },
    {
      label: 'Archivar tarea',
      icon: 'archivebox',
      destructive: true,
      onSelect: () => {
        archiveWithUndo(card.id);
        close();
      },
    },
  ];

  const runThread = async () => {
    setThreadBusy(true);
    try {
      await openThread(card, board, threadUrl(card, board));
    } finally {
      setThreadBusy(false);
    }
  };
  const threadReason = card.threadId ? null : threadDisabledReason(remote, capabilities);

  return (
    <View className="flex-1 bg-popover">
      <View className="flex-row items-center gap-2 px-5 pb-2 pt-5">
        <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>#{card.number}</Text>
        <FilterMenu title={column?.name || 'Columna'} label={'Columna: ' + (column?.name || '') + '. Mover a'}
          items={columnItems} width={Math.max(88, Math.min(152, width - 228))} />
        <View className="ml-auto flex-row items-center gap-2">
          <ToolbarMenu label="Más opciones de la tarea" items={moreItems} />
          <ToolbarButton label="Listo" icon="checkmark" onPress={close} />
        </View>
      </View>

      <KeyboardAwareScrollView
        {...measure}
        bottomOffset={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, gap: 16 }}
      >
        <TitleField card={card} onCommit={title => patch({ title })} />

        <View className="gap-3">
          <Row label="Responsable">
            <MemberIdPicker
              value={card.assignee}
              onChange={assignee => patch({ assignee })}
              renderTrigger={({ open, onPress }) => (
                <AssigneeTrigger assignee={card.assignee} expanded={open} onPress={() => { setPicker(null); onPress(); }} />
              )}
            />
          </Row>
          <Row label="Fecha límite">
            <FieldTrigger
              label={card.dueDate ? `Fecha límite: ${formatDue(card.dueDate, today)}. Cambiar` : 'Elegir fecha límite'}
              expanded={picker === 'due'}
              onPress={() => toggle('due')}
            >
              <Icon as={CalendarDays} size={18} color={due === 'overdue' ? 'destructive' : 'mutedForeground'} />
              <Text numberOfLines={2} className="shrink text-15" weight="medium" tone={due === 'overdue' ? 'destructive' : card.dueDate ? 'default' : 'muted'}>
                {card.dueDate ? `${due === 'overdue' ? 'Vencida · ' : ''}${formatDue(card.dueDate, today)}` : 'Sin fecha'}
              </Text>
            </FieldTrigger>
            {picker === 'due' ? (
              <DatePanel
                value={card.dueDate}
                today={today}
                onChange={dueDate => {
                  patch({ dueDate });
                  setPicker(null);
                }}
              />
            ) : null}
          </Row>
          <Row label="Proyecto">
            <ProjectTrigger project={project} expanded={picker === 'project'} onPress={() => toggle('project')} />
            {picker === 'project' ? (
              <ProjectPanel
                card={card}
                projects={projects}
                onChange={projectId => {
                  patch({ projectId });
                  setPicker(null);
                }}
                onCreateProject={name => engine.addProject(name, nextLabelColor(projects))}
              />
            ) : null}
          </Row>
        </View>

        {problems.length ? (
          <View accessibilityRole="alert" className="gap-2 rounded-xl border border-destructive-30 bg-destructive-10 p-3">
            <View className="flex-row gap-2">
              <Icon as={AlertCircle} size={14} color="destructive" />
              <View className="flex-1 gap-1">
                {problems.map(problem => <Text key={problem} variant="caption">{problem}</Text>)}
              </View>
            </View>
            {card.assignee && remote ? (
              <Button variant="secondary" size="sm" className="self-start" onPress={() => void retryNotice(card.id)}>Reenviar aviso</Button>
            ) : null}
          </View>
        ) : null}

        <View className="gap-2">
          <SectionLabel>Prioridad</SectionLabel>
          <Select
            value={card.priority || 'normal'}
            onValueChange={priority => priority && patch({ priority })}
            variant="segmented"
            accessibilityLabel="Prioridad"
            options={(KANBAN_PRIORITIES as string[]).map(value => ({ value, label: (KANBAN_PRIORITY_LABELS as Record<string, string>)[value] }))}
          />
        </View>

        <View className="gap-2">
          <SectionLabel icon={Tag}>Etiquetas</SectionLabel>
          <TagField
            card={card}
            tags={tags}
            onToggle={tagId => {
              const current = card.tagIds || [];
              patch({ tagIds: current.includes(tagId) ? current.filter(id => id !== tagId) : [...current, tagId] });
            }}
            onCreateTag={(name, color) => {
              const id = engine.addTag(name, color);
              patch({ tagIds: [...(card.tagIds || []), id] });
            }}
          />
        </View>

        <View className="gap-2">
          <SectionLabel>Descripción</SectionLabel>
          <Textarea
            value={card.description || ''}
            onChangeText={description => patch({ description: description.slice(0, KANBAN_LIMITS.description) })}
            maxLength={KANBAN_LIMITS.description}
            placeholder="Contexto, criterios de aceptación, enlaces…"
            accessibilityLabel="Descripción"
            style={{ borderCurve: 'continuous' }}
          />
        </View>

        <SubtaskList card={card} onChange={subtasks => patch({ subtasks })} />

        <View className="gap-2">
          <SectionLabel icon={FileText}>Documentos</SectionLabel>
          <DocLinks
            card={card}
            docs={docs}
            onChange={docIds => patch({ docIds })}
            onOpenDoc={id => {
              engine.flushNow();
              router.back();
              openDocument(id);
            }}
          />
        </View>

        <View className="gap-2">
          <SectionLabel icon={MessagesSquare}>Conversación</SectionLabel>
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={!card.threadId && (Boolean(threadReason) || threadBusy || card.threadPending || card.pending)}
            onPress={() => void runThread()}
          >
            <Icon as={MessagesSquare} />
            {card.threadId ? 'Ver hilo en Discord' : threadBusy || card.threadPending ? 'Creando hilo…' : 'Crear hilo en Discord'}
          </Button>
          {threadReason ? <Text tone="muted" className="text-11">{threadReason}</Text> : null}
        </View>
      </KeyboardAwareScrollView>

      {card.pending ? (
        <Text variant="caption" className="px-4 py-2 text-center" tone="muted" accessibilityLiveRegion="polite">Guardando…</Text>
      ) : null}
    </View>
  );
}
