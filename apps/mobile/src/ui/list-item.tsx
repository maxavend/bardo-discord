import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { Icon } from './icon';
import { PressableScale } from './pressable';
import { Skeleton } from './skeleton';
import { Text } from './text';

const shortDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' });
export function listDate(value?: string | number | null, fallback = '') {
  if (value == null) return fallback;
  const date = new Date(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00:00' : value);
  return Number.isFinite(date.getTime()) ? shortDate.format(date) : fallback;
}

type ListItemProps = {
  title: string;
  detail?: ReactNode;
  icon?: LucideIcon;
  accent?: boolean;
  end?: ReactNode;
  actions?: ReactNode;
  label?: string;
  hint?: string;
  selected?: boolean;
  last?: boolean;
  chevron?: boolean;
  link?: boolean;
  onPress: () => void;
};

// El menú es hermano del área que abre la fila. VoiceOver y el gesto de
// pulsación no pueden disparar ambas acciones a la vez.
export function ListItem({ title, icon, detail, end, actions, label, hint, onPress,
  selected, last, accent, chevron, link }: ListItemProps) {
  const tokens = useTokens();
  return (
    <View>
      <View className={cn('-mx-2 min-h-14 flex-row items-center rounded-xl', selected && 'bg-muted-50')}>
        <PressableScale onPress={onPress} accessibilityRole={link ? 'link' : 'button'}
          accessibilityLabel={label} accessibilityHint={hint}
          accessibilityState={{ selected }} pressScale={0.99}
          className="min-h-14 min-w-0 flex-1 flex-row items-center gap-2 rounded-xl p-2 active:bg-accent">
          {icon && <View className="w-6 items-center" accessibilityElementsHidden>
            <Icon as={icon} size={19} color={accent || selected ? 'primary' : 'mutedForeground'} />
          </View>}
          <View className="min-w-0 flex-1 gap-0.5">
            <Text weight="semibold" numberOfLines={2} className="text-sm leading-5">{title}</Text>
            {typeof detail === 'string'
              ? detail ? <Text variant="caption" tone="muted" numberOfLines={3}>{detail}</Text> : null
              : detail}
          </View>
          {typeof end === 'string'
            ? end ? <Text variant="caption" tone="muted" numberOfLines={4} className="max-w-[44%] text-right" style={{ fontVariant: ['tabular-nums'] }}>{end}</Text> : null
            : end}
          {chevron && <Icon as={ChevronRight} color="mutedForeground" size={16} />}
        </PressableScale>
        {actions}
      </View>
      {!last && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: tokens.border }} />}
    </View>
  );
}

export function ListSkeleton({ rows = 4, label = 'Cargando' }: { rows?: number; label?: string }) {
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label}>
    {Array.from({ length: rows }, (_, index) => (
      <View key={index} className="min-h-14 flex-row items-center gap-2">
        <View className="w-6 items-center"><Skeleton width={19} height={19} /></View>
        <View className="flex-1 gap-2">
          <Skeleton width={index % 2 ? '55%' : '75%'} height={15} />
          <Skeleton width="39%" height={12} />
        </View>
        <Skeleton width={44} height={12} />
      </View>
    ))}
  </View>;
}
