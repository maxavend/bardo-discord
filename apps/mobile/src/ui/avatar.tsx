// Avatar (avatar.tsx): círculo con borde sutil; imagen con expo-image y, si no
// hay o falla, iniciales sobre bg-muted. Tamaños: xxs 16, xs 20, sm 24,
// default 32, lg 40 (+ xl 56 para perfil).
import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { Text } from './text';

export type AvatarSize = 'xxs' | 'xs' | 'sm' | 'default' | 'lg' | 'xl';
const px: Record<AvatarSize, number> = { xxs: 16, xs: 20, sm: 24, default: 32, lg: 40, xl: 56 };
const fontPx: Record<AvatarSize, number> = { xxs: 7.5, xs: 9, sm: 12, default: 14, lg: 15, xl: 20 };

/** Iniciales de un nombre de Discord: «Camila Rojas» → «CR», «maxi» → «M». */
export function initials(name: string | null | undefined) {
  const words = String(name || '').trim().split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return '?';
  const letters = words.length === 1 ? [...words[0]].slice(0, 1) : [[...words[0]][0], [...words[words.length - 1]][0]];
  return letters.join('').toLocaleUpperCase('es');
}

export interface AvatarProps extends ViewProps {
  name?: string | null;
  src?: string | null;
  size?: AvatarSize;
  badge?: ReactNode;
  className?: string;
}

export function Avatar({ name, src, size = 'default', badge, className, ...props }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const dimension = px[size];
  const showImage = Boolean(src) && !failed;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={name ? `Avatar de ${name}` : 'Avatar'}
      style={{ width: dimension, height: dimension }}
      className={cn('relative shrink-0 rounded-full', className)}
      {...props}
    >
      <View className="size-full items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
        {showImage ? (
          <Image
            source={{ uri: src! }}
            style={{ width: dimension, height: dimension }}
            contentFit="cover"
            transition={150}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <Text tone="muted" weight="medium" maxFontSizeMultiplier={1} style={{ fontSize: fontPx[size], lineHeight: fontPx[size] * 1.2 }}>
            {initials(name)}
          </Text>
        )}
      </View>
      {badge ? <View className="absolute -right-0.5 -bottom-0.5">{badge}</View> : null}
    </View>
  );
}

export function AvatarBadge({ className }: { className?: string }) {
  return <View className={cn('size-2.5 rounded-full border-2 border-background bg-primary', className)} />;
}

export function AvatarGroup({ children, className, max, size = 'default' }: { children: ReactNode[]; className?: string; max?: number; size?: AvatarSize }) {
  const list = max ? children.slice(0, max) : children;
  const rest = max ? children.length - list.length : 0;
  return (
    <View className={cn('flex-row', className)}>
      {list.map((child, index) => (
        <View key={index} style={{ marginLeft: index ? -px[size] / 4 : 0 }} className="rounded-full border-2 border-background">
          {child}
        </View>
      ))}
      {rest > 0 ? (
        <View style={{ width: px[size] + 4, height: px[size] + 4, marginLeft: -px[size] / 4 }} className="items-center justify-center rounded-full border-2 border-background bg-muted">
          <Text variant="caption" tone="muted">+{rest}</Text>
        </View>
      ) : null}
    </View>
  );
}
