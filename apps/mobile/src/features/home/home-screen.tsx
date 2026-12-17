// Inicio (Home.jsx de la web): la fecha con el punto, de dónde viene el canal,
// crear (documento, personal, reunión, tarea), «Para retomar», tus tareas por
// urgencia, documentos recientes y reuniones. La lógica es la misma de la web:
// @bardo/shared/home-model.js. EQUIPO: shell.
import { useLaunchReady } from '@/shell/launch-ready';
import { focusMeeting, groupTasksByUrgency, longDate, meetingList, meetingWhen, recentDocuments } from '@bardo/shared/home-model.js';
import { docSpaceNote, isPersonalDoc, isSharedWithMe } from '@bardo/shared/doc-space.js';
import { eventStatusLabel } from '@bardo/shared/planner/copy-tokens.js';
import { formatDueDate } from '@bardo/shared/kanban/kanban-shared.js';
import { router } from 'expo-router';
import { Lock, UsersRound } from 'lucide-react-native';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { AppState, RefreshControl, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { channelStore, useChannelState } from '@/core';
import { requestKanbanQuickAdd } from '@/features/kanban/runtime';
import { HomeVoice } from './home-voice';
import { cn } from '@/lib/cn';
import {
  HOME_PART_LABELS,
  LoadingSkeleton,
  ModuleTitle,
  loadChannelContext,
  newDocument,
  newMeeting,
  openDocsLibrary,
  openDocument,
  openDraft,
  openMeeting,
  openTab,
  openTask,
  todayIso,
  useHomeResume,
  useHomeStatus,
  useWorkspace,
  type HomePart,
} from '@/shell';
import { SESSION_EXPIRED_MESSAGE } from '@/shell/server-picker';
import { libraryContentEnter } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { layout } from '@/theme/tokens';
import { Button, Icon, FeatureRow, GroupHeading, LibraryPanel, ListItem, ListSkeleton, SectionHeading, SectionLink, Text, ToolbarMenu } from '@/ui';
import { useHomeData, type HomeCard, type HomeColumn } from './use-home-data';

const shortDateFormat = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' });
const meetingId = (meeting: any) => meeting.id || meeting.eventId;

/** La hora avanza sola: «En 25 min» no puede quedarse congelado. */
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), intervalMs);
    };
    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') start();
      else clearInterval(timer);
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [intervalMs]);
  return now;
}

/** Fila de lista (home-item): título hasta dos líneas, detalle y chevron. */
function HomeItem({ title, detail, end, onPress, last, label }: { title: string; detail?: ReactNode; end?: ReactNode; onPress: () => void; last?: boolean; label?: string }) {
  return <ListItem title={title} detail={detail} end={end} onPress={onPress} last={last} label={label} link chevron />;
}

function HomeResume({ docs, featured }: { docs: any[]; featured: boolean }) {
  const { draft, lastOpened } = useHomeResume();
  // Igual que la web: solo si el documento sigue en la lista y no está archivado.
  const opened = lastOpened ? docs.find(doc => doc?.id === lastOpened.id) : null;
  const resume = opened && !opened.archived ? opened : null;
  const personal = draft?.space === 'personal';
  return (
    <LibraryPanel featured={featured && !!(draft || resume)}>
      <SectionHeading icon={draft ? 'pencil' : 'book'} title="Para retomar" />
      {draft ? <FeatureRow action="Retomar" title={draft.title || 'Documento sin título'}
        detail={personal ? 'Borrador personal · solo en este dispositivo' : 'Borrador · solo en este dispositivo'}
        onPress={() => openDraft(personal ? 'personal' : 'channel')} />
        : resume ? <FeatureRow action="Retomar" title={resume.title || 'Sin título'}
          detail={docSpaceNote(resume) || 'Continuar lectura'} onPress={() => openDocument(resume.id, { resume: true })} />
        : <Text variant="title" heading={false} weight="regular" tone="muted">No hay borradores ni lecturas pendientes.</Text>}
      {draft && resume ? <View className="mt-3 border-t border-border pt-3">
        <HomeItem title={resume.title || 'Sin título'} last
          detail={'Continuar lectura' + (isPersonalDoc(resume) ? ' · ' + docSpaceNote(resume) : '')}
          onPress={() => openDocument(resume.id, { resume: true })} />
      </View> : null}
    </LibraryPanel>
  );
}

function DueChip({ card, today, doneId }: { card: HomeCard; today: string; doneId: string | null }) {
  if (!card.dueDate) return null;
  const state = card.columnId === doneId ? 'neutral' : card.dueDate < today ? 'overdue' : card.dueDate === today ? 'today' : 'neutral';
  const label = formatDueDate(card.dueDate, today);
  return (
    <Text
      variant="caption"
      weight="medium"
      tone={state === 'overdue' ? 'destructive' : state === 'today' ? 'default' : 'muted'}
      accessibilityLabel={state === 'overdue' ? `Vencida: ${label}` : `Vence: ${label}`}
      className="text-xs"
    >
      {label}
    </Text>
  );
}

function Notice({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" className="my-4 flex-row flex-wrap items-center gap-3 rounded-2xl border border-border p-4">
      <Text variant="small" className="min-w-48 flex-1">{children}</Text>
      {action}
    </View>
  );
}

const HomeTasks = memo(function HomeTasks({ cards, columns, state, today, onRetry }: {
  cards: HomeCard[];
  columns: HomeColumn[];
  state: { loaded: boolean; error: number | null };
  today: string;
  onRetry: () => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);
  const userId = channelStore.getState().session?.user?.id ?? null;
  const doneId = columns.find(column => column.isDone)?.id ?? null;
  const open = cards.filter(card => card.columnId !== doneId);
  // Con sesión, solo lo tuyo; sin sesión, lo abierto del canal.
  const candidates = userId ? open.filter(card => card.assignee?.id === userId) : open;
  const { groups, total } = groupTasksByUrgency(candidates, today) as {
    groups: { id: string; label: string; total: number; cards: HomeCard[] }[];
    total: number;
  };
  const columnName = (id: string) => columns.find(column => column.id === id)?.name || '';
  const shown = groups.reduce((sum, group) => sum + group.cards.length, 0);
  const retry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };
  const error = state.error;

  return (
    <LibraryPanel>
      <SectionHeading
        icon="board"
        title={userId ? 'Tus tareas' : 'Tareas abiertas'}
        count={total}
        action={<SectionLink label="Abrir tablero" onPress={() => openTab('tasks')} />}
      />
      {error !== null ? (
        <Notice
          action={error === 401
            ? <Button variant="secondary" size="sm" onPress={() => router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } })}>Volver a entrar</Button>
            : <Button variant="secondary" size="sm" disabled={retrying} onPress={() => void retry()}>{retrying ? 'Cargando…' : 'Reintentar'}</Button>}
        >
          {error === 401 ? 'Tu sesión venció. Vuelve a entrar para ver tus tareas.'
            : error === 403 ? 'Ya no tienes acceso a las tareas de este canal.'
              : state.loaded ? 'No pudimos actualizar las tareas. Estás viendo la última copia de este dispositivo.'
                : 'No pudimos cargar las tareas. Revisa tu conexión e inténtalo de nuevo.'}
        </Notice>
      ) : null}
      {groups.length ? groups.map((group, groupIndex) => (
        <View key={group.id} className={cn(groupIndex > 0 && 'mt-3 border-t border-border pt-3')}>
          <GroupHeading title={group.label} count={group.total} overdue={group.id === 'overdue'} />
          {group.cards.map((card, index) => (
            <HomeItem
              key={card.id}
              title={card.title}
              detail={`#${card.number} · ${columnName(card.columnId)}`}
              end={<DueChip card={card} today={today} doneId={doneId} />}
              last={index === group.cards.length - 1}
              onPress={() => openTask(card.id)}
            />
          ))}
        </View>
      )) : !state.loaded && error === null ? (
        <ListSkeleton rows={2} />
      ) : error === null ? (
        <Text tone="muted" style={{ fontSize: 16, lineHeight: 24 }}>
          {userId && open.length
            ? `No tienes tareas asignadas. Hay ${open.length === 1 ? '1 tarea abierta' : `${open.length} tareas abiertas`} en el canal.`
            : cards.length ? 'Todas las tareas están hechas.'
              : 'Todavía no hay tareas. Crea la primera aquí o con /tarea en Discord.'}
        </Text>
      ) : null}
      {total > shown && <SectionLink label={'Ver las ' + total + ' en Tareas'} onPress={() => openTab('tasks')} />}
    </LibraryPanel>
  );
});

const HomeDocs = memo(function HomeDocs({ docs, unavailable }: { docs: any[]; unavailable: boolean }) {
  const tokens = useTokens();
  const recent = recentDocuments(docs, 5) as any[];
  const personalCount = docs.filter(isPersonalDoc).length;
  return (
    <LibraryPanel>
      <SectionHeading icon="document" title="Documentos recientes" action={
        <View className="flex-row flex-wrap gap-x-3">
          <SectionLink label="Del canal" accessibilityLabel="Documentos del canal" onPress={() => openDocsLibrary('channel')} />
          <SectionLink label={'Personal' + (personalCount ? ' (' + personalCount + ')' : '')} onPress={() => openDocsLibrary('personal')} />
        </View>
      } />
      {recent.length ? recent.map((doc, index) => {
        const SpaceIcon = isSharedWithMe(doc) ? UsersRound : isPersonalDoc(doc) ? Lock : null;
        const note = isPersonalDoc(doc) ? docSpaceNote(doc) : 'Canal';
        const updated = Date.parse(doc.updatedAt);
        const when = Number.isFinite(updated) ? shortDateFormat.format(updated) : null;
        return (
          <HomeItem
            key={doc.id}
            title={doc.title || 'Sin título'}
            label={[doc.title || 'Sin título', note, when].filter(Boolean).join(', ')}
            detail={(
              <View className="flex-row items-center gap-1">
                {SpaceIcon ? <Icon as={SpaceIcon} size={12} color={tokens.mutedForeground} /> : null}
                <Text variant="caption" tone="muted" className="shrink">{note}</Text>
              </View>
            )}
            end={when}
            last={index === recent.length - 1}
            onPress={() => openDocument(doc.id)}
          />
        );
      }) : !unavailable ? <Text tone="muted" style={{ fontSize: 16, lineHeight: 24 }}>Todavía no hay documentos en este espacio.</Text> : null}
    </LibraryPanel>
  );
});

function HomeMeetings({ meetings, now, focus, unavailable }: { meetings: any[]; now: number; focus: any; unavailable: boolean }) {
  const live = focus?.eventStatus === 'in_progress' || focus?.eventStatus === 'live';
  const { upcoming, past } = meetingList(meetings, now, { exclude: focus ? meetingId(focus) : null, limit: focus ? 2 : 3 }) as { upcoming: any[]; past: any[] };
  const rows = (list: any[]) => list.map((meeting, index) => {
    const closed = meeting.eventStatus === 'finished' || meeting.eventStatus === 'completed';
    return (
      <HomeItem
        key={meetingId(meeting)}
        title={meeting.title || 'Reunión sin título'}
        detail={closed ? eventStatusLabel(meeting.eventStatus) : undefined}
        end={meetingWhen(meeting, now)}
        last={index === list.length - 1}
        onPress={() => openMeeting(meetingId(meeting))}
      />
    );
  });
  return (
    <LibraryPanel featured={!!focus}>
      <SectionHeading icon="calendar" title={live ? 'Reunión en curso' : focus ? 'Próxima reunión' : 'Reuniones'}
        action={<SectionLink label="Ver reuniones" onPress={() => openTab('meetings')} />} />
      {focus ? <View>
        <FeatureRow title={focus.title || 'Reunión sin título'} detail={meetingWhen(focus, now)}
          action={live ? 'Entrar a la reunión' : 'Ver agenda'} onPress={() => openMeeting(meetingId(focus))} />
      </View> : null}
      {upcoming.length > 0 ? (
        <View className={cn(focus && 'mt-3 border-t border-border pt-3')}>
          <GroupHeading title={focus ? 'Otras próximas' : 'Próximas'} />
          {rows(upcoming)}
        </View>
      ) : null}
      {past.length > 0 ? (
        <View className={cn((focus || upcoming.length > 0) && 'mt-3 border-t border-border pt-3')}>
          <GroupHeading title="Recientes" />
          {rows(past)}
        </View>
      ) : null}
      {!focus && !upcoming.length && !past.length && !unavailable ? (
        <Text tone="muted" style={{ fontSize: 16, lineHeight: 24 }}>Todavía no hay reuniones.</Text>
      ) : null}
    </LibraryPanel>
  );
}

function CreateMenu() {
  return (
    <ToolbarMenu label="Crear" create items={[
      { label: 'Documento del canal', icon: 'doc', onSelect: () => newDocument('channel') },
      { label: 'Documento personal', icon: 'lock', onSelect: () => newDocument('personal') },
      { label: 'Reunión', icon: 'calendar', onSelect: newMeeting },
      { label: 'Tarea', icon: 'plus.rectangle', onSelect: () => { requestKanbanQuickAdd(); openTab('tasks'); } },
    ]} />
  );
}

export function HomeScreen() {
  const { context } = useChannelState(channelStore);
  const tokens = useTokens();
  const now = useNow();
  const status = useHomeStatus();
  const { channelName: channel, guildName: guild } = useWorkspace();
  const { data, tasks, loading, reload, reloadTasks } = useHomeData();
  const [refreshing, setRefreshing] = useState(false);
  useLaunchReady(!loading && status.context !== 'loading' && (tasks.loaded || tasks.error !== null));
  const today = todayIso(context?.timeZone);
  // El encabezado identifica el servidor. Aquí se muestra el canal actual.
  const placeLabel = channel ? '#' + channel + ' en ' + (guild || 'Discord') : guild ? 'Un canal de ' + guild : 'Este canal de Discord';
  const errors = (Object.entries(status) as [HomePart, string][]).filter(([, value]) => value === 'error').map(([key]) => HOME_PART_LABELS[key]);
  const focus = focusMeeting(data.meetings, now);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([reload(), status.context === 'error' ? loadChannelContext() : null]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: layout.hubContentInset }}
      refreshControl={<RefreshControl tintColor={tokens.mutedForeground} refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Animated.View entering={libraryContentEnter} style={{ gap: 16, width: '100%', maxWidth: 1088, alignSelf: 'center' }}>
        <View className="mb-2 flex-row items-end gap-3 pt-3">
          <View className="min-w-0 flex-1 gap-1">
            <ModuleTitle variant="display">Hoy</ModuleTitle>
            <Text weight="medium" style={{ fontSize: 16, lineHeight: 24 }}>{longDate(now)}</Text>
            <Text variant="caption" tone="muted">{placeLabel}</Text>
          </View>
          <CreateMenu />
        </View>

        {errors.length > 0 ? (
          <Notice action={<Button variant="secondary" size="sm" onPress={() => void refresh()}>Volver a cargar</Button>}>
            No pudimos cargar {errors.join(' ni ')}. Vuelve a cargar para ver los datos actualizados.
          </Notice>
        ) : null}

        {loading && !data.meetings.length && !data.docs.length && !tasks.loaded ? <LoadingSkeleton variant="home" rows={3} /> : (
          <>
            <HomeMeetings meetings={data.meetings} now={now} focus={focus} unavailable={status.planner === 'error'} />
            <HomeResume featured={!focus} docs={data.docs} />
            <HomeTasks cards={data.cards} columns={data.columns} state={tasks} today={today} onRetry={reloadTasks} />
            <HomeDocs docs={data.docs} unavailable={status.docs === 'error'} />
            <LibraryPanel>
              <SectionHeading icon="voice" title="Notas de voz" action={<SectionLink label="Abrir notas de voz" onPress={() => openTab('voice')} />} />
              <HomeVoice />
            </LibraryPanel>
          </>
        )}
      </Animated.View>
    </ScrollView>
  );
}
