import {displayMeetingTime} from './date-utils.js';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SearchField } from '@/components/search-field.jsx';
import { ListItem, ListItemDate } from '@/components/list-item.jsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
} from '@/components/ui/dropdown-menu';
import {
  FileText,
  Clock,
  List,
  Calendar,
  Mic,
  ChevronRight,
  Archive,
  MoreVertical,
  RotateCcw,
  Plus,
} from '@keyline-icons/react';
import { CheckCircle2 } from '@keyline-icons/react/shadcn';
import { DeleteIcon as TrashIcon } from '@/components/ui/animated-icons';
import { SESSION_STATUS, getPointCounts } from './session-runner.js';
import { getPlannedSchedule } from './time-engine.js';
import { getHomeTopSection } from './planner-store.js';
import { MemberAvatar, getAllDiscordEntities } from './PlannerMemberPicker.jsx';
import { ToggleGroupItem } from '@/components/ui/toggle-group';
import { MeetingOptions } from './MeetingOptions.jsx';
import {LoadingSkeleton} from '../loading/LoadingSkeleton.jsx';
import {
  eventStatusLabel,
  facilitatorsText,
  formatAgreementsCountLabel,
  formatMeetingDuration,
  formatRecordingsCountLabel,
  formatTopicsCountLabel,
  liveStatusLabel,
} from './copy-tokens.js';


const PlannerCalendar = lazy(() => import('./PlannerCalendar.jsx'));

function MeetingPages({page, switched, children}) {
  return (
    <div className="t-page-slide meeting-pages" data-page={page} data-switched={switched}>
      <div className="t-page" data-page-id={page} key={page}>{children}</div>
    </div>
  );
}

function parseMentions(mentionsStr = '') {
  if (!mentionsStr) return [];
  const matches = mentionsStr.match(/@[^@\n\r\t,]+/g);
  if (matches && matches.length > 0) return matches.map((m) => m.trim()).filter(Boolean);
  return mentionsStr.split(/\s+/).map((m) => m.trim()).filter(Boolean);
}

function formatShortDate(isoDate) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  try {
    const value = new Intl.DateTimeFormat('es-CL', { weekday: 'short', day: 'numeric', month: 'short' })
      .format(new Date(year, month - 1, day));
    return value.charAt(0).toUpperCase() + value.slice(1);
  } catch {
    return isoDate;
  }
}

function MeetingRowMenu({title, onArchive, onRestore, onDelete}) {
  const archived = Boolean(onRestore || onDelete);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button variant="ghost" size="icon-sm" aria-label={`Opciones de la reunión ${archived ? 'archivada ' : ''}${title}`}>
          <MoreVertical aria-hidden="true" />
        </Button>
      } />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          {onArchive && <DropdownMenuItem onClick={onArchive}>
            <Archive aria-hidden="true" /> Archivar reunión
          </DropdownMenuItem>}
          {onRestore && <DropdownMenuItem onClick={onRestore}>
            <RotateCcw aria-hidden="true" /> Restaurar reunión
          </DropdownMenuItem>}
          {onDelete && <DropdownMenuItem onClick={onDelete} variant="destructive">
            <TrashIcon aria-hidden="true" /> Eliminar reunión
          </DropdownMenuItem>}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PlannerHomeView({
  upcomingBanner,
  plannerState,
  sessionState,
  onViewAgenda,
  onNewCleanSession,
  onDeleteSession,
  events = [],
  history,
  calendar, setCalendar, onCalendarSave, hasPendingEdit,
  selectedEventId = null,
  onSelectEvent,
  onRestoreSession,
  onPermanentDeleteSession,
}) {
  const {tab: eventsTab, setTab: setEventsTab, visible} = history;
  const archived = eventsTab === 'archived';
  const listRef = useRef(null);
  const [switchedView, setSwitchedView] = useState(false);
  const [draft, setDraft] = useState(null);
  // A second click can open another meeting while the previous dialog exits.
  const edit = fields => {
    if (!onNewCleanSession) {
      if (fields.meeting) onSelectEvent?.(fields.meeting.row);
      return;
    }
    setDraft({...fields, key: crypto.randomUUID()});
  };
  const page = calendar.open ? '2' : '1';
  const moveFocusAfter = useRef(null);
  const fetchPage = (event) => {
    moveFocusAfter.current = {count: visible.length, button: event.currentTarget, tab: eventsTab, query: history.query};
    history.loadMore();
  };
  useEffect(() => {
    const mark = moveFocusAfter.current;
    if (!mark || history.busy) return;
    moveFocusAfter.current = null;
    if (mark.tab === eventsTab && mark.query === history.query && visible.length > mark.count &&
        (document.activeElement === mark.button || document.activeElement === document.body)) {
      listRef.current?.querySelectorAll('.doc-row-main')[mark.count]?.focus();
    }
  }, [eventsTab, history.query, history.busy, visible.length]);
  const {
    title = 'Reunión sin título',
    description = '',
    date = '',
    startTime = '10:00',
    host = '',
    mentions = '',
  } = plannerState || {};

  const status = sessionState?.status || SESSION_STATUS.IDLE;
  const isRunning = status === SESSION_STATUS.RUNNING;
  const isPaused = status === SESSION_STATUS.PAUSED;
  const isInterrupted = status === SESSION_STATUS.INTERRUPTED;
  const isCompleted = status === SESSION_STATUS.COMPLETED;
  const isLive = isRunning || isPaused;

  const topSection = getHomeTopSection({plannerState, sessionStatus: status, events});
  let historyMessage = history.error;
  if (!historyMessage && history.busy) historyMessage = 'Cargando reuniones…';
  if (!historyMessage && !visible.length) {
    if (history.query) historyMessage = eventsTab === 'active'
      ? `Ninguna reunión coincide con «${history.query}».`
      : `Ninguna reunión archivada coincide con «${history.query}».`;
    else historyMessage = eventsTab === 'active' ? 'Todavía no hay reuniones activas. Crea una con «Nueva reunión».' : 'No hay reuniones archivadas.';
  }
  if (!historyMessage && history.query) {
    historyMessage = `${visible.length} ${visible.length === 1 ? 'reunión encontrada' : 'reuniones encontradas'}${history.next ? ' en estas páginas' : ''}.`;
  }

  const schedule = getPlannedSchedule(plannerState || {}, sessionState);
  const totalMinutes = schedule.plannedMinutes;
  const estimatedEnd = isLive ? schedule.estimatedEnd : schedule.plannedEnd;
  const formattedDate = formatShortDate(date);

  const participantsList = parseMentions(mentions);
  const { members } = getAllDiscordEntities();

  const agreements = sessionState?.decisions || [];
  const recordings = sessionState?.recordings || [];
  // Temas tratados come from the meeting run (live state), not from the agenda.
  const pointCounts = getPointCounts(plannerState, sessionState);

  const statusBadgeVariant = isRunning ? 'default' : isInterrupted ? 'destructive' : (isPaused || isCompleted) ? 'secondary' : 'outline';

  return (
    <section className="library meetings-library" aria-labelledby="meetings-heading">
      <div className="library-inner">
        <header className="meetings-page-header">
          <h1 id="meetings-heading">Reuniones</h1>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
            <MeetingOptions segmented aria-label="Vista de reuniones" value={calendar.open ? 'calendar' : 'list'}
              onChange={view => {
                setSwitchedView(true);
                setDraft(null);
                setCalendar(previous => ({...previous, open: view === 'calendar'}));
              }}>
              <ToggleGroupItem value="list"><List data-icon="inline-start" aria-hidden="true" />Lista</ToggleGroupItem>
              <ToggleGroupItem value="calendar"><Calendar data-icon="inline-start" aria-hidden="true" />Calendario</ToggleGroupItem>
            </MeetingOptions>
            {onNewCleanSession && <Button size="lg" className="max-sm:size-11 max-sm:p-0 max-sm:has-data-[icon=inline-start]:pl-0"
              onClick={() => calendar.open ? edit({}) : onNewCleanSession()} aria-label="Nueva reunión">
              <Plus data-icon="inline-start" aria-hidden="true" /> <span className="max-sm:sr-only">Nueva reunión</span>
            </Button>}
          </div>
        </header>
        {upcomingBanner}
        <MeetingPages page={page} switched={switchedView}>
        {calendar.open ? (
          <Suspense fallback={<LoadingSkeleton variant="library-rows" label="Cargando calendario…" />}>
            <PlannerCalendar navigation={calendar} setNavigation={setCalendar}
              draft={draft} edit={edit} close={() => setDraft(current => current === draft ? null : current)}
              history={history} events={events} onOpen={onSelectEvent} onSave={onCalendarSave}
              hasPendingEdit={hasPendingEdit} activeId={plannerState?.id} activeStatus={status} />
          </Suspense>
        ) : <>

        {/* ── Reunión actual / Empty state ─────────────────────────────────────── */}
        {topSection === 'empty' && !history.remote && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Calendar aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>Todavía no hay reuniones</EmptyTitle>
              <EmptyDescription>Crea una reunión para preparar la agenda y registrar acuerdos.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {topSection === 'current' && !history.denied && history.activeCount !== null && (
          <section className="flex flex-col gap-2">
            <Card className={cn(
              'relative hover:border-primary has-[.home-card-open:focus-visible]:outline-2 has-[.home-card-open:focus-visible]:outline-ring',
              isLive && 'border-primary/60 ring-1 ring-primary/20'
            )}>
              {/* Whole-card hit area: a real button, so the ⋮ menu is not nested inside another button. */}
              <button
                type="button"
                onClick={onViewAgenda}
                aria-label={`Abrir la reunión ${title}`}
                className="home-card-open absolute inset-0 rounded-2xl cursor-pointer focus-visible:outline-none"
              />

              <CardHeader className="gap-2 px-0">
                <div className="pointer-events-none col-span-full flex flex-wrap items-center gap-2">
                  {formattedDate && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Calendar size={12} aria-hidden="true" />
                      {formattedDate}
                    </span>
                  )}
                  {startTime && totalMinutes > 0 && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Clock size={12} aria-hidden="true" />
                      {displayMeetingTime(plannerState, {endTime: estimatedEnd})} · {formatMeetingDuration(totalMinutes)}
                    </span>
                  )}
                  <Badge variant={statusBadgeVariant} className="ml-auto">{liveStatusLabel(status)}</Badge>
                </div>
                <CardTitle className="pointer-events-none col-start-1 min-w-0 wrap-anywhere">
                  <h2>{title}</h2>
                </CardTitle>
                {description && <CardDescription className="pointer-events-none col-start-1 line-clamp-2 wrap-anywhere">
                  {description}
                </CardDescription>}
                {onDeleteSession && (
                  <CardAction className="meeting-card-actions relative row-start-2">
                    <MeetingRowMenu title={title} onArchive={() => onDeleteSession(plannerState, 'archive')} />
                  </CardAction>
                )}
              </CardHeader>

              {/* Participantes */}
              {(participantsList.length > 0 || host) && (
                <CardContent className="pointer-events-none flex flex-wrap items-center gap-1.5 px-0">
                  {participantsList.length > 0 && (
                    <div className="flex items-center [&>*+*]:-ml-1.5">
                      {participantsList.slice(0, 6).map((tag) => {
                        const matched = members.find(
                          (m) => m.globalName.toLowerCase() === tag.toLowerCase().replace(/^@/, '') ||
                            m.tag.toLowerCase() === tag.toLowerCase() ||
                            `@${m.globalName.toLowerCase()}` === tag.toLowerCase()
                        );
                        const name = matched?.globalName || tag.replace(/^@/, '');
                        return (
                          <MemberAvatar key={tag} name={name} member={matched || null} stacked />
                        );
                      })}
                    </div>
                  )}
                  {participantsList.length > 6 && (
                    <span className="text-xs text-muted-foreground font-medium">+{participantsList.length - 6}</span>
                  )}
                  {host && <span className="text-xs text-muted-foreground">{facilitatorsText(host, ': ')}</span>}
                </CardContent>
              )}

              {/* Métricas en vivo / al terminar */}
              {(isLive || isCompleted || isInterrupted) && (pointCounts.total > 0 || agreements.length > 0 || recordings.length > 0) && (
                <CardFooter className="pointer-events-none flex-wrap gap-3 px-0">
                  <Separator />
                  {pointCounts.total > 0 && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <CheckCircle2 className="size-3.5 text-primary shrink-0" />
                      <strong className="text-foreground">{pointCounts.done}</strong> de {formatTopicsCountLabel(pointCounts.total)} tratados
                    </span>
                  )}
                  {agreements.length > 0 && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <FileText className="size-3.5 text-primary shrink-0" />
                      <strong className="text-foreground">{formatAgreementsCountLabel(agreements.length)}</strong>
                    </span>
                  )}
                  {recordings.length > 0 && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Mic className="size-3.5 text-primary shrink-0" />
                      <strong className="text-foreground">{formatRecordingsCountLabel(recordings.length)}</strong>
                    </span>
                  )}
                </CardFooter>
              )}
            </Card>
          </section>
        )}

        {/* ── Lista de reuniones del canal ─────────────────────────────────── */}
        {(history.remote || events.length > 0 || Number(history.archivedCount) > 0) && (
          <section className="meetings-panel" aria-label="Historial de reuniones" ref={listRef}>
            <div className="docs-list-heading">
              <MeetingOptions segmented aria-label="Mostrar reuniones" value={eventsTab} onChange={setEventsTab}>
                <ToggleGroupItem value="active">
                  Reuniones{history.activeCount !== null && ` (${history.activeCount})`}
                </ToggleGroupItem>
                <ToggleGroupItem value="archived">
                  Archivadas{history.archivedCount !== null && ` (${history.archivedCount})`}
                </ToggleGroupItem>
              </MeetingOptions>
              <SearchField className="docs-search" label="Buscar reuniones por título"
                placeholder="Buscar por título" maxLength={100} value={history.input}
                onValueChange={history.setInput} />
            </div>

            {visible.length > 0 && (
              <ul className="docs-list" role="list" key={eventsTab}>
                {visible.map(event => {
                  const selected = !archived && selectedEventId === event.eventId;
                  const hasLiveStatus = selected && status !== SESSION_STATUS.IDLE;
                  const eventStatus = archived ? 'Archivada' : hasLiveStatus ? liveStatusLabel(status) : eventStatusLabel(event.eventStatus);
                  const completed = hasLiveStatus ? isCompleted : event.eventStatus === 'completed';
                  const canManage = archived ? onRestoreSession || onPermanentDeleteSession : onDeleteSession;
                  const blocks = event.blocks?.length || 0;
                  const eventMinutes = getPlannedSchedule(event).plannedMinutes;
                  const detail = [
                    eventStatus,
                    !archived && displayMeetingTime(event),
                    `${blocks} ${blocks === 1 ? 'bloque' : 'bloques'}`,
                    formatMeetingDuration(eventMinutes),
                  ].filter(Boolean).join(' · ');
                  return (
                    <ListItem key={event.eventId || event.id}
                      className={cn('doc-row meeting-row', selected && 'event-row-selected')}
                      contentClassName="doc-row-main"
                      onClick={() => onSelectEvent?.(event)}
                      label={`Abrir la reunión ${archived ? 'archivada ' : ''}${event.title}`}
                      icon={archived ? <Archive size={18} /> : completed ? <CheckCircle2 size={18} className="text-primary" /> : <Calendar size={18} />}
                      title={event.title}
                      detail={detail}
                      endClassName="meeting-row-end"
                      end={<><ListItemDate date={event.date} fallback="Fecha por confirmar" />{!canManage && <ChevronRight size={18} aria-hidden="true" />}</>}
                      actions={canManage && <MeetingRowMenu
                        title={event.title}
                        onArchive={!archived && onDeleteSession ? () => onDeleteSession(event, 'archive') : undefined}
                        onRestore={archived && onRestoreSession ? () => onRestoreSession(event) : undefined}
                        onDelete={archived && onPermanentDeleteSession ? () => onPermanentDeleteSession(event) : undefined}
                      />}
                    />
                  );
                })}
              </ul>
            )}
            {history.busy && !history.error && !visible.length ? (
              <LoadingSkeleton variant="library-rows" label="Cargando reuniones…" />
            ) : (
              historyMessage && <div role="status" className={history.busy && !history.error ? 'sr-only' : 'mt-2 text-sm text-muted-foreground wrap-anywhere'}>{historyMessage}</div>
            )}
            {(history.next || history.error) && (
              <Button type="button" variant="secondary" className="mt-2 w-full sm:w-auto" disabled={history.busy} onClick={fetchPage}>
                {history.error ? 'Reintentar' : 'Cargar más reuniones'}
              </Button>
            )}
          </section>
        )}
        </>}
        </MeetingPages>
      </div>
    </section>
  );
}
