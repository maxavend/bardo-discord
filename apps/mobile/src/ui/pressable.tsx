// Pulsación con respuesta física: escala en el hilo de UI (Reanimated) al
// apretar — el equivalente táctil del hover/active de la web. Con «Reducir
// movimiento» no escala: solo baja la opacidad.
import { forwardRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, type PressableProps } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easing, scale as scales } from '@/theme/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
export type PressableRef = ComponentRef<typeof Pressable>;

export interface PressableScaleProps extends Omit<PressableProps, 'children'> {
  /** Escala al apretar (0.97 por defecto, como active:scale-[0.97] de la web). */
  pressScale?: number;
  className?: string;
  children?: ReactNode;
}

export const PressableScale = forwardRef<ComponentRef<typeof Pressable>, PressableScaleProps>(function PressableScale(
  { pressScale = scales.s97, onPressIn, onPressOut, style, disabled, children, ...props },
  ref,
) {
  const reduced = useReducedMotion();
  const pressed = useSharedValue(0);

  const animated = useAnimatedStyle(() => {
    if (reduced) return { opacity: 1 - pressed.value * 0.25 };
    return { transform: [{ scale: 1 - pressed.value * (1 - pressScale) }] };
  });

  return (
    <AnimatedPressable
      ref={ref}
      disabled={disabled}
      accessibilityState={{ disabled: Boolean(disabled), ...(props.accessibilityState || {}) }}
      onPressIn={event => {
        pressed.value = withTiming(1, { duration: duration.micro, easing: easing.smoothOut });
        onPressIn?.(event);
      }}
      onPressOut={event => {
        pressed.value = withTiming(0, { duration: duration.quick, easing: easing.smoothOut });
        onPressOut?.(event);
      }}
      style={[animated, style as never]}
      {...props}
    >
      {children}
    </AnimatedPressable>
  );
});
