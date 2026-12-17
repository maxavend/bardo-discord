// Inicio de Reuniones (PlannerHomeView): reunión actual, lista del canal con
// Reuniones / Archivadas, búsqueda por título y páginas. EQUIPO: planner.
import { Archive, Calendar, CheckCircle2, Clock, FileText, Mic } from 'lucide-react-native';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ModuleTitle } from '@/shell';
import { Badge, Button, Card, LibraryFilters, LibraryPanel, ListItem, ListSkeleton, listDate, DropdownMenu, MenuIcon, Icon, SearchField, ToolbarButton, Select, Text } from '@/ui';

import { usePlanner, eventIdOf } from '../planner-context';
import { findMemberByName, parseMentions } from '../people';
import {
  SESSION_STATUS,
  displayMeetingTime,
  eventStatusLabel,
  facilitatorsText,
  formatAgreementsCountLabel,
  formatMeetingDuration,
  formatRecordingsCountLabel,
  formatTopicsCountLabel,
  getHomeTopSection,
  getPlannedSchedule,
  getPointCounts,
  liveStatusLabel,
} from '../shared';
import { MemberAvatar } from './member-avatar';
import { currentTimeZone, todayIso } from '@/shell/time-zones';
import { PlannerCalendarView } from './calendar-view';
import type { CalendarDraft } from './calendar-sheet';
import type { Period } from '../calendar-days';
import { homeEnter } from './motion';

export function formatShortDate(isoDate?: string) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  try {
    const value = new Intl.DateTimeFormat('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(year, month - 1, day));
    return value.charAt(0).toUpperCase() + value.slice(1);
  } catch {
    return isoDate || '';
  }
}

function blocksLabel(count: number) {
  return `${count} ${count === 1 ? 'bloque' : 'bloques'}`;
}

export function historyMessage(history: { error: string | null | undefined; busy: boolean; visible: unknown[]; query: string; next: string | null; tab: string }) {
  let message = history.error || '';
  if (!message && history.busy) message = 'Cargando reuniones…';
  if (!message && !history.visible.length) {
    if (history.query) message = history.tab === 'active' ? 'Ninguna reunión coincide con la búsqueda.' : 'Ninguna reunión archivada coincide con la búsqueda.';
    else message = history.tab === 'active' ? 'No hay reuniones activas en este canal. Crea una con «Nueva reunión».' : 'No hay reuniones archivadas.';
  }
  if (!message && history.query) {
    message = `${history.visible.length} ${history.visible.length === 1 ? 'reunión encontrada' : 'reuniones encontradas'}${history.next ? ' en estas páginas' : ''}.`;
  }
  return message;
}

function CurrentMeetingCard() {
  const planner = usePlanner();
  const { plannerState, sessionState } = planner;
  const status = sessionState?.status || SESSION_STATUS.IDLE;
  const isRunning = status === SESSION_STATUS.RUNNING;
  const isPaused = status === SESSION_STATUS.PAUSED;
  const isInterrupted = status === SESSION_STATUS.INTERRUPTED;
  const isCompleted = status === SESSION_STATUS.COMPLETED;
  const isLive = isRunning || isPaused;
  const { title = 'Reunión sin título', description = '', date = '', startTime = '10:00', host = '', mentions = '' } = plannerState || {};
  const schedule = getPlannedSchedule(plannerState || {}, sessionState);
  const totalMinutes = schedule.plannedMinutes;
  const estimatedEnd = isLive ? schedule.estimatedEnd : schedule.plannedEnd;
  const formattedDate = formatShortDate(date);
  const participants = parseMentions(mentions);
  const agreements = sessionState?.decisions || [];
  const recordings = sessionState?.recordings || [];
  const pointCounts = getPointCounts(plannerState, sessionState);
  const badgeVariant = isRunning ? 'default' : isInterrupted ? 'destructive' : isPaused || isCompleted ? 'secondary' : 'outline';
  const id = plannerState?.id;
  const event = planner.plannerEvents.find(item => eventIdOf(item) === id);
  const statusLabel = status === SESSION_STATUS.IDLE && event?.eventStatus
    ? eventStatusLabel(event.eventStatus)
    : liveStatusLabel(status);

  return (
    <LibraryPanel featured={isLive} gap={8}>
      <View className="-mr-2 -mt-2 flex-row items-center justify-between gap-2">
        <Badge className="self-center" variant={badgeVariant}>{statusLabel}</Badge>
        <DropdownMenu
          accessibilityLabel={`Opciones de la reunión ${title}`}
          trigger={<MenuIcon />}
          items={[{ label: 'Archivar reunión', icon: 'archivebox', onSelect: () => planner.handleDeleteSessionPrompt(plannerState, 'archive') }]}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Abrir la reunión ${title}`}
        onPress={() => id && planner.handleTabChange('agenda')}
        className="gap-3"
      >
        <View className="flex-row flex-wrap items-center gap-2">
          {formattedDate ? (
            <View className="flex-row items-center gap-1">
              <Icon as={Calendar} size={12} color="mutedForeground" />
              <Text variant="caption" tone="muted">{formattedDate}</Text>
            </View>
          ) : null}
          {startTime && totalMinutes > 0 ? (
            <View className="flex-row items-center gap-1">
              <Icon as={Clock} size={12} color="mutedForeground" />
              <Text variant="caption" tone="muted">{displayMeetingTime(plannerState, { endTime: estimatedEnd })} · {formatMeetingDuration(totalMinutes)}</Text>
            </View>
          ) : null}
        </View>
        <View className="flex-row items-start gap-2">
          <View className="min-w-0 flex-1">
            <Text heading weight="bold" variant="heading">{title}</Text>
            {description ? <Text variant="caption" tone="muted" numberOfLines={2} className="mt-0.5">{description}</Text> : null}
          </View>
        </View>
        {participants.length > 0 || host ? (
          <View className="flex-row flex-wrap items-center gap-1.5">
            {participants.length > 0 ? (
              <View className="flex-row items-center">
                {participants.slice(0, 6).map((tag, index) => {
                  const match = findMemberByName(tag.replace(/^@/, ''));
                  return <MemberAvatar key={tag} name={match?.globalName || tag.replace(/^@/, '')} member={match} stacked index={index} />;
                })}
              </View>
            ) : null}
            {participants.length > 6 ? <Text variant="caption" weight="medium" tone="muted">+{participants.length - 6}</Text> : null}
            {host ? <Text variant="caption" tone="muted">{facilitatorsText(host, ': ')}</Text> : null}
          </View>
        ) : null}
        {(isLive || isCompleted || isInterrupted) && (pointCounts.total > 0 || agreements.length > 0 || recordings.length > 0) ? (
          <View className="flex-row flex-wrap items-center gap-3 border-t border-border-50 pt-2">
            {pointCounts.total > 0 ? (
              <View className="flex-row items-center gap-1">
                <Icon as={CheckCircle2} size={14} color="primary" />
                <Text variant="caption" tone="muted"><Text variant="caption" weight="bold">{pointCounts.done}</Text> de {formatTopicsCountLabel(pointCounts.total)} tratados</Text>
              </View>
            ) : null}
            {agreements.length > 0 ? (
              <View className="flex-row items-center gap-1">
                <Icon as={FileText} size={14} color="primary" />
                <Text variant="caption" weight="bold">{formatAgreementsCountLabel(agreements.length)}</Text>
              </View>
            ) : null}
            {recordings.length > 0 ? (
              <View className="flex-row items-center gap-1">
                <Icon as={Mic} size={14} color="primary" />
                <Text variant="caption" weight="bold">{formatRecordingsCountLabel(recordings.length)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </Pressable>
    </LibraryPanel>
  );
}

function MeetingRow({ event, archived, last }: { last: boolean; event: any; archived: boolean }) {
  const planner = usePlanner();
  const status = planner.sessionState?.status || SESSION_STATUS.IDLE;
  const id = eventIdOf(event);
  const minutes = getPlannedSchedule(event).plannedMinutes;
  const date = listDate(event.date, 'Fecha por confirmar');
  const blocks = event.blocks?.length || 0;
  const isSelected = !archived && planner.selectedEventId === id;
  const hasLiveStatus = isSelected && status !== SESSION_STATUS.IDLE;
  const statusText = hasLiveStatus ? liveStatusLabel(status) : eventStatusLabel(event.eventStatus);
  const completed = hasLiveStatus ? status === SESSION_STATUS.COMPLETED : event.eventStatus === 'completed';
  const subtitle = [archived ? 'Archivada' : displayMeetingTime(event), !archived && statusText,
    blocksLabel(blocks), formatMeetingDuration(minutes)].filter(Boolean).join(' · ');
  const title = event.title || 'Reunión sin título';
  return (
    <ListItem last={last} title={title} detail={subtitle} end={date} selected={isSelected} accent={completed && !archived}
      icon={archived ? Archive : completed ? CheckCircle2 : Calendar}
      label={[title, date, subtitle].join(', ')} onPress={() => id && void planner.handleSelectEvent(event)}
      actions={<DropdownMenu
        accessibilityLabel={archived ? `Opciones de la reunión archivada ${event.title}` : `Opciones de la reunión ${event.title}`}
        trigger={<MenuIcon />}
        items={archived
          ? [
            { label: 'Restaurar reunión', icon: 'arrow.uturn.backward', onSelect: () => void planner.handleRestoreSession(event) },
            { label: 'Eliminar reunión', icon: 'trash', destructive: true, onSelect: () => planner.handleDeleteSessionPrompt(event, 'permanent-delete') },
          ]
          : [{ label: 'Archivar reunión', icon: 'archivebox', onSelect: () => planner.handleDeleteSessionPrompt(event, 'archive') }]}
      />} />
  );
}

export function PlannerHomeView({ refreshKey }: { refreshKey: number }) {
  const [view, setView] = useState('list');
  const [zone, changeZone] = useState(currentTimeZone());
  const [date, select] = useState(() => todayIso(zone));
  const [period, changePeriod] = useState<Period>('month');
  const [draft, setDraft] = useState<CalendarDraft | null>(null);
  const planner = usePlanner();
  const { history, plannerState, sessionState, plannerEvents } = planner;
  const status = sessionState?.status || SESSION_STATUS.IDLE;
  const topSection = getHomeTopSection({ plannerState, sessionStatus: status, events: plannerEvents });
  const message = historyMessage(history);
  const showList = history.remote || plannerEvents.length > 0 || Number(String(history.archivedCount || '0').replace('+', '')) > 0;

  return (
    <Animated.View entering={homeEnter} className="gap-4 pb-12">
      <View className="flex-row items-center justify-between gap-3">
        <ModuleTitle variant="display">Reuniones</ModuleTitle>
        <ToolbarButton label="Nueva reunión" onPress={() => {
          if (view === 'calendar') setDraft({ date, key: randomUUID() });
          else void planner.handleCleanSession();
        }} />
      </View>
      <Select variant="segmented" accessibilityLabel="Vista de reuniones" value={view} onValueChange={setView}
        options={[{ value: 'list', label: 'Lista' }, { value: 'calendar', label: 'Calendario' }]} />
      {view === 'calendar' ? (
        <PlannerCalendarView date={date} select={select} period={period} changePeriod={changePeriod}
          zone={zone} changeZone={changeZone} draft={draft} setDraft={setDraft} refreshKey={refreshKey} />
      ) : (
        <>
          {topSection === 'empty' && !history.remote ? (
            <Card className="items-center gap-3 rounded-2xl border-border-60 p-5">
              <View className="size-10 items-center justify-center rounded-xl border border-border-60 bg-muted">
                <Icon as={Calendar} size={18} color="mutedForeground" />
              </View>
              <Text weight="semibold">Todavía no hay reuniones</Text>
              <Text tone="muted" className="text-center">Crea una reunión para preparar la agenda y registrar acuerdos.</Text>
            </Card>
          ) : null}

          {topSection === 'current' && !history.denied && history.activeCount !== null ? <CurrentMeetingCard /> : null}

          {showList ? (
            <View>
              <LibraryFilters>
                <Select
                  variant="segmented"
                  accessibilityLabel="Mostrar reuniones"
                  value={history.tab}
                  onValueChange={value => history.setTab(value as 'active' | 'archived')}
                  options={[
                    { value: 'active', label: `Reuniones${history.activeCount !== null ? ` (${history.activeCount})` : ''}` },
                    { value: 'archived', label: `Archivadas${history.archivedCount !== null ? ` (${history.archivedCount})` : ''}` },
                  ]}
                />
                <SearchField
                  accessibilityLabel="Buscar reuniones por título"
                  placeholder="Buscar por título"
                  maxLength={100}
                  value={history.input}
                  onChangeText={history.setInput}
                />
              </LibraryFilters>
              <LibraryPanel gap={12}>
                {history.visible.length > 0 ? (
                  <View key={history.tab}>
                    {history.visible.map((event, index) => (
                      <MeetingRow last={index === history.visible.length - 1} key={eventIdOf(event) || event.id} event={event} archived={history.tab === 'archived'} />
                    ))}
                  </View>
                ) : null}
                {history.busy && !history.error && !history.visible.length ? (
                  <ListSkeleton rows={3} label="Cargando reuniones…" />
                ) : message ? (
                  <Text accessibilityLiveRegion="polite" tone="muted">{message}</Text>
                ) : null}
                {history.next || history.error ? (
                  <Button variant="secondary" className="mt-2" disabled={history.busy} onPress={history.loadMore}>
                    {history.error ? 'Reintentar' : 'Cargar más reuniones'}
                  </Button>
                ) : null}
              </LibraryPanel>
            </View>
          ) : null}
        </>
      )}
    </Animated.View>
  );
}
