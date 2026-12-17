// Separator + Kbd (separator.tsx).
import { View } from 'react-native';

import { cn } from '@/lib/cn';
import { Text } from './text';

export function Separator({ orientation = 'horizontal', className }: { orientation?: 'horizontal' | 'vertical'; className?: string }) {
  return (
    <View
      accessibilityRole="none"
      importantForAccessibility="no"
      className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'w-px self-stretch', className)}
    />
  );
}

export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <View className={cn('h-5 flex-row items-center gap-1 rounded-sm border border-border bg-muted px-1.5', className)}>
      <Text tone="muted" weight="medium" style={{ fontSize: 10 }}>{children}</Text>
    </View>
  );
}
