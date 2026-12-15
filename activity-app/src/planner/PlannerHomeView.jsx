import {displayMeetingTime} from './date-utils.js';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { SearchField } from '@/components/search-field.jsx';
import { ListItem, ListItemDate } from '@/components/list-item.jsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Card } from '@/components/ui/card';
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
import { SegmentIndicator } from '@/components/ui/segment-indicator';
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
  selectedEventId = null,
  onSelectEvent,
  onRestoreSession,
  onPermanentDeleteSession,
}) {
  const {tab: eventsTab, setTab: setEventsTab, visible} = history;
  const archived = eventsTab === 'archived';
  const listRef = useRef(null);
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
          <Button size="lg" onClick={onNewCleanSession} aria-label="Nueva reunión">
            <Plus data-icon="inline-start" aria-hidden="true" /> Nueva reunión
          </Button>
        </header>
        {upcomingBanner}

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
            <Card
              className={`relative p-4 sm:p-5 flex flex-col gap-3 rounded-2xl shadow-[0_1px_3px_0_oklch(0_0_0/0.04)] bg-card border transition-[color,background-color,border-color] motion-reduce:transition-none duration-[var(--duration-quick,150ms)] ease-[var(--ease-smooth-out,cubic-bezier(0.22,1,0.36,1))] hover:border-primary hover:bg-[color-mix(in_oklch,var(--card),var(--primary)_2%)] has-[.home-card-open:focus-visible]:outline-2 has-[.home-card-open:focus-visible]:outline-ring ${
                isLive
                  ? 'border-primary/60 ring-1 ring-primary/20'
                  : 'border-border/60'
              }`}
            >
              {/* Whole-card hit area: a real button, so the ⋮ menu is not nested inside another button. */}
              <button
                type="button"
                onClick={onViewAgenda}
                aria-label={`Abrir la reunión ${title}`}
                className="home-card-open absolute inset-0 rounded-2xl cursor-pointer focus-visible:outline-none"
              />

              {/* Status + fecha + horario */}
              <div className="pointer-events-none flex items-center justify-between gap-2 flex-wrap">
                {formattedDate && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Calendar className="size-3 shrink-0" />
                    {formattedDate}
                  </span>
                )}
                {startTime && totalMinutes > 0 && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="size-3 shrink-0" />
                    {displayMeetingTime(plannerState, {endTime: estimatedEnd})} · {formatMeetingDuration(totalMinutes)}
                  </span>
                )}
                <span className="ml-auto">
                  <Badge variant={statusBadgeVariant} className={`text-[10.5px] font-semibold ${statusBadgeVariant === 'outline' ? 'text-muted-foreground' : ''}`}>
                    {liveStatusLabel(status)}
                  </Badge>
                </span>
              </div>

              {/* Título y acciones */}
              <div className="flex items-start justify-between gap-2">
                <div className="pointer-events-none flex-1 min-w-0">
                  <h2 className="text-base font-bold tracking-tight text-foreground leading-tight">
                    {title}
                  </h2>
                  {description && (
                    <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2 mt-0.5">{description}</p>
                  )}
                </div>
                {onDeleteSession && (
                  <div className="meeting-card-actions relative z-10">
                    <MeetingRowMenu title={title} onArchive={() => onDeleteSession(plannerState, 'archive')} />
                  </div>
                )}
              </div>

              {/* Participantes */}
              {(participantsList.length > 0 || host) && (
                <div className="pointer-events-none flex items-center gap-1.5 flex-wrap">
                  {participantsList.length > 0 && (
                    <div className="flex items-center -space-x-1.5">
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
                </div>
              )}

              {/* Métricas en vivo / al terminar */}
              {(isLive || isCompleted || isInterrupted) && (pointCounts.total > 0 || agreements.length > 0 || recordings.length > 0) && (
                <div className="pointer-events-none flex items-center gap-3 flex-wrap pt-1 border-t border-border/40">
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
                </div>
              )}
            </Card>
          </section>
        )}

        {/* ── Lista de reuniones del canal ─────────────────────────────────── */}
        {(history.remote || events.length > 0 || Number(history.archivedCount) > 0) && (
          <section className="meetings-panel" aria-label="Historial de reuniones" ref={listRef}>
            <div className="docs-list-heading">
              <div className="docs-filter" role="group" aria-label="Mostrar reuniones">
                <SegmentIndicator />
                <button
                  type="button"
                  onClick={() => setEventsTab('active')}
                  aria-pressed={eventsTab === 'active'}
                >
                  Reuniones{history.activeCount !== null && ` (${history.activeCount})`}
                </button>
                <button
                  type="button"
                  onClick={() => setEventsTab('archived')}
                  aria-pressed={eventsTab === 'archived'}
                >
                  Archivadas{history.archivedCount !== null && ` (${history.archivedCount})`}
                </button>
              </div>
              <SearchField className="docs-search" label="Buscar reuniones por título"
                placeholder="Buscar por título" maxLength={100} value={history.input}
                onValueChange={history.setInput} />
            </div>

            {visible.length > 0 && (
              <ul className="docs-list tab-swap" role="list" key={eventsTab}>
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
                      className={`doc-row meeting-row${selected ? ' event-row-selected' : ''}`}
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

      </div>
    </section>
  );
}
