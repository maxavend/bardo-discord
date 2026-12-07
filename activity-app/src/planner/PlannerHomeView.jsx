import {displayMeetingTime} from './date-utils.js';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  CheckCircle2,
  Mic,
  ChevronRight,
  Archive,
  MoreVertical,
  RotateCcw,
  Plus,
} from 'lucide-react';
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

export function PlannerHomeView({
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
    if (history.query) historyMessage = eventsTab === 'active' ? 'Ninguna reunión coincide con la búsqueda.' : 'Ninguna reunión archivada coincide con la búsqueda.';
    else historyMessage = eventsTab === 'active' ? 'No hay reuniones activas en este canal. Crea una con «Nueva reunión».' : 'No hay reuniones archivadas.';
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
    <div className="w-full max-w-2xl mx-auto pt-2 pb-28 flex flex-col gap-5 animate-in fade-in duration-200">

      {/* ── Reunión actual / Empty state ─────────────────────────────────────── */}
      {topSection === 'empty' && !history.remote && (
        <section className="flex flex-col gap-2">
          <Card className="p-5 flex flex-col items-center gap-3 rounded-2xl shadow-[0_1px_3px_0_oklch(0_0_0/0.04)] border-border/60 bg-card text-center">
            <div className="size-10 rounded-xl bg-muted border border-border/60 flex items-center justify-center">
              <Calendar className="size-4.5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Todavía no hay reuniones</p>
            </div>
            <div className="flex items-center justify-center gap-2 w-full sm:w-auto">
              {/* The header's "Nueva reunión" is this view's single primary action. */}
              <Button
                variant="secondary"
                size="sm"
                onClick={onNewCleanSession}
                className="text-xs font-semibold h-8 px-4 flex items-center justify-center gap-1.5"
              >
                <Plus className="size-3.5" /> Nueva reunión
              </Button>
            </div>
          </Card>
        </section>
      )}

      {topSection === 'current' && !history.denied && history.activeCount !== null && (
        <section className="flex flex-col gap-2">
          <Card
            className={`relative p-4 sm:p-5 flex flex-col gap-3 rounded-2xl shadow-[0_1px_3px_0_oklch(0_0_0/0.04)] bg-card border transition-all duration-[var(--duration-quick,150ms)] ease-[var(--ease-smooth-out,cubic-bezier(0.22,1,0.36,1))] hover:border-primary hover:bg-[color-mix(in_oklch,var(--card),var(--primary)_2%)] has-[.home-card-open:focus-visible]:outline-2 has-[.home-card-open:focus-visible]:outline-ring ${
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
                <div className="relative z-10">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Opciones de la reunión ${title}`}
                          className="text-muted-foreground hover:text-foreground shrink-0 -mr-1 -mt-1 rounded-full cursor-pointer"
                        >
                          <MoreVertical className="size-3.5" />
                        </Button>
                      }
                    />
                    <DropdownMenuContent align="end" className="w-48">
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          onClick={() => onDeleteSession(plannerState, 'archive')}
                          className="cursor-pointer"
                        >
                          <Archive className="size-4 text-muted-foreground" />
                          <span>Archivar reunión</span>
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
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
        <section className="library-section recent-section" aria-label="Historial de reuniones" ref={listRef}>
          <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
            <div className="flex items-center gap-1.5 p-0.5 rounded-lg bg-muted/60 border border-border/40 text-xs" role="group" aria-label="Mostrar reuniones">
              <SegmentIndicator />
              <button
                type="button"
                onClick={() => setEventsTab('active')}
                aria-pressed={eventsTab === 'active'}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  eventsTab === 'active'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Reuniones{history.activeCount !== null && ` (${history.activeCount})`}
              </button>
              <button
                type="button"
                onClick={() => setEventsTab('archived')}
                aria-pressed={eventsTab === 'archived'}
                className={`px-3 py-1 rounded-md font-medium transition-colors ${
                  eventsTab === 'archived'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Archivadas{history.archivedCount !== null && ` (${history.archivedCount})`}
              </button>
            </div>
            <Input type="search" className="w-full sm:max-w-64" aria-label="Buscar reuniones por título"
              placeholder="Buscar por título" maxLength={100} value={history.input}
              onChange={event => history.setInput(event.target.value)} />
          </div>

          {eventsTab === 'active' ? (
            visible.length > 0 ? (
              <div className="docs-list tab-swap" key="active">
                {visible.map((event) => {
                  const eventMinutes = getPlannedSchedule(event).plannedMinutes;
                  const eventDate = formatShortDate(event.date) || 'Fecha por confirmar';
                  const blocksCount = event.blocks?.length || 0;
                  const isSelected = selectedEventId === event.eventId;
                  const hasLiveStatus = isSelected && status !== SESSION_STATUS.IDLE;
                  const eventStatus = hasLiveStatus ? liveStatusLabel(status) : eventStatusLabel(event.eventStatus);
                  const eventCompleted = hasLiveStatus ? isCompleted : event.eventStatus === 'completed';
                  return (
                    <article className={`doc-row meeting-row ${isSelected ? 'event-row-selected' : ''}`} key={event.eventId}>
                      <span className="doc-symbol">
                        {eventCompleted ? <CheckCircle2 className="size-4.5 text-primary" /> : <Calendar className="size-4.5" />}
                      </span>
                      <button
                        className="doc-row-main"
                        type="button"
                        onClick={() => onSelectEvent?.(event)}
                        aria-label={`Abrir la reunión ${event.title}`}
                      >
                        <strong>{event.title}</strong>
                        <span>{eventStatus} · {eventDate} · {displayMeetingTime(event)} · {blocksCount} {blocksCount === 1 ? 'bloque' : 'bloques'} · {formatMeetingDuration(eventMinutes)}</span>
                      </button>
                      {onDeleteSession && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Opciones de la reunión ${event.title}`}
                                className="text-muted-foreground hover:text-foreground shrink-0 rounded-full cursor-pointer"
                              >
                                <MoreVertical className="size-3.5" />
                              </Button>
                            }
                          />
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                onClick={() => onDeleteSession(event, 'archive')}
                                className="cursor-pointer"
                              >
                                <Archive className="size-4 text-muted-foreground" />
                                <span>Archivar reunión</span>
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      <ChevronRight className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                    </article>
                  );
                })}
              </div>
            ) : null
          ) : (
            visible.length > 0 ? (
              <div className="docs-list tab-swap" key="archived">
                {visible.map((event) => {
                  const eventMinutes = getPlannedSchedule(event).plannedMinutes;
                  const eventDate = formatShortDate(event.date) || 'Fecha por confirmar';
                  const blocksCount = event.blocks?.length || 0;
                  return (
                    <article className="doc-row opacity-85" key={event.eventId || event.id}>
                      <span className="doc-symbol">
                        <Archive className="size-4.5 text-muted-foreground" />
                      </span>
                      <button
                        className="doc-row-main"
                        type="button"
                        onClick={() => onSelectEvent?.(event)}
                        aria-label={`Abrir la reunión archivada ${event.title}`}
                      >
                        <strong>{event.title}</strong>
                        <span>Archivada · {eventDate} · {blocksCount} {blocksCount === 1 ? 'bloque' : 'bloques'} · {formatMeetingDuration(eventMinutes)}</span>
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Opciones de la reunión archivada ${event.title}`}
                              className="text-muted-foreground hover:text-foreground shrink-0 rounded-full cursor-pointer"
                            >
                              <MoreVertical className="size-3.5" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              onClick={() => onRestoreSession?.(event)}
                              className="cursor-pointer"
                            >
                              <RotateCcw className="size-4 text-muted-foreground" />
                              <span>Restaurar reunión</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => onPermanentDeleteSession?.(event)}
                              className="text-destructive focus:text-destructive focus:bg-destructive/10 cursor-pointer"
                            >
                              <TrashIcon className="size-4" />
                              <span>Eliminar reunión</span>
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </article>
                  );
                })}
              </div>
            ) : null
          )}
          {history.busy && !history.error && !visible.length ? (
            <LoadingSkeleton variant="list" label="Cargando reuniones…" />
          ) : (
            <div role="status" className="mt-2 text-sm text-muted-foreground">{historyMessage}</div>
          )}
          {(history.next || history.error) && (
            <Button type="button" variant="secondary" className="mt-2 w-full sm:w-auto" disabled={history.busy} onClick={fetchPage}>
              {history.error ? 'Reintentar' : 'Cargar más reuniones'}
            </Button>
          )}
        </section>
      )}

    </div>
  );
}
