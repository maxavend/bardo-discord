import {privateSpace, workspaceReadOnly} from '../private-workspace.js';
import 'temporal-polyfill/global';
import {toast} from '@/lib/toast';
import {resolveMeetingTime} from '../../../src/meeting-time.js';
import {defaultViews, timeGrid, useCalendar} from '@hapio/calendar-react';
import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, Clock, Globe, Plus} from '@keyline-icons/react';
import {Calendar as CalendarDuotone} from '@keyline-icons/react/duotone';
import {Button} from '@/components/ui/button';
import {ButtonGroup} from '@/components/ui/button-group';
import {Badge} from '@/components/ui/badge';
import {Empty, EmptyDescription} from '@/components/ui/empty';
import {Separator} from '@/components/ui/separator';
import {Skeleton} from '@/components/ui/skeleton';
import {ToggleGroupItem} from '@/components/ui/toggle-group';
import {OptionSelect} from '@/components/option-select.jsx';
import {cn} from '@/lib/utils';
import {useNarrowScreen} from '@/lib/use-narrow-screen.js';
import {CalendarError} from './CalendarError.jsx';
import {MeetingOptions} from './MeetingOptions.jsx';
import {currentTimeZone, describeTimeZone, deviceTimeZone} from '../settings/settings-client.js';
import {formatMeetingDateLong} from './planner-store.js';
import {todayLocalIso} from './date-utils.js';
import {availableSlots, clockText, compactMonthTitle} from './calendar-model.js';
import {eventStatusLabel, facilitatorsText, formatMeetingDuration} from './copy-tokens.js';
import {useCalendarMeetings} from './use-calendar-meetings.js';
import {CalendarMeetingDialog} from './CalendarMeetingDialog.jsx';
import './planner-calendar.css';

const views = {
  month: defaultViews.month,
  week: timeGrid({days: 7, overlap: 'columns'}),
  day: timeGrid({days: 1, overlap: 'columns'}),
};
const labels = {month: 'Mes', week: 'Semana', day: 'Día'};
const viewOptions = Object.entries(labels).map(([value, label]) => ({value, label}));
const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const weekdayInitials = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

// Same measured frame as the cover's t-resize. Observe the natural content
// so a new date can interrupt an in-flight resize without a layout loop.
function measureCalendar(frame) {
  if (!frame || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(([entry]) => {
    // A pending range keeps the previous height until its data arrives.
    if (frame.style.height && entry.target.getAttribute('role') === 'status') return;
    const height = Math.ceil(entry.contentRect.height);
    if (height) frame.style.height = `${height}px`;
  });
  observer.observe(frame.firstElementChild);
  return () => observer.disconnect();
}

// Keep the grid mounted so that arrow-key focus, drag targets and the time
// scroller survive navigation. Background sync never changes the position.
function useCalendarMotion({view, date, zone, period, ready, mobileMonth}) {
  const panel = useRef(null);
  const previous = useRef(null);
  useLayoutEffect(() => {
    if (!ready) return;
    const last = previous.current;
    previous.current = {view, date, zone, period};
    const root = panel.current;
    // The mobile month and toolbar share a surface. Moving just its lower half
    // exposes the page underneath even for a one-frame change of opacity.
    if (!last || mobileMonth || root.closest('[data-keyboard-nav]') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const changedView = view !== last.view;
    const changedPeriod = period !== last.period || zone !== last.zone;
    if (!changedView && !changedPeriod && date === last.date) return;

    const target = root.querySelector(changedView || changedPeriod ? '.mc-content' :
      view === 'month' ? '.mc-agenda' : '.mc-scroll');
    if (!target || target.getAnimations().some(animation => animation.playState === 'running')) return;
    const order = Object.keys(views);
    const forward = changedView ? order.indexOf(view) > order.indexOf(last.view) : date > last.date;
    target.dataset.enterFrom = !changedView && (!changedPeriod || last.zone !== zone) ? 'fade' : forward ? 'right' : 'left';
    void target.offsetWidth;
    delete target.dataset.enterFrom;
  }, [view, date, zone, period, ready, mobileMonth]);
  return panel;
}

function compactTitle(view, date, lanes) {
  if (view === 'month') return compactMonthTitle(date);
  const short = (day, year = true) => new Intl.DateTimeFormat('es-CL', {
    timeZone: 'UTC', day: 'numeric',
    month: 'short', year: year ? 'numeric' : undefined,
  }).format(new Date(day + 'T12:00Z')).replaceAll(' de ', ' ');
  if (view !== 'week' || !lanes) return short(date);
  const first = lanes[0].dateIso;
  const last = lanes.at(-1).dateIso;
  const start = first.slice(0, 7) === last.slice(0, 7) ? Number(first.slice(-2)) : short(first, false);
  return `${start}–${short(last)}`;
}

function CalendarToolbar({narrow, model, commands, view, date, changeView}) {
  const previous = <Button variant={narrow ? 'ghost' : 'outline'} size="icon" aria-label="Período anterior"
    onClick={() => commands.prev()}><ChevronLeft aria-hidden="true" /></Button>;
  const next = <Button variant={narrow ? 'ghost' : 'outline'} size="icon" aria-label="Período siguiente"
    onClick={() => commands.next()}><ChevronRight aria-hidden="true" /></Button>;
  const title = <h2 aria-live="polite" aria-label={model.toolbar.title}>
    <span className="mc-full-title">{model.toolbar.title}</span>
    <span className="mc-compact-title">{compactTitle(view, date, model.view?.lanes)}</span>
  </h2>;
  const today = <Button variant={narrow ? 'secondary' : 'outline'} onClick={() => commands.today()}>Hoy</Button>;
  if (narrow) return (
    <div className="mc-toolbar">
      <div className="mc-period" role="group" aria-label="Cambiar período">
        {previous}{title}{next}
      </div>
      <div className="mc-view-actions">
        {today}
        <OptionSelect className="mc-view-select" aria-label="Período del calendario" items={viewOptions}
          value={view} onValueChange={changeView} />
      </div>
    </div>
  );
  return (
    <div className="mc-toolbar">
      <div className="mc-navigation">
        {today}
        <ButtonGroup aria-label="Cambiar período">{previous}{next}</ButtonGroup>
      </div>
      {title}
      <MeetingOptions segmented aria-label="Período del calendario" value={view} onChange={changeView}>
        {viewOptions.map(({value, label}) => <ToggleGroupItem key={value} value={value}>{label}</ToggleGroupItem>)}
      </MeetingOptions>
    </div>
  );
}

function MeetingButton({item, edit, segment, startDrag, compact = false}) {
  const timed = segment?.variant === 'column';
  const host = item.row.host || item.row.hostName;
  const movable = !workspaceReadOnly() && item.status === 'scheduled' && Boolean(startDrag);
  const label = `${formatMeetingDateLong(item.date)} · ${item.title} · ${item.label} · ${eventStatusLabel(item.status)}`;
  const style = timed ? {
    top: segment.top * 100 + '%', height: segment.height * 100 + '%',
    left: segment.insetStart * 100 + '%', width: segment.width * 100 + '%',
  } : undefined;
  return (
    <button type="button" aria-label={label} title={label} style={style}
      className={cn('mc-event', timed ? 'mc-timed' : compact ? 'mc-chip' : 'mc-row')}
      data-short={timed && segment.height * 1440 < 40} data-status={item.status} draggable={movable} onDragStart={e => movable && startDrag(e, item)}
      onClick={() => edit({meeting: item, date: item.date, startTime: item.startTime})}>
      {movable && timed && segment.isEnd && <span className="mc-resize" draggable
        title="Arrastra para ajustar la duración" aria-hidden="true"
        onDragStart={event => { event.stopPropagation(); startDrag(event, item, true); }} />}
      <span className="mc-event-time">{compact ? item.startTime : item.label}</span>
      <strong>{item.title}</strong>
      {!compact && !timed && <>
        <span className="mc-row-icon" aria-hidden="true"><CalendarDuotone size={20} /></span>
        <span className="mc-row-detail">{host ? facilitatorsText(host, ': ') : formatMeetingDuration(item.minutes)}</span>
        {item.status !== 'scheduled' && <Badge variant="secondary">{eventStatusLabel(item.status)}</Badge>}
        <ChevronRight className="mc-row-chevron" size={16} aria-hidden="true" />
      </>}
    </button>
  );
}

function MonthGrid({view, date, select, byId, edit, drag, pending}) {
  const days = view.weeks.filter(week => week.days.some(day => !day.isOther)).flatMap(week => week.days);
  function moveFocus(event, index) {
    const step = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7}[event.key];
    if (!step || !days[index + step]) return;
    event.preventDefault();
    event.currentTarget.closest('.mc-month').querySelectorAll('.mc-date')[index + step].focus();
  }
  return (
    <div className="mc-month">
      {weekdays.map((day, index) => <div key={day} className="mc-weekday">
        <span className="mc-weekday-name">{day}</span>
        <span className="mc-weekday-initial" aria-hidden="true">{weekdayInitials[index]}</span>
      </div>)}
      {days.map((day, index) => {
        const items = pending ? [] : day.segments.map(segment => byId.get(segment.event.id)).filter(Boolean);
        return (
          <div className="mc-cell" key={day.key} data-other={day.isOther} data-selected={day.dateIso === date}
            {...drag.target(day.dateIso)}>
            <button className="mc-date" type="button" tabIndex={day.dateIso === date ? 0 : -1} onClick={() => select(day.dateIso)}
              aria-pressed={day.dateIso === date} aria-current={day.isToday ? 'date' : undefined}
              aria-label={pending ? formatMeetingDateLong(day.dateIso) :
                `${formatMeetingDateLong(day.dateIso)}, ${items.length} ${items.length === 1 ? 'reunión' : 'reuniones'}`}
              onKeyDown={e => moveFocus(e, index)}>
              <span>{day.dayNumberText}</span>
              {items.length > 0 && <i aria-hidden="true">{items.slice(0, 3).map(item => <b key={item.id} />)}</i>}
            </button>
            {!workspaceReadOnly() && <Button variant="ghost" size="icon-sm" className="mc-add" type="button" tabIndex={-1} aria-label={`Programar el ${formatMeetingDateLong(day.dateIso)}`}
              onClick={() => edit({date: day.dateIso})}><Plus aria-hidden="true" /></Button>}
            {items.slice(0, 2).map(item => <MeetingButton key={item.id} item={item} edit={edit} compact startDrag={drag.start} />)}
            {items.length > 2 && <Button variant="link" size="xs" className="mc-more relative justify-start" onClick={() => select(day.dateIso)}>+{items.length - 2} más</Button>}
          </div>
        );
      })}
    </div>
  );
}

function DayAgenda({date, selected, zone, edit, today}) {
  const slots = useMemo(() => availableSlots(selected, null, date, zone, 60), [selected, date, zone]);
  return (
    <section className="mc-agenda" aria-labelledby="mc-agenda-date">
      <div className="mc-agenda-heading">
        <h3 id="mc-agenda-date" aria-live="polite">
          {today && <span className="mc-today">Hoy</span>}
          <span className={today ? 'mc-today-date' : undefined}>{formatMeetingDateLong(date)}</span>
        </h3>
        {selected.length > 0 && <span className="mc-count">{selected.length} {selected.length === 1 ? 'reunión' : 'reuniones'}</span>}
      </div>
      {selected.length > 0 ? <div className="mc-agenda-items">
        {selected.map(item => <MeetingButton key={item.id} item={item} edit={edit} />)}
      </div> : <Empty className="p-3 sm:p-4"><EmptyDescription>Sin reuniones para este día.</EmptyDescription></Empty>}
      {!workspaceReadOnly() && <Button variant="secondary" onClick={() => edit({date})}><Plus data-icon="inline-start" aria-hidden="true" />Programar reunión</Button>}
      {!workspaceReadOnly() && slots.length > 0 && <>
        <Separator />
        <div className="mc-suggestions">
          <h4><Clock size={16} aria-hidden="true" />Horas libres en el {privateSpace() ? 'espacio' : 'canal'}</h4>
          <p>Para reuniones de una hora</p>
          <div>
            {slots.slice(0, 3).map(slot => <Button key={slot} variant="outline"
              aria-label={`Programar a las ${slot} por una hora`} onClick={() => edit({date, startTime: slot})}>{slot}</Button>)}
          </div>
        </div>
      </>}
    </section>
  );
}

function minuteAt(event, resize = false) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (resize) return Math.round((event.clientY - rect.top) / rect.height * 96) * 15;
  return Math.max(0, Math.min(1410, Math.floor((event.clientY - rect.top) / rect.height * 48) * 30));
}

function TimeGrid({view, date, byId, edit, showDay, select, drag}) {
  const scroller = useRef(null);
  const week = view.lanes.length > 1;
  const firstDate = view.lanes[0].dateIso;
  useLayoutEffect(() => {
    const element = scroller.current;
    const visible = [...element.querySelectorAll('.mc-lane')].filter(lane => lane.offsetWidth);
    const starts = visible.map(lane => lane.querySelector('.mc-timed')?.offsetTop).filter(Number.isFinite);
    const hour = visible[0]?.offsetHeight / 24;
    element.scrollTop = starts.length ? Math.max(0, Math.min(...starts) - hour) : hour * 8;
  }, [firstDate, date, week]);

  function moveSlot(event, index, column) {
    const delta = {ArrowUp: -1, ArrowDown: 1}[event.key];
    const across = {ArrowLeft: -1, ArrowRight: 1}[event.key];
    if (!delta && !across) return;
    event.preventDefault();
    const lane = scroller.current.querySelectorAll('.mc-lane')[column + (across || 0)];
    if (!lane?.offsetWidth) return;
    lane.querySelectorAll('.mc-slot')[index + (delta || 0)]?.focus();
  }
  return (
    <>
      {week && <MeetingOptions className="mc-week-strip w-full" spacing={1} aria-label="Día de la semana"
        value={date} onChange={select}>
        {view.lanes.map((lane, i) => <ToggleGroupItem key={lane.key} value={lane.dateIso}
          className="relative h-auto min-w-0 flex-col px-0 py-2"
          aria-current={lane.isToday ? 'date' : undefined} aria-label={formatMeetingDateLong(lane.dateIso)}>
          {weekdays[i]}<strong>{Number(lane.dateIso.slice(-2))}</strong>
          {lane.segments.length > 0 && <i aria-hidden="true" />}
        </ToggleGroupItem>)}
      </MeetingOptions>}
      <div className="mc-scroll" ref={scroller} tabIndex={0} role="region" aria-label="Horario de reuniones">
        <div className="mc-hours" data-week={week}>
          {week && <>
            <div className="mc-hour-head" />
            {view.lanes.map((lane, i) => (
              <button key={lane.key} className="mc-hour-head" type="button"
                aria-label={`Ver ${formatMeetingDateLong(lane.dateIso)}`}
                onClick={() => showDay(lane.dateIso)} aria-current={lane.isToday ? 'date' : undefined}>
                {weekdays[i]} <strong>{Number(lane.dateIso.slice(-2))}</strong>
              </button>
            ))}
          </>}
          <div className="mc-axis" aria-hidden="true">
            {view.axis.labels.map(label => <span key={label.key} style={{top: label.top * 100 + '%'}}>{label.key}</span>)}
          </div>
          {view.lanes.map((lane, column) => {
            const day = formatMeetingDateLong(lane.dateIso);
            return (
              <div key={lane.key} className="mc-lane" data-selected={lane.dateIso === date} {...drag.target(lane.dateIso, true)}>
                {Array.from({length: view.axis.slotCount}, (_, i) => {
                  const time = clockText(i * 30);
                  return <button key={i} type="button" className="mc-slot" disabled={workspaceReadOnly()} tabIndex={i === 20 ? 0 : -1}
                    aria-label={`Programar el ${day} a las ${time}`} data-time={time}
                    onKeyDown={event => moveSlot(event, i, column)}
                    onClick={() => edit({date: lane.dateIso, startTime: time})} />;
                })}
                {lane.segments.map(segment => {
                  const item = byId.get(segment.event.id);
                  return item && <MeetingButton key={segment.key} item={item} edit={edit} segment={segment} startDrag={drag.start} />;
                })}
                {view.now?.laneKey === lane.key && <div className="mc-now" style={{top: view.now.top * 100 + '%'}} />}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

export default function PlannerCalendar({navigation, setNavigation, draft, edit, close, events, history, onOpen, onSave, activeId, activeStatus, hasPendingEdit}) {
  const zone = navigation.zone || currentTimeZone();
  const date = navigation.date || todayLocalIso(new Date(), zone);
  const view = navigation.view;
  const narrow = useNarrowScreen();
  const mobileMonth = narrow && view === 'month';
  const dragging = useRef(null);
  const update = patch => setNavigation(previous => ({...previous, ...patch}));
  const [range, setRange] = useState(null);
  const {meetings, busy, error, refresh} = useCalendarMeetings({
    from: range?.startIso, until: range?.endIso, zone, history, events, activeId, activeStatus, watch: true,
  });
  const byId = useMemo(() => new Map(meetings.map(item => [item.id, item])), [meetings]);
  const calendarEvents = useMemo(() => meetings.map(({id, title, start, end}) => ({id, title, start, end})), [meetings]);
  const {model, commands} = useCalendar({
    date, view, views, events: calendarEvents, timeZone: zone, locale: 'es-CL', weekStartsOn: 1,
    nowIndicator: true, maxEvents: false, nextDayThreshold: '00:00',
    onDateChange: change => update({date: change.dateIso}),
    onRangeChange: next => setRange(previous => previous?.startIso === next.startIso &&
      previous.endIso === next.endIso ? previous : next),
  });
  const ready = !busy && !error && Boolean(model.view && range) && (!history.remote ||
    (range.startIso === model.range?.startIso && range.endIso === model.range?.endIso));
  const panel = useCalendarMotion({view, date, zone, period: model.toolbar.title, ready, mobileMonth});
  const drag = {
    start(event, item, resize = false) {
      dragging.current = {item, resize};
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', item.id);
    },
    target(day, timed = false) {
      return {
        onDragOver(event) {
          if (!dragging.current) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          const target = event.currentTarget;
          target.dataset.dragging = 'true';
          if (timed) {
            const stop = minuteAt(event, dragging.current.resize);
            target.dataset.preview = clockText(stop);
            target.style.setProperty('--mc-preview', stop / 1440 * 100 + '%');
          }
        },
        onDragLeave(event) {
          if (!event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.dragging;
        },
        onDrop(event) {
          delete event.currentTarget.dataset.dragging;
          if (!dragging.current) return;
          const {item: meeting, resize} = dragging.current;
          event.preventDefault();
          dragging.current = null;
          if (resize) {
            const stop = minuteAt(event, true);
            const tomorrow = new Date(Date.parse(day + 'T00:00Z') + 86400000).toISOString().slice(0, 10);
            const end = resolveMeetingTime(stop === 1440 ? tomorrow : day, clockText(stop % 1440), zone);
            const duration = (Date.parse(end.scheduledAt) - Date.parse(meeting.start)) / 60000;
            if (!Number.isFinite(duration) || duration <= 0 || duration > 1440) {
              toast(end.error || 'Elige un término posterior al inicio y de hasta 24 horas.');
              return;
            }
            edit({meeting, date: meeting.date, startTime: meeting.startTime, duration});
          } else {
            edit({meeting, date: day, startTime: timed ? clockText(minuteAt(event)) : meeting.startTime});
          }
        },
      };
    },
  };
  const selectedDay = model.view?.weeks?.flatMap(week => week.days).find(day => day.dateIso === date);
  const selected = selectedDay?.segments.map(segment => byId.get(segment.event.id)).filter(Boolean) || [];
  const select = day => update({date: day});
  const zoneDate = new Date(date + 'T12:00Z');
  const zones = [...new Set([currentTimeZone(), deviceTimeZone()])];
  return (
    <section ref={panel} className="meetings-panel mc-panel" data-view={view} aria-label={privateSpace() ? 'Calendario del espacio' : 'Calendario del canal'} onDragEnd={event => {
      dragging.current = null;
      event.currentTarget.querySelectorAll('[data-dragging]').forEach(node => { delete node.dataset.dragging; });
    }}>
      <CalendarToolbar narrow={narrow} model={model} commands={commands} view={view} date={date}
        changeView={view => update({view})} />
      <div ref={measureCalendar} className="t-resize">
        {error ? <div><CalendarError retry={refresh}>{error}</CalendarError></div>
          : !ready && !(mobileMonth && model.view) ? <div role="status" className={view === 'month' ? 'mc-layout' : undefined}>
            <span className="sr-only">Cargando calendario…</span>
            <Skeleton className="h-80" />
            {view === 'month' && <Skeleton className="h-36" />}
          </div>
          : <div className="mc-content">
            {view === 'month' ? <div className="mc-layout">
              <MonthGrid view={model.view} date={date} select={select} edit={edit} byId={byId} drag={drag} pending={!ready} />
              {ready ? <DayAgenda date={date} today={selectedDay?.isToday} zone={zone} selected={selected} edit={edit} />
                : <div role="status" className="text-sm text-muted-foreground">Cargando reuniones…</div>}
            </div> : <TimeGrid view={model.view} date={date} byId={byId} edit={edit} drag={drag} select={select}
              showDay={day => update({view: 'day', date: day})} />}
          </div>}
      </div>
      <div className="mc-meta">
        <div className="min-w-0"><Globe className="shrink-0" size={15} aria-hidden="true" />
          {zones.length === 1 ? <span title={zone}>{describeTimeZone(zone, zoneDate)}</span> :
            <OptionSelect aria-label="Zona del calendario" size="sm" className="min-w-0" value={zone}
              items={zones.map(value => ({value, label: describeTimeZone(value, zoneDate)}))}
              onValueChange={zone => update({zone})} />}
        </div>
        <span>Las reuniones sin zona confirmada aparecen en Lista.</span>
      </div>
      {draft &&
        <CalendarMeetingDialog key={draft.key} draft={draft} date={date} zone={zone} events={events} history={history}
          onClose={close} hasPendingEdit={hasPendingEdit} refresh={refresh}
          onOpen={row => { close(); onOpen(row); }}
          onSave={(saved, day) => { onSave(saved); update({date: day}); refresh(); }} />}
    </section>
  );
}
