// Piezas visuales pequeñas de Tareas (kanban-ui.jsx, kanban-due.jsx): chips de
// etiqueta y proyecto, prioridad, fecha límite, avatar de responsable y el
// selector de color. Mismos tamaños de la web (10.5 / 11 px).
import { Image } from 'expo-image';
import { Folder } from 'lucide-react-native';
import { memo, useEffect, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { channelStore, useChannelState } from '@/core';
import { cn } from '@/lib/cn';
import { duration, easing, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { Badge, Text } from '@/ui';
import {
  dueAccessibilityLabel,
  dueState,
  formatDue,
  hashColor,
  labelHex,
  TAG_COLOR_HEX,
  TAG_COLOR_LABELS,
  TAG_COLORS,
  withAlpha,
  type KanbanCard,
  type KanbanColor,
  type KanbanLabel,
} from './model';

export function TagChip({ tag, wrap = false, className, children }: { tag: KanbanLabel | null | undefined; wrap?: boolean; className?: string; children?: ReactNode }) {
  if (!tag) return null;
  return (
    <View
      accessible={!children}
      accessibilityLabel={`Etiqueta ${tag.name}`}
      className={cn('min-w-0 max-w-full shrink flex-row items-center gap-1 self-start border border-border-75 px-1.5', wrap ? 'rounded-xl' : 'rounded-full', className)}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: labelHex(tag.color) }} />
      <Text
        weight="medium"
        numberOfLines={wrap ? undefined : 1}
        maxFontSizeMultiplier={1.4}
        className="shrink text-foreground"
        style={{ fontSize: 10.5, lineHeight: 15 }}
      >
        {tag.name}
      </Text>
      {children}
    </View>
  );
}

/** El proyecto: carpeta rellena del color, sin borde (kanban-ui.jsx:62-72). */
export function ProjectChip({ project, wrap = false, className }: { project: KanbanLabel | null | undefined; wrap?: boolean; className?: string }) {
  if (!project) return null;
  const color = labelHex(project.color);
  return (
    <View accessible accessibilityLabel={`Proyecto: ${project.name}`} className={cn('min-w-0 max-w-full shrink flex-row items-center gap-1 self-start', className)}>
      <Folder size={12} color={color} fill={color} />
      <Text weight="medium" tone="muted" numberOfLines={wrap ? undefined : 1} maxFontSizeMultiplier={1.4} className="shrink text-11">
        {project.name}
      </Text>
    </View>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  if (priority !== 'high' && priority !== 'urgent') return null;
  return (
    <Badge variant={priority === 'urgent' ? 'destructive' : 'secondary'} accessibilityLabel={priority === 'urgent' ? 'Prioridad urgente' : 'Prioridad alta'}>
      {priority === 'urgent' ? 'Urgente' : 'Alta'}
    </Badge>
  );
}

export function DueChip({ card, today, doneId }: { card: KanbanCard; today: string; doneId: string | null }) {
  if (!card.dueDate) return null;
  const state = dueState(card, today, doneId);
  return (
    <Text
      weight="medium"
      tone={state === 'overdue' ? 'destructive' : state === 'today' ? 'default' : 'muted'}
      accessibilityLabel={dueAccessibilityLabel(card, today, doneId)}
      maxFontSizeMultiplier={1.4}
      className="text-11"
    >
      {formatDue(card.dueDate, today)}
    </Text>
  );
}

const AVATAR_SIZES = { xs: { box: 16, text: 7 }, sm: { box: 20, text: 8.5 }, md: { box: 24, text: 10 } } as const;

function memberAvatarUrl(members: Array<Record<string, unknown>> | undefined, id: string | null | undefined) {
  if (!id) return null;
  const avatar = members?.find(member => String(member.id) === String(id))?.avatar;
  return typeof avatar === 'string' && /^https?:\/\//.test(avatar) ? avatar : null;
}

/** MemberAvatar de Reuniones: foto de Discord o iniciales sobre su color. */
export function MemberAvatar({ id, name, size = 'md' }: { id?: string | null; name: string; size?: keyof typeof AVATAR_SIZES }) {
  const { context } = useChannelState(channelStore);
  const src = memberAvatarUrl(context?.members, id);
  const color = hashColor(id || name);
  const tokens = useTokens();
  const { box, text } = AVATAR_SIZES[size];
  const label = (name || '?').replace(/^[@#]/, '') || '?';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: box, height: box, borderRadius: box / 2, backgroundColor: withAlpha(color, 0.19), overflow: 'hidden' }}
      className="items-center justify-center"
    >
      {src ? (
        <Image source={{ uri: src }} style={{ width: box, height: box }} contentFit="cover" />
      ) : (
        <Text weight="bold" maxFontSizeMultiplier={1} style={{ color: tokens.foreground, fontSize: text, lineHeight: text * 1.15, letterSpacing: -0.2 }}>
          {label.slice(0, 2).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

export const AssigneeAvatar = memo(function AssigneeAvatar({ assignee }: { assignee: KanbanCard['assignee'] }) {
  if (!assignee) return null;
  return <MemberAvatar id={assignee.id} name={assignee.name || '?'} />;
});

function Swatch({ option, selected, compact, onPress }: { option: KanbanColor; selected: boolean; compact: boolean; onPress: () => void }) {
  const tokens = useTokens();
  const motion = useMotion();
  const grow = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    grow.value = withTiming(selected ? 1 : 0, motion.timing(duration.quick, easing.standard));
  }, [selected, grow, motion]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 + grow.value * 0.1 }] }));
  const dot = compact ? 16 : 18;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={TAG_COLOR_LABELS[option]}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      className="size-11 items-center justify-center"
    >
      <Animated.View
        style={[
          { width: dot, height: dot, borderRadius: dot / 2, borderWidth: 2, backgroundColor: TAG_COLOR_HEX[option], borderColor: selected ? tokens.foreground : 'transparent' },
          style,
        ]}
      />
    </Pressable>
  );
}

/** 8 colores de Discord (kanban-ui.jsx:83-105). */
export function ColorPicker({ value, onChange, label, compact = false, className }: { value: string; onChange: (color: KanbanColor) => void; label: string; compact?: boolean; className?: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className={cn('flex-row flex-wrap', className)}>
      {TAG_COLORS.map(option => (
        <Swatch key={option} option={option} compact={compact} selected={value === option} onPress={() => onChange(option)} />
      ))}
    </View>
  );
}
