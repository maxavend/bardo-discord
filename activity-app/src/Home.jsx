import {privateSpace, personalWorkspace, workspaceAccessLabel, workspaceReadOnly} from './private-workspace.js';
import {memo, useEffect, useState} from 'react';
import {LoadingSkeleton} from './loading/LoadingSkeleton.jsx';
import {Button, buttonVariants} from '@/components/ui/button';
import {cn} from '@/lib/utils';
import {Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle} from '@/components/ui/empty';
import {ListItem, ListItemDate} from '@/components/list-item.jsx';
import {DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import {Calendar, Check, ChevronDown, ChevronRight, FileText, Columns3 as LayoutColumns3, Lock, Users as Persons, Plus} from '@keyline-icons/react';
import {BookOpen, Calendar as CalendarDuotone, Columns3 as ColumnsDuotone, FileText as FileTextDuotone, Mic, Pen} from '@keyline-icons/react/duotone';
import {loadPlannerEvents, loadPlannerState, loadLiveSessionState, isDefaultEmptySession, isDemoPlannerState, shouldLoadDemoFixture} from './planner/planner-store.js';
import {currentUserId, reloadKanban, useKanbanPolling, useKanbanSnapshot} from './kanban/kanban-runtime.js';
import {doneColumnId, todayIso} from './kanban/kanban-store.js';
import {DueChip} from './kanban/kanban-due.jsx';
import {useWorkspace} from './workspace.js';
import {eventStatusLabel} from './planner/copy-tokens.js';
import {docSpaceNote, isPersonalDoc, isSharedWithMe} from './doc-space.js';
import {focusMeeting, groupTasksByUrgency, longDate, meetingList, meetingWhen, recentDocuments} from './home-model.js';

// Un clic normal navega dentro de la app; con modificadores, el navegador decide.
function plainClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** La hora avanza sola: «En 25 min» no puede quedarse congelado. */
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer;
    const update = () => setNow(Date.now());
    const sync = () => {
      clearInterval(timer);
      if (document.visibilityState === 'visible') {
        update();
        timer = setInterval(update, intervalMs);
      }
    };
    if (document.visibilityState === 'visible') timer = setInterval(update, intervalMs);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [intervalMs]);
  return now;
}

const meetingId = meeting => meeting.id || meeting.eventId;

function readMeetings() {
  const remote = Boolean(window.__BARDO_PRODUCTION__);
  if (remote && (window.__bardoChannelAccessFailure || window.__bardoHomeStatus?.planner !== 'ready')) return [];
  const events = loadPlannerEvents();
  const current = loadPlannerState();
  const live = loadLiveSessionState(current);
  const byId = new Map(events.map(event => [meetingId(event), event]));
  const demoAllowed = shouldLoadDemoFixture();
  if (current?.id && (!remote || byId.has(current.id)) && (demoAllowed || !isDemoPlannerState(current)) && (!isDefaultEmptySession(current) || byId.has(current.id))) {
    byId.set(current.id, {...byId.get(current.id), ...current,
      eventStatus: live?.status === 'running' || live?.status === 'paused' ? 'in_progress' : live?.status === 'completed' ? 'finished' : byId.get(current.id)?.eventStatus,
    });
  }
  return [...byId.values()].filter(event => event.eventStatus !== 'archived');
}

function SectionHeading({id, Icon, title, count = 0, action}) {
  return (
    <div className="home-section-heading">
      <h2 id={id} className="section-title">
        <Icon width={18} height={18} aria-hidden="true" /> {title}
        {count > 0 && <span className="home-count"><span className="sr-only">: </span>{count}</span>}
      </h2>
      {action}
    </div>
  );
}

function HomeLink({href, label, children}) {
  return (
    <a className="home-section-link" href={href} aria-label={label}>
      {children} <ChevronRight aria-hidden="true" />
    </a>
  );
}

function HomeFeature({href, onClick, title, detail, action}) {
  return (
    <a className="home-item home-feature" href={href} onClick={onClick} aria-label={`${action} · ${title}`}>
      <div className="home-feature-copy">
        <h3>{title}</h3>
        {detail && <p className="home-context">{detail}</p>}
      </div>
      <span className="home-feature-action">{action} <ChevronRight width={16} height={16} aria-hidden="true" /></span>
    </a>
  );
}

function HomeResume({draft, continueDoc, onOpenDoc, featured}) {
  const document = draft || continueDoc;
  const title = document?.title || (draft ? 'Documento sin título' : 'Sin título');
  const action = 'Retomar';
  const readingUrl = continueDoc ? `#doc-${encodeURIComponent(continueDoc.id)}` : undefined;
  const draftMeta = isPersonalDoc(document) ? 'Borrador personal · solo en este dispositivo' : 'Borrador · solo en este dispositivo';
  function openReading(event) {
    if (plainClick(event)) {
      event.preventDefault();
      onOpenDoc(continueDoc.id, true);
    }
  }
  return (
    <section className="home-tile" data-featured={featured && document ? '' : undefined} aria-labelledby="home-resume">
      <SectionHeading id="home-resume" Icon={draft ? Pen : BookOpen} title="Para retomar" />
      {document ? <HomeFeature href={draft ? '#new' : readingUrl} onClick={draft ? undefined : openReading}
        title={title} detail={draft ? draftMeta : docSpaceNote(document) || 'Continuar lectura'} action={action} /> : <p className="home-empty">No hay borradores ni lecturas pendientes.</p>}
      {draft && continueDoc && (
        <ListItem as="div" className="home-group" contentClassName="home-item" href={readingUrl} onClick={openReading}
          title={continueDoc.title || 'Sin título'}
          detail={`Continuar lectura${isPersonalDoc(continueDoc) ? ` · ${docSpaceNote(continueDoc)}` : ''}`}
          end={<ChevronRight size={18} aria-hidden="true" />} />
      )}
    </section>
  );
}

function EmptyTasks({openCount, hasCards, onNewTask}) {
  return (
    <Empty className="gap-3 rounded-none border-0 px-0 py-2 sm:px-0 sm:py-2 lg:gap-4 lg:py-6">
      <EmptyHeader className="gap-1">
        <EmptyMedia aria-hidden="true" className="isolate hidden lg:flex">
          <div className="home-task-preview"><Check /><span /></div>
        </EmptyMedia>
        <EmptyTitle>{openCount ? 'No tienes tareas asignadas' : hasCards ? 'Todas las tareas están completadas' : 'Todavía no hay tareas'}</EmptyTitle>
        {openCount > 0 && <EmptyDescription>
          {openCount === 1 ? 'Hay 1 tarea abierta' : `Hay ${openCount} tareas abiertas`} en {privateSpace() ? 'el espacio' : 'el canal'}.
        </EmptyDescription>}
      </EmptyHeader>
      {!workspaceReadOnly() && <Button variant="secondary" className="pointer-coarse:min-h-11" onClick={onNewTask}>
        <Plus data-icon="inline-start" aria-hidden="true" /> Crear tarea
      </Button>}
    </Empty>
  );
}

const HomeTasks = memo(function HomeTasks({today, onNewTask}) {
  const {view, loaded, loadError} = useKanbanSnapshot();
  const [retrying, setRetrying] = useState(false);
  useKanbanPolling(true, 30_000);
  const userId = currentUserId();
  const doneId = doneColumnId(view.board);
  const cards = Object.values(view.cards);
  const open = cards.filter(card => card.columnId !== doneId);
  // Con sesión, solo lo tuyo; sin sesión (modo local), lo abierto del canal.
  const candidates = userId ? open.filter(card => card.assignee?.id === userId) : open;
  const {groups, total} = groupTasksByUrgency(candidates, today);
  const columnName = id => view.board?.columns.find(column => column.id === id)?.name || '';
  async function retry() {
    setRetrying(true);
    try { await reloadKanban(); }
    finally { setRetrying(false); }
  }

  return (
    <section className="home-tile" aria-labelledby="home-tasks">
      <SectionHeading
        id="home-tasks"
        Icon={ColumnsDuotone}
        title={userId ? 'Tus tareas' : 'Tareas abiertas'}
        count={total}
        action={<HomeLink href="#kanban">Abrir tablero</HomeLink>}
      />
      {loadError && <div className="home-notice">
        <p role="status">{loadError.status === 401 ? 'Tu sesión venció. Vuelve a entrar para ver tus tareas.'
          : loadError.status === 403 ? 'Ya no tienes acceso a estas tareas.'
          : loaded ? 'No pudimos actualizar las tareas. Estás viendo la última copia de este dispositivo.'
          : 'No pudimos cargar las tareas. Revisa tu conexión e inténtalo de nuevo.'}</p>
        {loadError.status === 401
          ? <Button variant="secondary" size="sm" onClick={() => location.reload()}>Volver a entrar</Button>
          : <Button variant="secondary" size="sm" disabled={retrying} onClick={retry}>{retrying ? 'Cargando…' : 'Reintentar'}</Button>}
      </div>}
      {groups.length ? groups.map(group => (
        <div key={group.id} className="home-group" data-group={group.id}>
          <h3 className="home-group-title" id={`home-tasks-${group.id}`}>
            <span>{group.label}</span> <span className="home-task-group-count">{group.total}</span>
          </h3>
          <ul className="home-list" aria-labelledby={`home-tasks-${group.id}`}>
            {group.cards.map(card => (
              <ListItem key={card.id} contentClassName="home-item" href={`#kanban-card:${encodeURIComponent(card.id)}`}
                title={card.title} detail={`#${card.number} · ${columnName(card.columnId)}`}
                end={<>
                  <DueChip card={card} today={today} doneId={doneId} className={group.id === 'overdue' ? 'text-foreground' : undefined} />
                  <ChevronRight size={18} aria-hidden="true" />
                </>} />
            ))}
          </ul>
        </div>
      )) : !loaded && !loadError ? (
        <LoadingSkeleton variant="home-tasks" rows={2} label="Cargando tareas…" />
      ) : !loadError && <EmptyTasks openCount={open.length} hasCards={cards.length > 0} onNewTask={onNewTask} />}
    </section>
  );
});

const HomeDocs = memo(function HomeDocs({docs, onOpenDoc, unavailable}) {
  const recent = recentDocuments(docs, 5);
  const personalCount = docs.filter(isPersonalDoc).length;
  return (
    <section className="home-tile" aria-labelledby="home-docs">
      <SectionHeading id="home-docs" Icon={FileTextDuotone} title="Documentos recientes" action={
        <div className="home-section-links">
          {!personalWorkspace() && <HomeLink href="#docs" label={privateSpace() ? 'Documentos del espacio' : 'Documentos del canal'}>{privateSpace() ? 'Del espacio' : 'Del canal'}</HomeLink>}
          <HomeLink href="#docs-personal">Personal{personalCount ? ` (${personalCount})` : ''}</HomeLink>
        </div>
      } />
      {recent.length ? <ul className="home-list" aria-labelledby="home-docs">
        {recent.map(doc => {
          const SpaceIcon = isSharedWithMe(doc) ? Persons : isPersonalDoc(doc) ? Lock : null;
          const note = isPersonalDoc(doc) ? docSpaceNote(doc) : privateSpace() ? docSpaceNote(doc) || 'Del espacio' : 'Canal';
          return (
            <ListItem key={doc.id} contentClassName="home-item" href={`#doc-${encodeURIComponent(doc.id)}`} onClick={event => {
              if (plainClick(event)) { event.preventDefault(); onOpenDoc(doc.id); }
            }}
              title={doc.title || 'Sin título'}
              detail={<span className="home-doc-meta">{SpaceIcon && <SpaceIcon size={12} aria-hidden="true" />}{note}</span>}
              end={<><ListItemDate date={doc.updatedAt || doc.createdAt} /><ChevronRight size={18} aria-hidden="true" /></>} />
          );
        })}
      </ul> : !unavailable && <p className="home-empty">Todavía no hay documentos en este espacio.</p>}
    </section>
  );
});

function HomeMeetings({meetings, now, focus, unavailable}) {
  const {upcoming, past} = meetingList(meetings, now, {exclude: focus ? meetingId(focus) : null, limit: focus ? 2 : 3});
  const live = focus?.eventStatus === 'in_progress' || focus?.eventStatus === 'live';
  const focusTitle = focus?.title || 'Reunión sin título';
  const focusAction = live ? 'Entrar a la reunión' : 'Ver agenda';
  const row = meeting => (
    <ListItem key={meetingId(meeting)} contentClassName="home-item" href={`#planner-session:${encodeURIComponent(meetingId(meeting))}`}
      title={meeting.title || 'Reunión sin título'}
      detail={['finished', 'completed'].includes(meeting.eventStatus) ? eventStatusLabel(meeting.eventStatus) : undefined}
      endClassName="home-meeting-end"
      end={<><span className="list-item-date">{meetingWhen(meeting, now)}</span><ChevronRight size={18} aria-hidden="true" /></>} />
  );

  return (
    <section className="home-tile home-meetings" data-featured={focus ? '' : undefined} aria-labelledby="home-meetings">
      <SectionHeading id="home-meetings" Icon={CalendarDuotone} title={live ? 'Reunión en curso' : focus ? 'Próxima reunión' : 'Reuniones'}
        action={<HomeLink href="#planner">Ver reuniones</HomeLink>} />
      {focus && (
        <HomeFeature href={`#planner-session:${encodeURIComponent(meetingId(focus))}`}
          title={focusTitle} detail={meetingWhen(focus, now)} action={focusAction} />
      )}
      {upcoming.length > 0 && <div className="home-group">
        <h3 className="home-group-title" id="home-meetings-next"><span>{focus ? 'Otras próximas' : 'Próximas'}</span></h3>
        <ul className="home-list" aria-labelledby="home-meetings-next">{upcoming.map(row)}</ul>
      </div>}
      {past.length > 0 && <div className="home-group">
        <h3 className="home-group-title" id="home-meetings-past"><span>Recientes</span></h3>
        <ul className="home-list" aria-labelledby="home-meetings-past">{past.map(row)}</ul>
      </div>}
      {!focus && !upcoming.length && !past.length && !unavailable && (
        <Empty className="flex-row flex-wrap justify-between gap-x-3 gap-y-2 rounded-none border-0 p-0 text-start sm:p-0">
          <EmptyDescription className="text-base">Todavía no hay reuniones.</EmptyDescription>
          {!workspaceReadOnly() && <a href="#planner-new" className={cn(buttonVariants({variant: 'secondary'}), 'pointer-coarse:min-h-11')}>
            <Plus data-icon="inline-start" aria-hidden="true" /> Nueva reunión
          </a>}
        </Empty>
      )}
    </section>
  );
}

function HomeVoice() {
  const [notes, setNotes] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const {currentVoiceStorage} = await import('./voice/voice-storage.js');
        if (!current) return;
        const recordings = await currentVoiceStorage()?.listPersonal() ?? [];
        if (current && recordings.length) await import('./voice/DocumentVoicePlayer.jsx');
        if (current) setNotes(recordings.sort((a, b) => b.createdAt - a.createdAt).slice(0, 2));
      } catch {
        if (current) setFailed(true);
      }
    }
    void load();
    return () => { current = false; };
  }, []);
  return (
    <section className="home-tile home-voice" aria-labelledby="home-voice">
      <SectionHeading id="home-voice" Icon={Mic} title="Notas de voz"
        action={<HomeLink href="#voice">Abrir notas de voz</HomeLink>} />
      {failed ? <p className="home-empty" role="status">No pudimos cargar las notas de voz.</p>
        : !notes ? <LoadingSkeleton variant="home-voice" label="Cargando notas de voz…" />
        : notes.length ? <ul className="home-list" aria-label="Notas de voz recientes">
          {notes.map(note => <li key={note.id}>
            <bardo-voice-note data-compact="" data-note-id={note.id}>{note.name}</bardo-voice-note>
          </li>)}
        </ul> : <p className="home-empty">Todavía no hay notas de voz.</p>}
    </section>
  );
}

function HomeCreate({onNewDoc, onNewTask}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="lg" className="home-create">
          <Plus data-icon="inline-start" aria-hidden="true" /> Crear
          <ChevronDown data-icon="inline-end" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {!personalWorkspace() && <DropdownMenuItem data-route-href="#new" onSelect={() => onNewDoc('channel')}>
            <FileText aria-hidden="true" /> {privateSpace() ? 'Documento del espacio' : 'Documento del canal'}
          </DropdownMenuItem>}
          <DropdownMenuItem data-route-href="#new" onSelect={() => onNewDoc('personal')}>
            <Lock aria-hidden="true" /> Documento personal
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href="#planner-new"><Calendar aria-hidden="true" /> Reunión</a>
          </DropdownMenuItem>
          <DropdownMenuItem data-route-href="#kanban" onSelect={onNewTask}>
            <LayoutColumns3 aria-hidden="true" /> Tarea
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Home({docs, draft, continueDoc = null, onNewDoc, onNewTask, onOpenDoc}) {
  const now = useNow();
  const [meetings, setMeetings] = useState(readMeetings);
  const [status, setStatus] = useState(() => window.__bardoHomeStatus || {});
  useEffect(() => {
    const update = () => {
      setStatus({...window.__bardoHomeStatus});
      setMeetings(readMeetings());
    };
    window.addEventListener('bardo-home-status', update);
    return () => window.removeEventListener('bardo-home-status', update);
  }, []);
  const {channelName: channel, guildName: guild} = useWorkspace();
  const isDiscord = Boolean(window.__BARDO_PRODUCTION__);
  // El header ya muestra el nombre del espacio: aquí va de dónde viene.
  const placeLabel = workspaceAccessLabel() || (channel
    ? `#${channel} en ${guild || 'Discord'}`
    : guild ? `Un canal de ${guild}` : 'Este canal de Discord');
  const errors = Object.entries(status).filter(([, value]) => value === 'error').map(([key]) => ({docs: 'Documentos', planner: 'Reuniones', context: 'los datos del canal'}[key])).filter(Boolean);
  const focus = focusMeeting(meetings, now);
  const resume = continueDoc && !continueDoc.archived ? continueDoc : null;

  return (
    <section className="library route-active home" aria-labelledby="home-title">
      <div className="library-inner">
        <header className="home-header">
          <div className="home-intro">
            <h1 id="home-title" tabIndex={-1}>Hoy</h1>
            <p className="home-date">{longDate(now)}</p>
            {isDiscord && <p className="home-context">{placeLabel}</p>}
          </div>

          {!workspaceReadOnly() && <HomeCreate onNewDoc={onNewDoc} onNewTask={onNewTask} />}
        </header>

        {errors.length > 0 && <div className="home-notice" role="status">
          <p>No pudimos cargar {errors.join(' ni ')}. Vuelve a cargar para ver los datos actualizados.</p>
          <Button variant="secondary" size="sm" onClick={() => location.reload()}>Volver a cargar</Button>
        </div>}

        <div className="home-overview">
          <HomeMeetings meetings={meetings} now={now} focus={focus} unavailable={status.planner === 'error'} />
          <HomeResume draft={draft} continueDoc={resume} onOpenDoc={onOpenDoc} featured={!focus} />
          <HomeTasks today={todayIso()} onNewTask={onNewTask} />
          <div className="home-recent">
            <HomeDocs docs={docs} onOpenDoc={onOpenDoc} unavailable={status.docs === 'error'} />
            <HomeVoice />
          </div>
        </div>
      </div>
    </section>
  );
}
