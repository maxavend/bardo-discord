// Card (card.tsx): bg-card, rounded-2xl, p-4, gap-3, sombra suave.
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { shadow } from '@/theme/tokens';
import { Text, type TextProps } from './text';

type Box = ViewProps & { className?: string; children?: ReactNode };

export function Card({ className, style, size = 'default', ...props }: Box & { size?: 'default' | 'sm' }) {
  return (
    <View
      style={[{ boxShadow: shadow.card }, style]}
      className={cn('flex-col gap-3 overflow-hidden rounded-2xl bg-card', size === 'sm' ? 'p-3' : 'p-4', className)}
      {...props}
    />
  );
}
export function CardHeader({ className, ...props }: Box) {
  return <View className={cn('gap-1.5', className)} {...props} />;
}
export function CardTitle({ className, ...props }: TextProps) {
  return <Text accessibilityRole="header" variant="title" className={className} {...props} />;
}
export function CardDescription({ className, ...props }: TextProps) {
  return <Text tone="muted" className={className} {...props} />;
}
export function CardAction({ className, ...props }: Box) {
  return <View className={cn('absolute top-3 right-3', className)} {...props} />;
}
export function CardContent({ className, ...props }: Box) {
  return <View className={className} {...props} />;
}
export function CardFooter({ className, ...props }: Box) {
  return <View className={cn('flex-row items-center', className)} {...props} />;
}
