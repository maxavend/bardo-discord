// SegmentIndicator (segment-indicator.jsx): fondo de la opción activa que se
// desliza entre opciones (350 ms, curva bounce). La primera vez aparece en su
// sitio; con «Reducir movimiento» salta sin animar.
import { useEffect, useRef } from 'react';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { useColorScheme, useTokens } from '@/theme/theme';
import { duration, easing } from '@/theme/motion';

export interface SegmentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SegmentIndicatorProps {
  rect: SegmentRect | null;
  /** 'segment' = pestañas (fondo + borde en oscuro); 'toggle' = fondo muted sin borde. */
  appearance?: 'segment' | 'toggle';
  radius?: number;
}

export function SegmentIndicator({ rect, appearance = 'segment', radius = 9999 }: SegmentIndicatorProps) {
  const tokens = useTokens();
  const scheme = useColorScheme();
  const reduced = useReducedMotion();
  const placed = useRef(false);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const w = useSharedValue(0);
  const h = useSharedValue(0);
  const visible = useSharedValue(0);

  useEffect(() => {
    if (!rect || !rect.width) {
      visible.value = 0;
      placed.current = false;
      return;
    }
    const animate = placed.current && !reduced;
    const to = (value: number) => (animate ? withTiming(value, { duration: duration.medium, easing: easing.bounce }) : value);
    x.value = to(rect.x);
    y.value = to(rect.y);
    w.value = to(rect.width);
    h.value = to(rect.height);
    visible.value = 1;
    placed.current = true;
  }, [rect, reduced, x, y, w, h, visible]);

  const style = useAnimatedStyle(() => ({
    opacity: visible.value,
    width: w.value,
    height: h.value,
    transform: [{ translateX: x.value }, { translateY: y.value }],
  }));

  const toggle = appearance === 'toggle';
  const background = toggle ? tokens.muted : scheme === 'dark' ? tokens.input30 : tokens.background;
  const border = toggle ? 'transparent' : scheme === 'dark' ? tokens.input : 'transparent';

  return (
    <Animated.View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          position: 'absolute',
          top: 0,
          left: 0,
          borderRadius: radius,
          backgroundColor: background,
          borderWidth: 1,
          borderColor: border,
          boxShadow: toggle ? undefined : '0 1px 2px rgba(0,0,0,0.06)',
        },
        style,
      ]}
    />
  );
}
