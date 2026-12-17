// Los dos segmentados de la biblioteca con indicador deslizante
// (SegmentIndicator: 350 ms, curva bounce; la primera vez aparece en su sitio):
// - espacios «Este canal» / «Personal» (.docs-spaces, píldora con contador);
// - «Activos (n)» / «Archivados (n)» (grupo compacto de radio md).
import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View, type LayoutRectangle } from 'react-native';

import { cn } from '@/lib/cn';
import { Icon, SegmentIndicator, Text } from '@/ui';

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  /** Contador tabular junto a la etiqueta (espacios). */
  count?: number | null;
  /** Nombre accesible si difiere de la etiqueta. */
  accessibilityLabel?: string;
}

export function DocsSegmented<T extends string>({
  options,
  value,
  onChange,
  variant,
  accessibilityLabel,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  variant: 'spaces' | 'status';
  accessibilityLabel: string;
}) {
  const [rects, setRects] = useState<Partial<Record<T, LayoutRectangle>>>({});
  const measured = rects[value];
  // onLayout mide desde el borde exterior del grupo; el indicador absoluto parte
  // dentro del borde de 1 px.
  const active = useMemo(() => (measured ? { ...measured, x: measured.x - 1, y: measured.y - 1 } : null), [measured]);
  const spaces = variant === 'spaces';

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      className={cn(
        'flex-row self-start border',
        spaces ? 'gap-1 rounded-full border-border-60 bg-muted-60 p-[3px]' : 'gap-1.5 rounded-lg border-border-50 bg-muted-60 p-0.5',
      )}
    >
      <SegmentIndicator rect={active} radius={spaces ? 9999 : 8} />
      {options.map(option => {
        const selected = option.id === value;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={option.accessibilityLabel ?? (option.count != null ? `${option.label}, ${option.count}` : option.label)}
            hitSlop={spaces ? 6 : 8}
            onLayout={event => {
              const layout = event.nativeEvent.layout;
              setRects(previous => ({ ...previous, [option.id]: layout }));
            }}
            onPress={() => {
              if (selected) return;
              Haptics.selectionAsync().catch(() => {});
              onChange(option.id);
            }}
            className={cn('flex-row items-center', spaces ? 'min-h-8 gap-1.5 rounded-full px-3.5 py-1' : 'rounded-md px-3 py-1')}
          >
            {option.icon ? <Icon as={option.icon} size={14} color={selected ? 'foreground' : 'mutedForeground'} /> : null}
            <Text
              variant={spaces ? 'body' : 'caption'}
              weight={spaces ? 'semibold' : 'medium'}
              tone={selected ? 'default' : 'muted'}
              maxFontSizeMultiplier={1.4}
            >
              {option.label}
            </Text>
            {spaces && option.count != null ? (
              <Text variant="caption" weight="medium" tone="muted" style={{ fontVariant: ['tabular-nums'] }} maxFontSizeMultiplier={1.4}>
                {option.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
