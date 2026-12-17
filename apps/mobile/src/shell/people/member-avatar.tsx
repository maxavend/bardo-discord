// MemberAvatar de la web: foto de Discord si se conoce a la persona; si no,
// iniciales sobre su color («#» para un rol). xs para chips, sm junto a texto
// chico, md para listas y tarjetas. `stacked` agrega un anillo del color de la
// tarjeta para separar avatares superpuestos.
import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';

import { cn } from '@/lib/cn';
import { Text } from '@/ui';
import { useTokens } from '@/theme/theme';
import { findMemberByName, memberColor, type DirectoryMember } from './directory';

export type MemberAvatarSize = 'xxs' | 'xs' | 'sm' | 'md';
const SIZES: Record<'xs' | 'sm' | 'md', { box: number; text: number }> = {
  xs: { box: 16, text: 7 },
  sm: { box: 20, text: 8.5 },
  md: { box: 24, text: 10 },
};

export interface MemberAvatarProps {
  name?: string | null;
  member?: Partial<DirectoryMember> | null;
  role?: boolean;
  size?: MemberAvatarSize;
  stacked?: boolean;
  className?: string;
}

export function MemberAvatar({ name = '', member, role = false, size = 'sm', stacked = false, className }: MemberAvatarProps) {
  const [failed, setFailed] = useState(false);
  const tokens = useTokens();
  // Siempre se busca en el directorio, para que la persona conserve su color.
  const match = role ? null : member || findMemberByName(name);
  const label = match?.globalName || String(name || '').replace(/^[@#]/, '') || '?';
  const color = match?.avatarColor || memberColor(label);
  const { box, text } = SIZES[size === 'xxs' ? 'xs' : size];
  const photo = !role && match?.avatar && !failed ? match.avatar : null;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ width: box, height: box, borderRadius: box / 2, backgroundColor: `${color}30` }}
      className={cn('shrink-0 items-center justify-center overflow-hidden', stacked && 'border-2 border-card', className)}
    >
      {photo ? (
        <Image
          source={{ uri: photo }}
          style={{ width: box, height: box }}
          contentFit="cover"
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text weight="bold" tone="inherit" maxFontSizeMultiplier={1} style={{ color: tokens.foreground, fontSize: text, lineHeight: text * 1.15, letterSpacing: -0.2 }}>
          {role ? '#' : label.slice(0, 2).toUpperCase()}
        </Text>
      )}
    </View>
  );
}
