// Íconos animados (animated-icons/* de la web, motion/react) con
// react-native-svg + Reanimated. La web los anima al pasar el mouse; aquí se
// animan al pulsar el control que los contiene o al cambiar `play` (p. ej. al
// activar la pestaña). Con «Reducir movimiento» quedan quietos.
import { useContext, useEffect, useImperativeHandle, type ReactNode } from 'react';
import Animated, {
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path, type PathProps } from 'react-native-svg';

import { useTokens } from '@/theme/theme';
import { IconContext } from '../icon';

export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface AnimatedIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** Cambia este valor (contador o booleano a true) para reproducir. */
  play?: number | boolean;
  accessibilityLabel?: string;
}

export const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Progreso 0→1 que se reproduce con `play` o con ref.startAnimation(). */
export function useIconProgress(ref: React.Ref<AnimatedIconHandle>, play: AnimatedIconProps['play'], ms = 500) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(1);
  const start = () => {
    if (reduced) return;
    progress.value = 0;
    progress.value = withTiming(1, { duration: ms });
  };
  useImperativeHandle(ref, () => ({ startAnimation: start, stopAnimation: () => (progress.value = 1) }));
  useEffect(() => {
    if (play) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play]);
  return progress;
}

/** Trazo que se redibuja (pathLength 0→1 de motion). `length` ≥ largo real. */
export function DrawPath({ d, progress, length, delay = 0, span = 1 }: { d: string; progress: SharedValue<number>; length: number; delay?: number; span?: number }) {
  const animatedProps = useAnimatedProps<PathProps>(() => {
    const local = Math.min(1, Math.max(0, (progress.value - delay) / span));
    return { strokeDashoffset: length * (1 - local) };
  });
  return <AnimatedPath d={d} strokeDasharray={[length, length]} animatedProps={animatedProps} />;
}

export function IconSvg({ size, color, strokeWidth = 2, accessibilityLabel, children }: AnimatedIconProps & { children: ReactNode }) {
  const tokens = useTokens();
  const inherited = useContext(IconContext);
  const s = size ?? inherited.size ?? 24;
  const resolved = color ?? inherited.color ?? tokens.foreground;
  return (
    <Svg
      color={resolved}
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke={resolved}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={Boolean(accessibilityLabel)}
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </Svg>
  );
}

