// Toggle + ToggleGroup (toggle.tsx, toggle-group.tsx): selección única o
// múltiple; en única, el fondo activo se desliza con SegmentIndicator.
import * as Haptics from 'expo-haptics';
import { Children, isValidElement, useState, type ReactNode } from 'react';
import { View, type LayoutRectangle } from 'react-native';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { control } from './control';
import { IconContext } from './icon';
import { PressableScale } from './pressable';
import { SegmentIndicator } from './segment-indicator';
import { Text } from './text';

export type ToggleSize = 'default' | 'sm' | 'lg';
const sizeClass: Record<ToggleSize, string> = { default: 'min-h-11 min-w-11 px-3', sm: 'min-h-11 min-w-11 px-2', lg: 'min-h-11 min-w-11 px-4' };

export interface ToggleProps {
  pressed: boolean;
  onPressedChange?: (pressed: boolean) => void;
  variant?: 'default' | 'outline';
  size?: ToggleSize;
  disabled?: boolean;
  accessibilityLabel?: string;
  className?: string;
  children?: ReactNode;
  /** Interno: el grupo pinta el fondo con el indicador. */
  indicatorManaged?: boolean;
  onLayout?: (rect: LayoutRectangle) => void;
}

export function Toggle({ pressed, onPressedChange, variant = 'default', size = 'default', disabled, accessibilityLabel, className, children, indicatorManaged, onLayout }: ToggleProps) {
  const tokens = useTokens();
  const color = pressed ? tokens.foreground : tokens.mutedForeground;
  return (
    <PressableScale
      accessibilityRole="togglebutton"
      accessibilityLabel={accessibilityLabel ?? (typeof children === 'string' ? children : undefined)}
      accessibilityState={{ selected: pressed, disabled: Boolean(disabled) }}
      disabled={disabled}
      onLayout={event => onLayout?.(event.nativeEvent.layout)}
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onPressedChange?.(!pressed);
      }}
      className={cn(
        'flex-row items-center justify-center gap-1 rounded-3xl',
        sizeClass[size],
        variant === 'outline' && 'border border-input',
        pressed && !indicatorManaged && 'bg-muted',
        disabled && 'opacity-50',
        className,
      )}
    >
      <IconContext.Provider value={{ color, size: control.glyph }}>
        {Children.map(children, child =>
          typeof child === 'string' ? (
            <Text weight="medium" tone="inherit" style={{ color }} numberOfLines={1} maxFontSizeMultiplier={1.4}>{child}</Text>
          ) : isValidElement(child) ? child : null,
        )}
      </IconContext.Provider>
    </PressableScale>
  );
}

export interface ToggleGroupItem<V extends string> {
  value: V;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

type Single<V extends string> = { type?: 'single'; value: V | null; onValueChange: (value: V) => void };
type Multiple<V extends string> = { type: 'multiple'; value: V[]; onValueChange: (value: V[]) => void };

export type ToggleGroupProps<V extends string> = (Single<V> | Multiple<V>) & {
  items: ToggleGroupItem<V>[];
  variant?: 'default' | 'outline';
  size?: ToggleSize;
  /** Separación entre opciones (0 = unidas). */
  spacing?: number;
  /** Solo ícono (la etiqueta queda como nombre accesible). */
  iconOnly?: boolean;
  accessibilityLabel?: string;
  className?: string;
};

export function ToggleGroup<V extends string>(props: ToggleGroupProps<V>) {
  const { items, variant = 'default', size = 'default', spacing = 0, iconOnly, accessibilityLabel, className } = props;
  const [rects, setRects] = useState<Record<string, LayoutRectangle>>({});
  const single = props.type !== 'multiple';
  const isOn = (value: V) => (single ? (props as Single<V>).value === value : (props as Multiple<V>).value.includes(value));
  const activeRect = single && (props as Single<V>).value ? rects[(props as Single<V>).value as string] ?? null : null;

  return (
    <View
      accessibilityRole={single ? 'radiogroup' : 'toolbar'}
      accessibilityLabel={accessibilityLabel}
      style={{ gap: spacing * 4 }}
      className={cn('relative flex-row items-center self-start', variant === 'outline' && spacing === 0 && 'rounded-3xl border border-input', className)}
    >
      {single ? <SegmentIndicator rect={activeRect} appearance="toggle" radius={22} /> : null}
      {items.map(item => (
        <Toggle
          key={item.value}
          pressed={isOn(item.value)}
          size={size}
          disabled={item.disabled}
          indicatorManaged={single}
          accessibilityLabel={item.label}
          onLayout={rect => setRects(prev => (prev[item.value]?.x === rect.x && prev[item.value]?.width === rect.width ? prev : { ...prev, [item.value]: rect }))}
          onPressedChange={() => {
            if (single) (props as Single<V>).onValueChange(item.value);
            else {
              const current = (props as Multiple<V>).value;
              (props as Multiple<V>).onValueChange(current.includes(item.value) ? current.filter(v => v !== item.value) : [...current, item.value]);
            }
          }}
        >
          {item.icon}
          {!iconOnly ? item.label : null}
        </Toggle>
      ))}
    </View>
  );
}
