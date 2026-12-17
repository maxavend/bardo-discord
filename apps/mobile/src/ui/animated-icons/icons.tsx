import { forwardRef } from 'react';
import { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Animated from 'react-native-reanimated';
import { Circle, Path, Rect, type CircleProps, type RectProps } from 'react-native-svg';

import { DrawPath, IconSvg, useIconProgress, type AnimatedIconHandle, type AnimatedIconProps } from './base';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Inicio: la puerta se redibuja. */
export const HomeIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function HomeIcon(props, ref) {
  const progress = useIconProgress(ref, props.play, 450);
  return (
    <IconSvg {...props}>
      <Path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <DrawPath d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" progress={progress} length={24} />
    </IconSvg>
  );
});

/** Documentos: las líneas del texto se escriben una tras otra. */
export const FileTextIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function FileTextIcon(props, ref) {
  const progress = useIconProgress(ref, props.play, 700);
  return (
    <IconSvg {...props}>
      <Path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <Path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <DrawPath d="M10 9H8" progress={progress} length={2} delay={0} span={0.4} />
      <DrawPath d="M16 13H8" progress={progress} length={8} delay={0.2} span={0.4} />
      <DrawPath d="M16 17H8" progress={progress} length={8} delay={0.4} span={0.4} />
    </IconSvg>
  );
});

/** Tareas: las columnas se trazan. */
export const Columns3Icon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function Columns3Icon(props, ref) {
  const progress = useIconProgress(ref, props.play, 600);
  return (
    <IconSvg {...props}>
      <Rect x={3} y={3} width={18} height={18} rx={2} />
      <DrawPath d="M9 3v18" progress={progress} length={18} span={0.7} />
      <DrawPath d="M15 3v18" progress={progress} length={18} delay={0.3} span={0.7} />
    </IconSvg>
  );
});

function Capsule({ progress }: { progress: SharedValue<number> }) {
  const animatedProps = useAnimatedProps<RectProps>(() => ({ y: 2 - Math.sin(progress.value * Math.PI) * 1.5 }));
  return <AnimatedRect x={9} width={6} height={13} rx={3} animatedProps={animatedProps} />;
}

/** Voz: la cápsula del micrófono sube y vuelve. */
export const MicIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function MicIcon(props, ref) {
  const progress = useIconProgress(ref, props.play, 400);
  return (
    <IconSvg {...props}>
      <Path d="M12 19v3" />
      <Path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <Capsule progress={progress} />
    </IconSvg>
  );
});

const DOTS = [
  { cx: 8, cy: 14 }, { cx: 12, cy: 14 }, { cx: 16, cy: 14 },
  { cx: 8, cy: 18 }, { cx: 12, cy: 18 }, { cx: 16, cy: 18 },
];

function Dot({ cx, cy, index, progress }: { cx: number; cy: number; index: number; progress: SharedValue<number> }) {
  const animatedProps = useAnimatedProps<CircleProps>(() => {
    const local = Math.min(1, Math.max(0, (progress.value - index * 0.1) / 0.4));
    return { opacity: 1 - 0.7 * Math.sin(local * Math.PI) };
  });
  return <AnimatedCircle cx={cx} cy={cy} r={0.6} fill="currentColor" animatedProps={animatedProps} />;
}

/** Reuniones: los días parpadean en ola. */
export const CalendarDaysIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function CalendarDaysIcon(props, ref) {
  const progress = useIconProgress(ref, props.play, 900);
  return (
    <IconSvg {...props}>
      <Path d="M8 2v4" />
      <Path d="M16 2v4" />
      <Rect x={3} y={4} width={18} height={18} rx={2} />
      <Path d="M3 10h18" />
      {DOTS.map((dot, index) => <Dot key={index} {...dot} index={index} progress={progress} />)}
    </IconSvg>
  );
});

/** Hecho: el check se dibuja. */
export const CircleCheckIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function CircleCheckIcon(props, ref) {
  const progress = useIconProgress(ref, props.play, 400);
  return (
    <IconSvg {...props}>
      <Circle cx={12} cy={12} r={10} />
      <DrawPath d="m9 12 2 2 4-4" progress={progress} length={9} />
    </IconSvg>
  );
});
