// Tabs (tabs.tsx): lista en píldora (bg-muted, p-1) con indicador deslizante y
// contenido que entra con tabSwap (fundido + 4 px). variant="line" = subrayado.
import * as Haptics from 'expo-haptics';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { View, type LayoutRectangle, type ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';

import { cn } from '@/lib/cn';
import { useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { IconContext } from './icon';
import { PressableScale } from './pressable';
import { SegmentIndicator } from './segment-indicator';
import { Text } from './text';

interface TabsState {
  value: string;
  onValueChange: (value: string) => void;
  variant: 'default' | 'line';
  rects: Record<string, LayoutRectangle>;
  setRect: (value: string, rect: LayoutRectangle) => void;
}
const TabsContext = createContext<TabsState | null>(null);
const useTabs = () => {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.* debe ir dentro de <Tabs>.');
  return ctx;
};

export interface TabsProps extends ViewProps {
  value: string;
  onValueChange: (value: string) => void;
  variant?: 'default' | 'line';
  className?: string;
}

export function Tabs({ value, onValueChange, variant = 'default', className, children, ...props }: TabsProps) {
  const [rects, setRects] = useState<Record<string, LayoutRectangle>>({});
  const setRect = (key: string, rect: LayoutRectangle) =>
    setRects(prev => (prev[key]?.x === rect.x && prev[key]?.width === rect.width && prev[key]?.height === rect.height ? prev : { ...prev, [key]: rect }));
  return (
    <TabsContext.Provider value={{ value, onValueChange, variant, rects, setRect }}>
      <View className={cn('gap-2', className)} {...props}>{children}</View>
    </TabsContext.Provider>
  );
}

export function TabsList({ className, children, accessibilityLabel }: { className?: string; children?: ReactNode; accessibilityLabel?: string }) {
  const { value, variant, rects } = useTabs();
  const rect = rects[value] ?? null;
  const tokens = useTokens();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      className={cn('relative h-11 flex-row items-center self-start', variant === 'line' ? 'gap-1 rounded-none bg-transparent' : 'rounded-full bg-muted', className)}
    >
      {variant === 'default' ? <SegmentIndicator rect={rect} /> : null}
      {variant === 'line' && rect ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: rect.x, width: rect.width, bottom: -1, height: 2, backgroundColor: tokens.foreground }} />
      ) : null}
      {children}
    </View>
  );
}

export function TabsTrigger({ value, children, disabled, className }: { value: string; children?: ReactNode; disabled?: boolean; className?: string }) {
  const tabs = useTabs();
  const tokens = useTokens();
  const selected = tabs.value === value;
  const color = selected ? tokens.foreground : tokens.foreground60;
  return (
    <PressableScale
      accessibilityRole="tab"
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      disabled={disabled}
      onLayout={event => tabs.setRect(value, event.nativeEvent.layout)}
      onPress={() => {
        if (selected) return;
        Haptics.selectionAsync().catch(() => {});
        tabs.onValueChange(value);
      }}
      className={cn('h-full flex-1 flex-row items-center justify-center gap-2 rounded-full px-3', disabled && 'opacity-50', className)}
    >
      <IconContext.Provider value={{ color, size: 16 }}>
        {typeof children === 'string' ? (
          <Text weight="medium" tone="inherit" style={{ color }} numberOfLines={1} maxFontSizeMultiplier={1.4}>{children}</Text>
        ) : children}
      </IconContext.Provider>
    </PressableScale>
  );
}

export function TabsContent({ value, className, children }: { value: string; className?: string; children?: ReactNode }) {
  const tabs = useTabs();
  const { tabSwap } = useMotion();
  if (tabs.value !== value) return null;
  return (
    <Animated.View key={value} entering={tabSwap} style={{ flexGrow: 1 }}>
      <View className={cn('flex-1', className)}>{children}</View>
    </Animated.View>
  );
}
