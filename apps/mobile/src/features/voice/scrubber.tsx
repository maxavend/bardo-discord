// Barra de posición táctil (el <input type="range"> de la web): arrastra o toca
// para buscar. El arrastre corre en el hilo de UI y solo avisa a React al
// soltar. Con VoiceOver es «ajustable» (desliza arriba/abajo = ± paso).
// EQUIPO: voice.
import { useEffect, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useTokens } from '@/theme/theme';
import { formatClock } from './model';

export interface ScrubberProps {
  /** Duración total en segundos. */
  duration: number;
  /** Posición actual en segundos. */
  time: number;
  onSeek(seconds: number): void;
  onScrubStart?(): void;
  disabled?: boolean;
  accessibilityLabel: string;
  /** Paso de VoiceOver en segundos. */
  step?: number;
  /** Contenido de fondo (forma de onda). Sin él se dibuja una pista simple. */
  children?: ReactNode;
  /** Variante de cabezal: línea de 2 pt (con onda) o pista + pulgar. */
  variant?: 'wave' | 'track';
  height?: number;
  /** Ratio arrastrado en vivo (para teñir la onda sin re-render). */
  liveRatio?: ReturnType<typeof useSharedValue<number>>;
}

export function Scrubber({ duration, time, onSeek, onScrubStart, disabled, accessibilityLabel, step = 5, children, variant = 'wave', height = 44, liveRatio }: ScrubberProps) {
  const tokens = useTokens();
  const width = useSharedValue(0);
  const ratio = useSharedValue(0);
  const dragging = useSharedValue(false);
  const enabled = !disabled && duration > 0;

  useEffect(() => {
    if (dragging.value) return;
    const next = duration ? Math.min(1, Math.max(0, time / duration)) : 0;
    ratio.set(next);
    if (liveRatio) liveRatio.set(next);
  }, [time, duration, dragging, ratio, liveRatio]);

  const seekTo = (value: number) => onSeek(value * duration);
  const begin = () => onScrubStart?.();

  const pan = usePanGesture({
    enabled,
    minDistance: 0,
    onBegin: event => {
      'worklet';
      dragging.set(true);
      const next = Math.min(1, Math.max(0, event.x / Math.max(1, width.value)));
      ratio.set(next);
      if (liveRatio) liveRatio.set(next);
      scheduleOnRN(begin);
    },
    onUpdate: event => {
      'worklet';
      const next = Math.min(1, Math.max(0, event.x / Math.max(1, width.value)));
      ratio.set(next);
      if (liveRatio) liveRatio.set(next);
    },
    onFinalize: () => {
      'worklet';
      dragging.set(false);
      scheduleOnRN(seekTo, ratio.value);
    },
  });

  const playhead = useAnimatedStyle(() => {
    const x = ratio.value * width.value;
    return { transform: [{ translateX: variant === 'wave' ? Math.min(Math.max(0, width.value - 2), x) : x }] };
  });
  const fill = useAnimatedStyle(() => ({ width: ratio.value * width.value }));

  return (
    <GestureDetector gesture={pan}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: formatClock(time * 1000) }}
        accessibilityState={{ disabled: !enabled }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          if (!enabled) return;
          const delta = event.nativeEvent.actionName === 'increment' ? step : -step;
          onSeek(Math.min(duration, Math.max(0, time + delta)));
        }}
        onLayout={(event: LayoutChangeEvent) => {
          width.value = event.nativeEvent.layout.width;
        }}
        style={{ height, minHeight: 44, justifyContent: 'center', opacity: enabled || variant === 'wave' ? 1 : 0.5 }}
      >
        {variant === 'wave' ? (
          <>
            {children}
            <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 2, borderRadius: 1, backgroundColor: tokens.primary }, playhead]} />
          </>
        ) : (
          <>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: tokens.muted, overflow: 'hidden' }}>
              <Animated.View style={[{ height: 4, backgroundColor: tokens.primary }, fill]} />
            </View>
            <Animated.View
              pointerEvents="none"
              style={[{ position: 'absolute', left: -7, width: 14, height: 14, borderRadius: 7, backgroundColor: tokens.primary }, playhead]}
            />
          </>
        )}
      </View>
    </GestureDetector>
  );
}
