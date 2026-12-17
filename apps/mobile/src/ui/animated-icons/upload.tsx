// UploadIcon (components/ui/animated-icons/upload.tsx): la flecha sube 2 px con
// un resorte {stiffness 200, damping 10, mass 1} y vuelve al soltar. En la web
// lo dispara el hover/foco del botón; aquí, la pulsación (ref.startAnimation al
// apretar, stopAnimation al soltar). Con «Reducir movimiento» queda quieto.
import { forwardRef, useImperativeHandle } from 'react';
import Animated, { useAnimatedProps, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { G, Line, Path, Polyline, type GProps } from 'react-native-svg';

import { spring } from '@/theme/motion';
import { IconSvg, type AnimatedIconHandle, type AnimatedIconProps } from './base';

const AnimatedG = Animated.createAnimatedComponent(G);

export const UploadIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(function UploadIcon(props, ref) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  useImperativeHandle(ref, () => ({
    startAnimation: () => {
      if (!reduced) y.value = withSpring(-2, spring.iconUpload);
    },
    stopAnimation: () => {
      y.value = reduced ? 0 : withSpring(0, spring.iconUpload);
    },
  }), [reduced, y]);
  // Traslación como atributo SVG (lo admite <G> en react-native-svg).
  const arrow = useAnimatedProps<GProps>(() => ({ transform: `translate(0 ${y.value})` }));
  return (
    <IconSvg {...props}>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <AnimatedG animatedProps={arrow}>
        <Polyline points="17 8 12 3 7 8" />
        <Line x1="12" x2="12" y1="3" y2="15" />
      </AnimatedG>
    </IconSvg>
  );
});
