// VoicePanelSize.jsx: mide el contenido y anima el alto (250 ms, smooth-out)
// cuando cambia lo que hay dentro; si cambió el ancho (rotación, iPad), sigue el
// tamaño sin animar. EQUIPO: voice.
import { useRef, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easing, useMotion } from '@/theme/motion';

export function PanelSize({ children, clip = true }: { children: ReactNode; clip?: boolean }) {
  const { reduced } = useMotion();
  const height = useSharedValue(-1);
  const previousWidth = useRef(0);
  const style = useAnimatedStyle(() => (height.value < 0 ? {} : { height: height.value }));

  return (
    <Animated.View style={[{ overflow: clip ? 'hidden' : 'visible' }, style]}>
      <View
        onLayout={event => {
          const { width, height: next } = event.nativeEvent.layout;
          if (!width) return;
          const tween = !reduced && width === previousWidth.current && height.value >= 0;
          height.set(tween ? withTiming(next, { duration: duration.fast, easing: easing.smoothOut }) : next);
          previousWidth.current = width;
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}
