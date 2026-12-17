// SoundMeter.jsx: etiqueta, estado y dBFS; barra de 6 pt que escala en X cada
// 120 ms (sin transición, como la web) y se vuelve destructiva al límite.
// EQUIPO: voice.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { useTokens } from '@/theme/theme';
import { Text } from '@/ui';
import { describeSignal, meterText, type Signal } from './model';

export function SoundMeter({ input }: { input: { label: string; signal(): Signal } }) {
  const tokens = useTokens();
  const [signal, setSignal] = useState<Signal>({ db: -Infinity, peak: 0, level: 0 });
  const level = useSharedValue(0);

  useEffect(() => {
    const interval = setInterval(() => {
      const next = input.signal();
      level.value = next.level;
      setSignal(next);
    }, 120);
    return () => clearInterval(interval);
  }, [input, level]);

  const status = describeSignal(signal);
  const text = meterText(signal);
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleX: level.value }] }));

  return (
    <View className="min-w-0 gap-1.5">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Text variant="caption" weight="medium">{input.label}</Text>
        <Text variant="caption" tone="muted">
          {status} · <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>{text}</Text>
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`Nivel de ${input.label.toLowerCase()}`}
        accessibilityValue={{ min: -60, max: 0, now: Math.max(-60, Math.min(0, Number.isFinite(signal.db) ? Math.round(signal.db) : -60)), text: `${status}, ${text}` }}
        style={{ height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: tokens.muted }}
      >
        <Animated.View
          style={[{ height: 6, width: '100%', borderRadius: 3, transformOrigin: 'left', backgroundColor: signal.peak >= 0.98 ? tokens.destructive : tokens.primary }, bar]}
        />
      </View>
    </View>
  );
}
