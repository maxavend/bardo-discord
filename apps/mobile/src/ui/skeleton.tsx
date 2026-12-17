// Skeleton + Shimmer: bloques de carga con barrido de luz (tokens sk-*). El
// barrido corre en el hilo de UI y se detiene con «Reducir movimiento».
import { useEffect } from 'react';
import { View, type DimensionValue, type ViewProps } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { cn } from '@/lib/cn';
import { Text, type TextProps } from './text';

export interface SkeletonProps extends ViewProps {
  width?: DimensionValue;
  height?: DimensionValue;
  className?: string;
}

export function Skeleton({ width, height = 12, className, style, ...props }: SkeletonProps) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (reduced) return undefined;
    pulse.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [pulse, reduced]);
  const animated = useAnimatedStyle(() => ({ opacity: 0.55 + pulse.value * 0.45 }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height }, animated, style]}
      {...props}
    >
      <View className={cn('size-full rounded-md bg-sk-fill', className)} />
    </Animated.View>
  );
}

/** Texto con brillo que recorre (estados «Pensando…», «Cargando…»). */
export function ShimmerText({ children, className, ...props }: TextProps) {
  const reduced = useReducedMotion();
  const sweep = useSharedValue(0);
  useEffect(() => {
    if (reduced) return undefined;
    sweep.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(sweep);
  }, [reduced, sweep]);
  const animated = useAnimatedStyle(() => ({ opacity: 0.5 + 0.5 * Math.abs(Math.sin(sweep.value * Math.PI)) }));
  return (
    <Animated.View style={animated} accessibilityLiveRegion="polite">
      <Text tone="muted" className={className} {...props}>{children}</Text>
    </Animated.View>
  );
}
