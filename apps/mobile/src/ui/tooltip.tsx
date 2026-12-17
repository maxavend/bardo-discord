// Tooltip: en la web aparece con hover; en iPhone con pulsación larga del
// disparador y se va solo a los 1.5 s. Animación = tooltipEnter/Exit de motion.ts.
import { useEffect, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated from 'react-native-reanimated';

import { tooltipEnter, tooltipExit } from '@/theme/motion';
import { Text } from './text';

export interface TooltipProps {
  content: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom';
  /** ms visible tras abrirse. */
  hideAfter?: number;
}

export function Tooltip({ content, children, open, onOpenChange, side = 'bottom', hideAfter = 1500 }: TooltipProps) {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => onOpenChange?.(false), hideAfter);
    return () => clearTimeout(timer);
  }, [open, hideAfter, onOpenChange]);

  return (
    <View onLayout={(event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height)} style={{ position: 'relative' }}>
      {children}
      {open ? (
        <Animated.View
          entering={tooltipEnter}
          exiting={tooltipExit}
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={{ position: 'absolute', alignSelf: 'center', zIndex: 50, [side === 'bottom' ? 'top' : 'bottom']: height + 6 }}
        >
          <View className="rounded-md bg-foreground px-3 py-1.5">
            <Text variant="caption" tone="inherit" className="text-background" numberOfLines={2}>
              {content}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}
