import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useColorScheme, useTokens } from '@/theme/theme';
import { libraryColors, radius } from '@/theme/tokens';
import { Icon } from './icon';
import { PressableScale } from './pressable';
import { Text } from './text';

// Controles relacionados, seguidos de una pausa antes de los resultados.
export function LibraryFilters({ children }: { children: ReactNode }) {
  return <View style={{ gap: 16, marginBottom: 20 }}>{children}</View>;
}

export function LibraryPanel({ children, featured, gap = 0, plain = false }: { children: ReactNode; featured?: boolean; gap?: number; plain?: boolean }) {
  const colors = libraryColors[useColorScheme()];
  return <View style={plain ? undefined : { minWidth: 0, padding: 16, gap, borderCurve: 'continuous', borderRadius: radius['3xl'],
    backgroundColor: featured ? colors.featured : colors.panel }}>{children}</View>;
}

// Siluetas de las secciones. Los controles de la app conservan Lucide y SF Symbols.
type Mark = 'calendar' | 'pencil' | 'book' | 'board' | 'document' | 'voice';

function SectionMark({ name }: { name: Mark }) {
  const { primary, foreground } = useTokens();
  const opacity = useColorScheme() === 'dark' ? 0.85 : 0.55;
  const fill = { fill: primary, fillOpacity: opacity };
  const line = { stroke: foreground, strokeWidth: 2, strokeLinecap: 'round' as const, fill: 'none' };
  const marks = {
    calendar: <><Rect x={2} y={4} width={20} height={18} rx={4} {...fill} /><Path d="M7 2v5m10-5v5M7 11h10" {...line} /></>,
    pencil: <><Path d="M2 22l1.3-6.5L15 3l6 6L8.5 21z" fill={foreground} /><Path d="M14 4l2-2a4.24 4.24 0 016 6l-2 2z" fill={primary} /></>,
    book: <><Path d="M2 4Q7 2 12 5Q17 2 22 4v16Q17 18 12 21Q7 18 2 20z" {...fill} /><Path d="M12 5v16" {...line} /></>,
    board: <><Rect x={2} y={2} width={20} height={20} rx={4} {...fill} /><Path d="M9 5v14m6-14v14" {...line} /></>,
    document: <><Path d="M7 1h7l7 7v11a4 4 0 01-4 4H7a4 4 0 01-4-4V5a4 4 0 014-4" {...fill} /><Path d="M14 1v5q0 2 2 2h5" fill={foreground} /><Path d="M8 12h5m-5 4h8" {...line} /></>,
    voice: <><Rect x={7} y={1} width={10} height={15} rx={5} {...fill} /><Path d="M3 11a9 9 0 0018 0M12 20v3" {...line} /></>,
  };
  return <Svg width={18} height={18} viewBox="0 0 24 24" accessible={false}>{marks[name]}</Svg>;
}

export function SectionHeading({ icon, title, count = 0, action }: { icon: Mark; title: string; count?: number; action?: ReactNode }) {
  return (
    <View className="mb-3 min-h-8 flex-row flex-wrap items-center justify-between gap-x-3">
      <View className="min-w-0 max-w-full flex-row items-center gap-2" accessible accessibilityRole="header">
        <SectionMark name={icon} />
        <Text variant="heading" weight="bold" className="shrink" style={{ fontSize: 20, lineHeight: 26, letterSpacing: -0.45 }}>{title}</Text>
        {count > 0 && <Text variant="caption" weight="semibold" className="rounded-full bg-background px-2 py-0.5">{count}</Text>}
      </View>
      {action}
    </View>
  );
}

export function SectionLink({ label, onPress, accessibilityLabel }: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  return <PressableScale accessibilityRole="link" accessibilityLabel={accessibilityLabel ?? label} hitSlop={6}
    className="min-h-8 flex-row items-center gap-0.5" onPress={onPress}>
    <Text variant="small" weight="semibold" tone="muted">{label}</Text>
    <Icon as={ChevronRight} size={14} color="mutedForeground" />
  </PressableScale>;
}

export function GroupHeading({ title, count, overdue = false }: { title: string; count?: number; overdue?: boolean }) {
  return <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
    <Text variant="title" weight="bold" className="shrink tracking-tight" tone={overdue ? 'destructive' : 'default'}>
      {title}<Text variant="title" weight="bold" tone={overdue ? 'destructive' : 'primary'}>.</Text>
    </Text>
    {count != null && <Text variant="caption" weight="medium" tone={overdue ? 'destructive' : 'muted'}>{count}</Text>}
  </View>;
}

export function FeatureRow({ title, detail, action, onPress }: { title: string; detail: string; action: string; onPress: () => void }) {
  return <PressableScale onPress={onPress} pressScale={0.99} accessibilityRole="link"
    accessibilityLabel={[title, detail, action].join(', ')}
    className="-mx-2 min-h-14 flex-row items-center gap-3 rounded-lg p-2 active:bg-accent">
    <View className="min-w-0 flex-1 gap-1">
      <Text variant="heading" weight="bold" numberOfLines={3} style={{ lineHeight: 23, letterSpacing: -0.4 }}>{title}</Text>
      <Text variant="caption" tone="muted">{detail}</Text>
    </View>
    <View className="max-w-[42%] flex-row items-center gap-1">
      <Text variant="small" weight="semibold" tone="primary" className="shrink text-right">{action}</Text>
      <Icon as={ChevronRight} size={15} color="primary" />
    </View>
  </PressableScale>;
}
