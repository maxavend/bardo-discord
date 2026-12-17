// Badge (badge.tsx): píldora de 20 px, text-xs medium. Mismas variantes.
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import type { Palette } from '@/theme/tokens';
import { IconContext } from './icon';
import { Text } from './text';

export type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline' | 'ghost' | 'link';

const variantClass: Record<BadgeVariant, string> = {
  default: 'bg-primary',
  secondary: 'bg-secondary',
  destructive: 'bg-destructive-10 dark:bg-destructive-20',
  outline: 'border-border',
  ghost: '',
  link: '',
};
const tone: Record<BadgeVariant, keyof Palette> = {
  default: 'primaryForeground',
  secondary: 'secondaryForeground',
  destructive: 'destructive',
  outline: 'foreground',
  ghost: 'foreground',
  link: 'primary',
};

export interface BadgeProps extends ViewProps {
  variant?: BadgeVariant;
  className?: string;
  children?: ReactNode;
}

export function Badge({ variant = 'default', className, children, ...props }: BadgeProps) {
  const tokens = useTokens();
  const color = tokens[tone[variant]] as string;
  return (
    <View className={cn('h-5 shrink-0 flex-row items-center justify-center gap-1 self-start overflow-hidden rounded-3xl border border-transparent px-2', variantClass[variant], className)} {...props}>
      <IconContext.Provider value={{ color, size: 12 }}>
        {typeof children === 'string' || typeof children === 'number' ? (
          <Text variant="caption" weight="medium" tone="inherit" numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ color }}>
            {children}
          </Text>
        ) : (
          children
        )}
      </IconContext.Provider>
    </View>
  );
}
