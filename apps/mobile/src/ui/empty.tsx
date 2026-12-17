// Empty (empty.tsx): estado vacío con borde punteado, ícono en caja muted,
// título, descripción y acciones.
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { IconContext } from './icon';
import { Text, type TextProps } from './text';

type Box = ViewProps & { className?: string; children?: ReactNode };

export function Empty({ className, ...props }: Box) {
  return <View className={cn('w-full min-w-0 flex-1 items-center justify-center gap-4 rounded-2xl border border-dashed border-border p-8', className)} {...props} />;
}
export function EmptyHeader({ className, ...props }: Box) {
  return <View className={cn('max-w-sm items-center gap-2', className)} {...props} />;
}
export function EmptyMedia({ variant = 'icon', className, children, ...props }: Box & { variant?: 'default' | 'icon' }) {
  const tokens = useTokens();
  return (
    <IconContext.Provider value={{ color: tokens.foreground, size: 24 }}>
      <View className={cn('mb-2 shrink-0 items-center justify-center', variant === 'icon' && 'size-12 rounded-2xl bg-muted', className)} {...props}>
        {children}
      </View>
    </IconContext.Provider>
  );
}
export function EmptyTitle({ className, ...props }: TextProps) {
  return <Text accessibilityRole="header" variant="title" className={cn('text-center', className)} {...props} />;
}
export function EmptyDescription({ className, ...props }: TextProps) {
  return <Text tone="muted" className={cn('text-center leading-relaxed', className)} {...props} />;
}
export function EmptyContent({ className, ...props }: Box) {
  return <View className={cn('w-full max-w-sm items-center gap-4', className)} {...props} />;
}
