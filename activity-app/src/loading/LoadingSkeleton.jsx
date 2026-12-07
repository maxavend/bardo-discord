import './loading-skeleton.css';

function Line({className = ''}) {
  return <span className={`sk-line ${className}`.trim()} />;
}

function Rows({count, icons = false}) {
  return <div className="sk-rows">
    {Array.from({length: count}, (_, index) => (
      <div className="sk-row" key={index}>
        {icons && <span className="sk-symbol" />}
        <div className="sk-copy"><Line /><Line className="sk-detail" /></div>
      </div>
    ))}
  </div>;
}

function HomeSection({count}) {
  return <div className="sk-section"><Line className="sk-section-title" /><Rows count={count} /></div>;
}

function HomeShape({rows}) {
  return <>
    <div className="sk-home-header">
      <div className="sk-intro"><Line className="sk-title" /><Line className="sk-subtitle" /></div>
      <div className="sk-actions"><i /><i /><i /><i /></div>
    </div>
    <div className="sk-home-grid">
      <div><HomeSection count={2} /><HomeSection count={2} /></div>
      <div><HomeSection count={rows} /><HomeSection count={1} /></div>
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
  return <div className="sk-board">
    {[2, 3, 1].map((count, column) => <div key={column} className="sk-column">
      <Line className="sk-section-title" />
      {Array.from({length: count}, (_, index) => (
        <div className="sk-task" key={index}><Line /><Line className="sk-detail" /></div>
      ))}
    </div>)}
  </div>;
}

function Shape({variant, rows, full = false}) {
  switch (variant) {
    case 'home': return <HomeShape rows={rows} />;
    case 'reader': return <ReaderShape />;
    case 'board': return <><Line className="sk-title" /><BoardShape /></>;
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

function TabsShape() {
  return <div className="sk-tabs" aria-hidden="true"><Line /><Line /><Line /><Line /></div>;
}

export function BootSkeleton({variant = 'home', label = 'Cargando Bardo…'}) {
  return <main className="loading-shell boot-skeleton" data-variant={variant}>
    <div className="sk-header">
      <div className="sk-identity">
        <span className="workspace-mark" aria-hidden="true" />
        <span className="sk-status" role="status">{label}</span>
      </div>
      {variant !== 'gate' && <><TabsShape /><span className="sk-avatar" aria-hidden="true" /></>}
    </div>
    <div className="sk-content sk-shapes" aria-hidden="true"><Shape variant={variant} rows={3} full /></div>
    {variant !== 'gate' && variant !== 'reader' && <div className="sk-mobile-bar" aria-hidden="true">
      <i /><i /><i /><i />
    </div>}
  </main>;
}
