// AudioWaveform.jsx en react-native-svg: barras cada 4 unidades, viewBox
// (barras × 4) × 48 estirado sin conservar proporción; la parte reproducida o
// seleccionada se pinta en primary recortando el mismo trazo. El recorte puede
// venir de React (start/end) o de valores compartidos de Reanimated (sin
// re-render por fotograma). EQUIPO: voice.
import { memo, useId, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { ClipPath, Defs, G, Path, Rect } from 'react-native-svg';

import { useTokens } from '@/theme/theme';
import { waveformPath } from './model';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

export interface AudioWaveformProps {
  peaks: number[];
  start?: number;
  end?: number;
  /** Recorte animado (0…1); tiene prioridad sobre start/end. */
  startValue?: SharedValue<number>;
  endValue?: SharedValue<number>;
  height: number;
  strokeWidth?: number;
  /** Trazo de la parte sin tinta: muted-foreground al 55 % (voice-wave-base). */
  baseOpacity?: number;
}

export const AudioWaveform = memo(function AudioWaveform({ peaks, start = 0, end = 1, startValue, endValue, height, strokeWidth = 1.4, baseOpacity = 0.55 }: AudioWaveformProps) {
  const tokens = useTokens();
  const clip = `wave-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const width = peaks.length * 4;
  const path = useMemo(() => waveformPath(peaks), [peaks]);

  const animatedClip = useAnimatedProps(() => {
    const from = startValue ? startValue.value : start;
    const to = endValue ? endValue.value : end;
    return { x: from * width, width: Math.max(0, to - from) * width };
  });

  return (
    <Svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} 48`}
      preserveAspectRatio="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      <Defs>
        <ClipPath id={clip}>
          {startValue || endValue
            ? <AnimatedRect y={0} height={48} animatedProps={animatedClip} />
            : <Rect x={start * width} y={0} width={Math.max(0, end - start) * width} height={48} />}
        </ClipPath>
      </Defs>
      <G strokeWidth={strokeWidth} strokeLinecap="round" fill="none">
        <Path vectorEffect="non-scaling-stroke" d={path} stroke={tokens.mutedForeground} strokeOpacity={baseOpacity} />
        <Path vectorEffect="non-scaling-stroke" d={path} stroke={tokens.primary} clipPath={`url(#${clip})`} />
      </G>
    </Svg>
  );
});
