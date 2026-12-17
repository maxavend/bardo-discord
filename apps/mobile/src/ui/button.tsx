// Button: misma API que activity-app/src/components/ui/button.tsx
// (variant: default | outline | secondary | ghost | destructive | link;
//  size: default | xs | sm | lg | icon | icon-xs | icon-sm | icon-lg).
// Hover de la web → estado presionado (active:) + escala en el hilo de UI.
// Los hijos string se envuelven en <Text>; los íconos (<Icon as={…} />) heredan
// color y tamaño por IconContext.
import { Children, forwardRef, isValidElement, type ReactNode } from 'react';
import { ActivityIndicator } from 'react-native';
import * as Haptics from 'expo-haptics';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import type { Palette } from '@/theme/tokens';
import { control } from './control';
import { IconContext } from './icon';
import { PressableScale, type PressableRef, type PressableScaleProps } from './pressable';
import { Text } from './text';

export type ButtonVariant = 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link';
export type ButtonSize = 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg';

const base = 'flex-row shrink-0 items-center justify-center rounded-4xl border border-transparent';

const variantClass: Record<ButtonVariant, string> = {
  default: 'bg-primary active:bg-primary-80',
  outline: 'border-border bg-background active:bg-muted dark:bg-transparent dark:active:bg-input-30',
  secondary: 'bg-secondary active:bg-secondary-hover',
  ghost: 'active:bg-muted dark:active:bg-muted-50',
  destructive: 'bg-destructive-10 active:bg-destructive-20 dark:bg-destructive-20 dark:active:bg-destructive-30',
  link: '',
};

const textTone: Record<ButtonVariant, keyof Palette> = {
  default: 'primaryForeground',
  outline: 'foreground',
  secondary: 'secondaryForeground',
  ghost: 'foreground',
  destructive: 'destructive',
  link: 'primary',
};

// Los tamaños heredados solo cambian el relleno horizontal. El círculo
// y la altura de fila coinciden con los controles SwiftUI de las barras.
const action = 'max-w-full min-h-11 gap-2';
const icon = 'size-11 p-0';
const sizeClass: Record<ButtonSize, string> = {
  default: action + ' px-4', xs: action + ' px-2', sm: action + ' px-3', lg: action + ' px-5',
  icon, 'icon-xs': icon, 'icon-sm': icon, 'icon-lg': icon,
};

export const iconSize: Record<ButtonSize, number> = {
  default: control.inlineGlyph, xs: control.inlineGlyph, sm: control.inlineGlyph, lg: control.inlineGlyph,
  icon: control.glyph, 'icon-xs': control.glyph, 'icon-sm': control.glyph, 'icon-lg': control.glyph,
};

export function buttonVariants({ variant = 'default', size = 'default', className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(base, variantClass[variant], sizeClass[size], className);
}

export interface ButtonProps extends Omit<PressableScaleProps, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
  /** Muestra un indicador y deshabilita el botón. */
  loading?: boolean;
  /** Vibración leve al pulsar (acciones principales). */
  haptic?: boolean;
  textClassName?: string;
  className?: string;
}

export const Button = forwardRef<PressableRef, ButtonProps>(function Button(
  { variant = 'default', size = 'default', accessibilityState, children, loading, haptic, disabled, className, textClassName, onPress, accessibilityLabel, ...props },
  ref,
) {
  const tokens = useTokens();
  const color = tokens[textTone[variant]] as string;
  const isDisabled = Boolean(disabled || loading);
  const label = accessibilityLabel ?? (typeof children === 'string' ? children : undefined);

  return (
    <PressableScale
      ref={ref}
      accessibilityRole={variant === 'link' ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityState={{ ...accessibilityState, disabled: isDisabled || accessibilityState?.disabled, busy: Boolean(loading) || accessibilityState?.busy }}
      disabled={isDisabled}
      className={cn(buttonVariants({ variant, size }), isDisabled && 'opacity-50', className)}
      onPress={event => {
        if (haptic) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress?.(event);
      }}
      {...props}
    >
      <IconContext.Provider value={{ color, size: iconSize[size] }}>
        {loading ? <ActivityIndicator size="small" color={color} /> : null}
        {Children.map(children, child =>
          typeof child === 'string' || typeof child === 'number' ? (
            <Text
              variant="body"
              weight="medium"
              tone="inherit"
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
              style={{ color }}
              className={cn('shrink text-15', variant === 'link' && 'underline', textClassName)}
            >
              {child}
            </Text>
          ) : isValidElement(child) ? child : null,
        )}
      </IconContext.Provider>
    </PressableScale>
  );
});
