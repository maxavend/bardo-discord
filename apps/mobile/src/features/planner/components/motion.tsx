// Movimiento propio de Reuniones (port de MaterialMorphShape.jsx,
// MaterialWavyProgress.jsx y de .punto-asienta / .renglon-traza /
// animate-pulse de styles.css) con Reanimated 4 + react-native-svg. Todo corre
// en el hilo de UI y respeta «Reducir movimiento». EQUIPO: planner.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  Keyframe,
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { easing, ReduceMotion, useReducedMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedLine = Animated.createAnimatedComponent(Line);

export type ProgressColor = 'accent' | 'warning' | 'danger' | 'success';

function useColor(color: ProgressColor | string) {
  const tokens = useTokens();
  if (color === 'danger' || color === 'destructive') return tokens.destructive;
  if (color === 'warning' || color === 'amber') return tokens.warning;
  if (color === 'success' || color === 'emerald') return tokens.success;
  return tokens.primary;
}

// ── Forma que muta (Material 3 Expressive) ─────────────────────────────────

const POINTS = 16;

function generateShape(radius: (theta: number) => number): number[] {
  const cx = 16;
  const cy = 16;
  const delta = (2 * Math.PI) / POINTS;
  const points: Array<{ x: number; y: number }> = [];
  const tangents: Array<{ x: number; y: number }> = [];
  for (let index = 0; index < POINTS; index += 1) {
    const theta = index * delta;
    const r = radius(theta);
    points.push({ x: cx + r * Math.cos(theta), y: cy + r * Math.sin(theta) });
    const derivative = (radius(theta + 0.01) - radius(theta - 0.01)) / 0.02;
    const scaleT = delta / 3;
    tangents.push({
      x: (derivative * Math.cos(theta) - r * Math.sin(theta)) * scaleT,
      y: (derivative * Math.sin(theta) + r * Math.cos(theta)) * scaleT,
    });
  }
  const numbers = [points[0].x, points[0].y];
  for (let index = 0; index < POINTS; index += 1) {
    const next = (index + 1) % POINTS;
    numbers.push(
      points[index].x + tangents[index].x, points[index].y + tangents[index].y,
      points[next].x - tangents[next].x, points[next].y - tangents[next].y,
      points[next].x, points[next].y,
    );
  }
  return numbers;
}

export const MORPH_SHAPES = (() => {
  const circle = generateShape(() => 12);
  const fivePoint = generateShape(theta => 11.5 + 2.8 * Math.cos(5 * theta - Math.PI / 2));
  const pebble = generateShape(theta => 11.5 + 3.4 * Math.cos(2 * theta - 0.7));
  const scallop = generateShape(theta => 11.2 + 2.4 * Math.cos(8 * theta));
  return { circle, sequence: [circle, fivePoint, pebble, scallop, circle] };
})();

export function buildMorphPath(numbers: number[]) {
  'worklet';
  let cursor = 0;
  let path = `M ${numbers[cursor++].toFixed(2)} ${numbers[cursor++].toFixed(2)}`;
  for (let index = 0; index < POINTS; index += 1) {
    path += ` C ${numbers[cursor++].toFixed(2)} ${numbers[cursor++].toFixed(2)}, ${numbers[cursor++].toFixed(2)} ${numbers[cursor++].toFixed(2)}, ${numbers[cursor++].toFixed(2)} ${numbers[cursor++].toFixed(2)}`;
  }
  return `${path} Z`;
}

const CIRCLE_PATH = buildMorphPath(MORPH_SHAPES.circle);
/** cubic-bezier(0.77, 0, 0.175, 1), la curva de la forma en la web. */
export function morphEase(progress: number) {
  'worklet';
  const x1 = 0.77, y1 = 0, x2 = 0.175, y2 = 1;
  const ax = 1 - 3 * x2 + 3 * x1, bx = 3 * x2 - 6 * x1, cx = 3 * x1;
  const ay = 1 - 3 * y2 + 3 * y1, by = 3 * y2 - 6 * y1, cy = 3 * y1;
  let t = progress;
  for (let index = 0; index < 5; index += 1) {
    const derivative = 3 * ax * t * t + 2 * bx * t + cx;
    if (Math.abs(derivative) < 0.0001) break;
    t -= (ax * t * t * t + bx * t * t + cx * t - progress) / derivative;
  }
  t = Math.min(1, Math.max(0, t));
  return ay * t * t * t + by * t * t + cy * t;
}

export function MorphShape({ size = 14, color = 'accent', isPaused = false, isActive = true, style }: {
  size?: number;
  color?: ProgressColor | string;
  isPaused?: boolean;
  isActive?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const fill = useColor(color);
  const danger = color === 'danger' || color === 'destructive';
  const warn = color === 'warning' || color === 'amber';
  const morphMs = danger ? 1600 : warn ? 3200 : 8000;
  const rotationMs = danger ? 3000 : warn ? 6000 : 16000;
  const sequence = MORPH_SHAPES.sequence;
  const phase = useSharedValue(0);
  const rotation = useSharedValue(0);

  const frame = useFrameCallback(info => {
    const delta = Math.min(64, info.timeSincePreviousFrame ?? 0);
    phase.set((phase.value + (delta / morphMs) * 4) % 4);
    rotation.set((rotation.value + (delta / rotationMs) * 360) % 360);
  }, false);

  useEffect(() => {
    frame.setActive(!reduced && isActive && !isPaused);
    if (reduced) {
      phase.set(0);
      rotation.set(0);
    }
  }, [frame, reduced, isActive, isPaused, phase, rotation]);

  const animatedProps = useAnimatedProps(() => {
    const segment = Math.floor(phase.value);
    const progress = morphEase(phase.value - segment);
    const from = sequence[segment] || sequence[0];
    const to = sequence[segment + 1] || sequence[0];
    const numbers = from.map((value, index) => value + (to[index] - value) * progress);
    return { d: buildMorphPath(numbers) };
  });
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size }, style]}>
      <Animated.View style={[{ width: size, height: size }, spin]}>
        <Svg width={size} height={size} viewBox="0 0 32 32">
          {reduced ? <Path d={CIRCLE_PATH} fill={fill} /> : <AnimatedPath animatedProps={animatedProps} fill={fill} />}
        </Svg>
      </Animated.View>
    </View>
  );
}

// ── Progreso ondulado vertical ─────────────────────────────────────────────

export function buildWavePath(length: number, amplitude: number, phase: number, wavelength: number) {
  'worklet';
  if (length <= 2) return '';
  const cx = 10;
  if (amplitude <= 0.02) return `M ${cx} 0 L ${cx} ${length.toFixed(2)}`;
  const step = 3;
  const dampZone = Math.min(28, length * 0.35);
  let d = `M ${cx} 0`;
  const count = Math.ceil(length / step);
  for (let i = 1; i <= count; i += 1) {
    const y = Math.min(length, i * step);
    const inFactor = dampZone > 0 ? Math.min(1, y / dampZone) : 1;
    const outFactor = dampZone > 0 ? Math.min(1, (length - y) / dampZone) : 1;
    const envelope = inFactor * inFactor * (3 - 2 * inFactor) * outFactor * outFactor * (3 - 2 * outFactor);
    const x = cx + amplitude * envelope * Math.sin((2 * Math.PI * (y + phase)) / wavelength);
    d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return `${d} L ${cx} ${length.toFixed(2)}`;
}

export function WavyProgress({ value = 0, color = 'accent', isPaused = false, strokeWidth = 4.5, wavelength = 72, amplitude = 3.5 }: {
  value?: number;
  color?: ProgressColor;
  isPaused?: boolean;
  strokeWidth?: number;
  wavelength?: number;
  amplitude?: number;
}) {
  const tokens = useTokens();
  const reduced = useReducedMotion();
  const stroke = useColor(color);
  const [height, setHeight] = useState(120);
  const pct = Math.min(100, Math.max(0, value));
  const targetLength = Math.max(16, (pct / 100) * height);
  const targetAmplitude = isPaused || reduced ? 0 : amplitude;
  const effectiveWavelength = color === 'danger' ? 36 : color === 'warning' ? 48 : wavelength;
  const cycle = color === 'danger' ? 800 : color === 'warning' ? 1400 : 2800;

  const length = useSharedValue(targetLength);
  const amp = useSharedValue(targetAmplitude);
  const phase = useSharedValue(0);
  const target = useSharedValue({ length: targetLength, amplitude: targetAmplitude, paused: isPaused, wavelength: effectiveWavelength, speed: effectiveWavelength / cycle });

  useEffect(() => {
    target.value = { length: targetLength, amplitude: targetAmplitude, paused: isPaused, wavelength: effectiveWavelength, speed: effectiveWavelength / cycle };
    if (reduced) {
      length.set(targetLength);
      amp.set(0);
    }
  }, [target, targetLength, targetAmplitude, isPaused, effectiveWavelength, cycle, reduced, length, amp]);

  const frame = useFrameCallback(info => {
    const delta = Math.min(64, info.timeSincePreviousFrame ?? 0);
    const goal = target.value;
    if (!goal.paused) phase.set((phase.value + delta * goal.speed) % goal.wavelength);
    const ampDiff = goal.amplitude - amp.value;
    amp.set(Math.abs(ampDiff) > 0.01 ? amp.value + ampDiff * Math.min(1, delta * 0.01) : goal.amplitude);
    if (!goal.paused) {
      const diff = goal.length - length.value;
      length.set(Math.abs(diff) > 0.02 ? length.value + diff * Math.min(1, delta * 0.006) : goal.length);
    }
  }, false);

  useEffect(() => {
    // Sin «Reducir movimiento» el ciclo sigue mientras haya onda o cambios de largo.
    frame.setActive(!reduced);
  }, [frame, reduced]);

  const waveProps = useAnimatedProps(() => ({ d: buildWavePath(length.value, amp.value, phase.value, target.value.wavelength) }));
  const trackProps = useAnimatedProps(() => ({ y1: Math.min(height, Math.max(0, length.value)) }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (next > 10) setHeight(next);
  };

  return (
    <View onLayout={onLayout} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 20, height: '100%', minHeight: 24 }}>
      <Svg width={20} height={height} style={{ overflow: 'visible' }}>
        <AnimatedLine animatedProps={trackProps} x1={10} x2={10} y2={height} stroke={tokens.border50} strokeWidth={strokeWidth} strokeLinecap="round" />
        {pct < 94 ? <Circle cx={10} cy={Math.max(0, height - 1)} r={strokeWidth / 2} fill={tokens.border75} /> : null}
        {reduced
          ? <Path d={buildWavePath(targetLength, 0, 0, effectiveWavelength)} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" fill="none" />
          : <AnimatedPath animatedProps={waveProps} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
      </Svg>
    </View>
  );
}

// ── Pequeños movimientos de styles.css ─────────────────────────────────────

/** .punto-asienta: escala .2 → 1.14 → 1 y aparece, 420 ms. Se reproduce al montarse. */
export const puntoAsienta = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.2 }] },
  60: { opacity: 1, transform: [{ scale: 1.14 }], easing: easing.smoothOut },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: easing.smoothOut },
}).duration(420).reduceMotion(ReduceMotion.System);

/** .renglon-traza: el renglón se traza de arriba abajo, 560 ms tras 120 ms. */
export const renglonTraza = new Keyframe({
  0: { transform: [{ scaleY: 0 }] },
  100: { transform: [{ scaleY: 1 }], easing: easing.smoothOut },
}).duration(560).delay(120).reduceMotion(ReduceMotion.System);

/** Entrada de las vistas (animate-in fade-in [slide-in-from-*]) con su duración. */
export function enterFrom(translateY: number, ms: number) {
  return new Keyframe({
    0: { opacity: 0, transform: [{ translateY }] },
    100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.ease },
  }).duration(ms).reduceMotion(ReduceMotion.System);
}

export const viewEnter = enterFrom(0, 150);
export const homeEnter = enterFrom(0, 200);
export const dockEnter = enterFrom(-8, 250);
export const bannerEnter = enterFrom(-8, 300);
export const floatingEnter = enterFrom(8, 150);

/** animate-pulse: opacidad 1 ↔ .5 cada segundo; quieto con «Reducir movimiento». */
export function Pulse({ children, active = true, style }: { children: ReactNode; active?: boolean; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  const curve = useMemo(() => Easing.bezier(0.4, 0, 0.6, 1), []);
  useEffect(() => {
    if (reduced || !active) {
      opacity.value = 1;
      return;
    }
    opacity.value = withRepeat(withSequence(withTiming(0.5, { duration: 1000, easing: curve }), withTiming(1, { duration: 1000, easing: curve })), -1);
  }, [reduced, active, opacity, curve]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[animated, style]}>{children}</Animated.View>;
}
