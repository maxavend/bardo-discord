import {useModuleEntryRef} from './ModuleEntry.jsx';
import {longDate} from '../home-model.js';
import './loading-skeleton.css';

function Line({className = ''}) {
  return <span className={`sk-line ${className}`.trim()} />;
}

function Rows({count, icons = false, dates = false}) {
  return <div className="sk-rows">
    {Array.from({length: count}, (_, index) => (
      <div className="sk-row" key={index}>
        {icons && <span className="sk-symbol" />}
        <div className="sk-copy"><Line /><Line className="sk-detail" /></div>
        {dates && <Line className="sk-row-date" />}
      </div>
    ))}
  </div>;
}

function PageTitle() {
  return <div className="sk-page-title"><Line className="sk-title" /></div>;
}

function HomeSection({count, audio = false}) {
  return <div className="home-tile">
    <div className="home-section-heading"><Line className="sk-section-title" /></div>
    {audio ? <VoicePlayerShape compact /> : <Rows count={count} dates />}
  </div>;
}

function HomeShape({withSpaceContext}) {
  return <>
    <header className="home-header">
      <div>
        <PageTitle />
        <p className="home-date"><span className="sk-home-date">{longDate()}</span></p>
        {withSpaceContext && <p className="home-context"><span className="sk-home-date">Este canal de Discord</span></p>}
      </div>
      <Line className="sk-page-action sk-create-action" />
    </header>
    <div className="home-overview">
      <HomeSection count={2} />
      <HomeSection count={2} />
      <HomeSection count={4} />
      <div className="home-recent"><HomeSection count={4} /><HomeSection audio /></div>
    </div>
  </>;
}

function LibraryShape({meetings}) {
  return <>
    <header className={meetings ? 'meetings-page-header' : 'docs-page-header'}>
      <PageTitle />
      {meetings ? <div className="sk-meeting-actions">
        <Line className="sk-meeting-views" />
        <Line className="sk-page-action" />
      </div> : <div className="docs-page-actions">
        <Line className="sk-page-action" />
        <Line className="sk-page-action sk-library-action" />
      </div>}
    </header>
    {!meetings && <div className="docs-library-tools">
      <Line className="sk-library-tabs" />
      <Line className="docs-search sk-search" />
    </div>}
    <div className={meetings ? 'meetings-panel' : 'docs-panel'}>
      <div className="docs-list-heading">
        <Line className="sk-library-tabs" />
        {meetings && <Line className="docs-search sk-search" />}
      </div>
      <Rows count={5} icons dates />
    </div>
  </>;
}

function ReaderShape() {
  return <div className="sk-article">
    <Line className="sk-title" /><Line className="sk-subtitle" />
    <div className="sk-paragraph"><Line /><Line /><Line /></div>
    <div className="sk-paragraph"><Line /><Line /><Line /></div>
  </div>;
}

function BoardShape() {
  return <>
    <div className="kanban-inner">
      <header className="kanban-page-header"><PageTitle /><Line className="sk-page-action" /></header>
      <div className="kanban-toolbar sk-kanban-toolbar"><Line className="sk-library-tabs" /><Line className="sk-toolbar-menu" /></div>
    </div>
    <div className="kanban-board-region">
      <div className="kanban-board">
        {[4, 3, 4, 2].map((count, column) => (
          <div key={column} className="kanban-column-slot">
            <div className="kanban-column flex flex-col gap-2 rounded-2xl bg-muted/50 p-2">
              <div className="sk-column-heading"><Line className="sk-section-title" /></div>
              {Array.from({length: count}, (_, index) => (
                <div className="sk-task" key={index}><Line /><Line className="sk-detail" /><Line className="sk-row-date" /></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  </>;
}

function VoicePlayerShape({compact = false}) {
  return <div className={compact ? 'sk-audio-compact' : 'sk-audio-player'}>
    <Line className="sk-audio-wave" />
    <div className="sk-audio-control-row"><Line className="sk-audio-play" /><Line className="sk-detail" /></div>
  </div>;
}

function VoiceContentShape() {
  return <div className="voice-columns">
    <div className="voice-list-pane">
      <Line className="sk-search" />
      <div className="sk-voice-rows"><Rows count={3} icons dates /></div>
    </div>
    <div className="voice-detail-pane">
      <Line className="sk-section-title" /><Line className="sk-voice-meta" />
      <VoicePlayerShape />
    </div>
  </div>;
}

function VoiceShape({canRecord}) {
  return <>
    <header className="home-header voice-header">
      <PageTitle />
      <div className="voice-header-actions">
        {canRecord && <Line className="voice-sound sk-page-action sk-icon-action" />}
        <div className="voice-create">
          <Line className="sk-page-action" />
          {canRecord && <Line className="sk-page-action" />}
        </div>
      </div>
    </header>
    <VoiceContentShape />
  </>;
}

function SoundSettingsShape() {
  return <div className="sk-sound-settings">
    <div className="sk-sound-group">
      <div className="sk-sound-field"><Line className="sk-section-title" /><Line className="sk-sound-select" /><Line /></div>
      <div className="sk-sound-field"><Line className="sk-section-title" /><Line className="sk-sound-select" /></div>
    </div>
    <div className="sk-sound-group">
      <Line className="sk-section-title" />
      <Line />
      {[0, 1, 2].map(index => <div key={index} className="sk-sound-row">
        <div className="sk-copy"><Line /><Line className="sk-detail" /></div>
        <Line className="sk-sound-switch" />
      </div>)}
    </div>
    <div className="sk-sound-group">
      <Line className="sk-section-title" />
      <Line className="sk-sound-select" />
      <Line />
      <Line className="sk-sound-button" />
    </div>
  </div>;
}

function Shape({variant, rows, full = false, canRecord = true, withSpaceContext = false}) {
  switch (variant) {
    case 'home': return <HomeShape withSpaceContext={withSpaceContext} />;
    case 'documents': return <LibraryShape />;
    case 'meetings': return <LibraryShape meetings />;
    case 'voice': return <VoiceShape canRecord={canRecord} />;
    case 'voice-content': return <VoiceContentShape />;
    case 'voice-player': return <VoicePlayerShape />;
    case 'home-voice': return <VoicePlayerShape compact />;
    case 'home-tasks': return <><Line className="sk-section-title" /><Rows count={rows} dates /></>;
    case 'library-rows': return <Rows count={rows} icons dates />;
    case 'reader': return <ReaderShape />;
    case 'board': return <BoardShape />;
    case 'sound-settings': return <SoundSettingsShape />;
    case 'agenda': return <>
      {full && <div className="sk-meeting"><Line className="sk-section-title" /><Line className="sk-title" /><Line className="sk-subtitle" /></div>}
      <Rows count={rows} icons />
    </>;
    case 'gate': return <div className="sk-gate"><Line className="sk-title" /><Line /><Line className="sk-subtitle" /></div>;
    default: return <>
      {full && <div className="sk-filter"><Line className="sk-section-title" /><span /></div>}
      <Rows count={rows} icons />
    </>;
  }
}

export function LoadingSkeleton({variant = 'list', label = 'Cargando…', rows = 3}) {
  return <div className="loading-skeleton" data-variant={variant}>
    <span className="sr-only" role="status">{label}</span>
    <div className="sk-shapes" aria-hidden="true"><Shape variant={variant} rows={rows} /></div>
  </div>;
}

const moduleShells = {
  home: 'library home',
  documents: 'library docs-library',
  meetings: 'library meetings-library',
  voice: 'library',
  board: 'kanban-page',
};

export function ModuleSkeleton({variant, label, canRecord, withSpaceContext, boot = false}) {
  const entryRef = useModuleEntryRef(true);
  const voice = variant === 'voice';
  return <div ref={entryRef} className={`loading-skeleton sk-module ${moduleShells[variant]}${boot ? '' : ' route-active'}`} data-variant={variant}>
    {label && <span className="sr-only" role="status">{label}</span>}
    <div className={`sk-shapes ${variant === 'board' ? 'sk-board-shell' : 'library-inner'}${voice ? ' voice-library voice-workspace' : ''}`} aria-hidden="true">
      <Shape variant={variant} canRecord={canRecord} withSpaceContext={withSpaceContext} />
    </div>
  </div>;
}

function TabsShape() {
  return <div className="sk-tabs" aria-hidden="true"><Line /><Line /><Line /><Line /><Line /></div>;
}

export function BootSkeleton({variant = 'home', label = 'Cargando…', showStatus = false, withSpaceContext}) {
  return <main className="loading-shell boot-skeleton" data-variant={variant}>
    <div className="sk-header">
      <div className="sk-identity">
        <span className="workspace-mark" aria-hidden="true" />
        {!showStatus && <span className="sk-line sk-workspace-name" aria-hidden="true" />}
        <span className={showStatus ? 'sk-status' : 'sr-only'} role="status">{label}</span>
      </div>
      {variant !== 'gate' && <><TabsShape /><span className="sk-avatar" aria-hidden="true" /></>}
    </div>
    {moduleShells[variant] ? <ModuleSkeleton variant={variant} withSpaceContext={withSpaceContext} boot />
      : <div className="sk-content sk-shapes" aria-hidden="true"><Shape variant={variant} rows={3} full /></div>}
    {variant !== 'gate' && variant !== 'reader' && <div className="sk-mobile-bar" aria-hidden="true">
      <i /><i /><i /><i /><i />
    </div>}
  </main>;
}
