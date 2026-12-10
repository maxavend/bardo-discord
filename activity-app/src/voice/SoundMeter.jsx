import {useEffect, useState} from 'react';
import {describeSignal} from './sound-settings.js';

export function SoundMeter({input}) {
  const [signal, setSignal] = useState({db: -Infinity, peak: 0, level: 0});
  useEffect(() => {
    const interval = setInterval(() => setSignal(input.signal()), 120);
    return () => clearInterval(interval);
  }, [input]);
  const status = describeSignal(signal);
  const level = Number.isFinite(signal.db) ? Math.round(signal.db) + ' dBFS' : '−∞ dBFS';
  return <div className="flex min-w-0 flex-col gap-1.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
      <span className="font-medium">{input.label}</span>
      <span className="text-muted-foreground">{status} · <span className="font-mono tabular-nums">{level}</span></span>
    </div>
    <div role="meter" aria-label={'Nivel de ' + input.label.toLowerCase()} aria-valuemin={-60} aria-valuemax={0}
      aria-valuenow={Math.max(-60, Math.min(0, Math.round(signal.db)))} aria-valuetext={status + ', ' + level}
      className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={'h-full origin-left rounded-full ' + (signal.peak >= 0.98 ? 'bg-destructive' : 'bg-primary')}
        style={{transform: 'scaleX(' + signal.level + ')'}} />
    </div>
  </div>;
}
