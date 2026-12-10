import {useId} from 'react';

// The played or selected region is clipped against the same peaks as the full signal.
export function AudioWaveform({peaks, start = 0, end = 1}) {
  const clip = useId();
  const width = peaks.length * 4;
  const path = peaks.map((peak, index) => {
    const height = Math.max(0.8, peak * 22);
    return `M${index * 4 + 2} ${24 - height}v${2 * height}`;
  }).join('');
  return <svg viewBox={`0 0 ${width} 48`} preserveAspectRatio="none" aria-hidden="true" className="voice-waveform">
    <defs><clipPath id={clip}><rect x={start * width} y="0" width={Math.max(0, end - start) * width} height="48" /></clipPath></defs>
    <g strokeWidth="2.3" strokeLinecap="round" fill="none">
      <path vectorEffect="non-scaling-stroke" d={path} className="voice-wave-base" />
      <path vectorEffect="non-scaling-stroke" d={path} clipPath={`url(#${clip})`} className="voice-wave-ink" />
    </g>
  </svg>;
}
