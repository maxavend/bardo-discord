// Avatar de una persona o rol en Reuniones (MemberAvatar de la web): foto de
// Discord si se conoce, si no iniciales sobre su color («#» para un rol).
// `stacked` agrega el anillo del color de la tarjeta para avatares superpuestos.
import { Image, View } from 'react-native';

import { Text } from '@/ui';
import { useTokens } from '@/theme/theme';

import { findMemberByName, memberColor, type PlannerMember } from '../people';

const SIZES = { xs: { box: 16, text: 7 }, sm: { box: 20, text: 8.5 }, md: { box: 24, text: 10 } } as const;

export function MemberAvatar({ name = '', member, role = false, size = 'sm', stacked = false, index = 0 }: {
  name?: string;
  member?: PlannerMember | null;
  role?: boolean;
  size?: keyof typeof SIZES | 'xxs';
  stacked?: boolean;
  /** Posición en una fila superpuesta (desplaza a la izquierda). */
  index?: number;
}) {
  const tokens = useTokens();
  const match = role ? null : member || findMemberByName(name);
  const label = match?.globalName || String(name || '').replace(/^[@#]/, '') || '?';
  const color = match?.avatarColor || memberColor(label);
  const { box, text } = SIZES[size === 'xxs' ? 'xs' : size];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: box,
        height: box,
        borderRadius: box / 2,
        backgroundColor: `${color}30`,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        marginLeft: stacked && index > 0 ? -6 : 0,
        borderWidth: stacked ? 2 : 0,
        borderColor: tokens.card,
      }}
    >
      {match?.avatar && !role ? (
        <Image source={{ uri: match.avatar }} style={{ width: box, height: box }} />
      ) : (
        <Text weight="bold" tone="inherit" maxFontSizeMultiplier={1} style={{ color: tokens.foreground, fontSize: text, lineHeight: text + 2 }}>
          {role ? '#' : label.slice(0, 2).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

/** Fila de avatares superpuestos. */
export function AvatarStack({ names, max = 3, resolve }: { names: string[]; max?: number; resolve?: (name: string) => { member?: PlannerMember | null; role?: boolean } }) {
  return (
    <View className="flex-row items-center">
      {names.slice(0, max).map((name, index) => {
        const extra = resolve?.(name) || {};
        return <MemberAvatar key={`${name}-${index}`} name={name} member={extra.member} role={extra.role} stacked index={index} />;
      })}
    </View>
  );
}
