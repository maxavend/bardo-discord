// Tarjeta del tablero (KanbanCard.jsx). Toda la tarjeta abre el detalle; el asa
// (arriba a la derecha) arrastra — en touch la web también arrastra solo desde
// el asa — y el «⋯» abre el menú nativo. El borde pasa a primary/60 al apretar
// (el hover de la web) y mientras se arrastra.
import { CheckSquare, GripVertical, MessagesSquare } from 'lucide-react-native';
import { memo, useCallback, useMemo } from 'react';
import { Pressable, View, type AccessibilityActionEvent } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Sortable from 'react-native-sortables';

import { cn } from '@/lib/cn';
import { duration, easing, useMotion } from '@/theme/motion';
import { useColorScheme, useTokens } from '@/theme/theme';
import { DropdownMenu, MenuIcon, Text, type MenuItem } from '@/ui';
import { AssigneeAvatar, DueChip, PriorityBadge, ProjectChip, TagChip } from './chips';
import { useKanbanDrag } from './drag-context';
import { cardAccessibilityLabel, subtaskProgress, withAlpha, type KanbanCard as Card, type KanbanColumn, type KanbanLabel } from './model';

export type KeyboardMove = 'up' | 'down' | 'left' | 'right';

interface BodyProps {
  card: Card;
  tagsById: Map<string, KanbanLabel>;
  projectsById: Map<string, KanbanLabel>;
  today: string;
  doneId: string | null;
}

/** Contenido visual de la tarjeta (KanbanCard.jsx:20-58). */
export function KanbanCardBody({ card, tagsById, projectsById, today, doneId }: BodyProps) {
  const tokens = useTokens();
  const { total, done } = subtaskProgress(card);
  const tags = (card.tagIds || []).map(id => tagsById.get(id)).filter(Boolean) as KanbanLabel[];
  const project = card.projectId ? projectsById.get(card.projectId) : null;
  // La primera fila deja sitio al asa y al menú (pr-20).
  return (
    <>
      {project ? <ProjectChip project={project} className="pr-20" /> : null}
      {tags.length > 0 ? (
        <View className={cn('flex-row flex-wrap items-center gap-1', !project && 'pr-20')}>
          {tags.slice(0, 3).map(tag => <TagChip key={tag.id} tag={tag} />)}
          {tags.length > 3 ? <Text tone="muted" maxFontSizeMultiplier={1.4} style={{ fontSize: 10.5 }}>+{tags.length - 3}</Text> : null}
        </View>
      ) : null}
      <Text
        weight="medium"
        numberOfLines={3}
        tone={card.columnId === doneId ? 'muted' : 'default'}
        className={cn('text-sm leading-snug', !project && tags.length === 0 && 'pr-20')}
      >
        {card.title}
      </Text>
      <View className="min-h-6 flex-row items-center gap-2">
        <Text tone="muted" maxFontSizeMultiplier={1.4} className="text-11" style={{ fontVariant: ['tabular-nums'] }}>#{card.number}</Text>
        <PriorityBadge priority={card.priority} />
        <DueChip card={card} today={today} doneId={doneId} />
        {total > 0 ? (
          <View className="flex-row items-center gap-1">
            <CheckSquare size={12} color={done === total ? tokens.primary : tokens.mutedForeground} />
            <Text tone={done === total ? 'primary' : 'muted'} maxFontSizeMultiplier={1.4} className="text-11" style={{ fontVariant: ['tabular-nums'] }}>{done}/{total}</Text>
          </View>
        ) : null}
        {card.threadId ? <MessagesSquare size={12} color={tokens.mutedForeground} /> : null}
        <View className="ml-auto">
          <AssigneeAvatar assignee={card.assignee} />
        </View>
      </View>
    </>
  );
}

interface CardProps extends BodyProps {
  columns: KanbanColumn[];
  onOpen: (id: string) => void;
  onMove: (id: string, columnId: string) => void;
  onArchive: (id: string) => void;
  onOpenThread: ((card: Card) => void) | null;
  onShare: (card: Card) => void;
  onKeyboardMove: (id: string, direction: KeyboardMove) => void;
  onHeight?: (id: string, height: number) => void;
}

function KanbanCardImpl({ card, columns, tagsById, projectsById, today, doneId, onOpen, onMove, onArchive, onOpenThread, onShare, onKeyboardMove, onHeight }: CardProps) {
  const tokens = useTokens();
  const scheme = useColorScheme();
  const motion = useMotion();
  const drag = useKanbanDrag();
  const pressed = useSharedValue(0);
  const rest = withAlpha(tokens.border, 0.6);
  const accent = withAlpha(tokens.primary, 0.6);
  const id = card.id;

  const frame = useAnimatedStyle(() => {
    const active = drag?.activeId.value === id ? 1 : 0;
    const lit = Math.max(pressed.value, active);
    return {
      borderColor: interpolateColor(lit, [0, 1], [rest, accent]),
      opacity: drag?.hiddenId.value === id ? 0 : 1,
    };
  });

  const tags = useMemo(() => (card.tagIds || []).map(tagId => tagsById.get(tagId)?.name).filter(Boolean) as string[], [card.tagIds, tagsById]);
  const project = card.projectId ? projectsById.get(card.projectId)?.name : null;
  const others = columns.filter(column => column.id !== card.columnId);

  const menu: MenuItem[] = [
    ...(others.length
      ? [{ type: 'section' as const, title: 'Mover a', items: others.map(column => ({ label: column.name, icon: 'arrow.left.arrow.right' as const, onSelect: () => onMove(id, column.id) })) }]
      : []),
    { type: 'separator' },
    ...(onOpenThread ? [{ label: card.threadId ? 'Ver hilo en Discord' : 'Crear hilo en Discord', icon: 'bubble.left.and.bubble.right' as const, onSelect: () => onOpenThread(card) }] : []),
    { label: 'Compartir enlace', icon: 'link', onSelect: () => onShare(card) },
    { label: 'Archivar tarea', icon: 'archivebox', onSelect: () => onArchive(id) },
  ];

  const index = columns.findIndex(column => column.id === card.columnId);
  const actions = [
    { name: 'activate', label: 'Abrir' },
    { name: 'up', label: 'Mover arriba' },
    { name: 'down', label: 'Mover abajo' },
    ...(index > 0 ? [{ name: 'left', label: 'Mover a la izquierda' }] : []),
    ...(index < columns.length - 1 ? [{ name: 'right', label: 'Mover a la derecha' }] : []),
    { name: 'archive', label: 'Archivar tarea' },
  ];
  const onAction = useCallback((event: AccessibilityActionEvent) => {
    const name = event.nativeEvent.actionName;
    if (name === 'activate') onOpen(id);
    else if (name === 'archive') onArchive(id);
    else onKeyboardMove(id, name as KeyboardMove);
  }, [id, onOpen, onArchive, onKeyboardMove]);

  return (
    <Animated.View
      onLayout={event => onHeight?.(id, event.nativeEvent.layout.height)}
      style={[
        { borderWidth: 1, borderRadius: 14, borderCurve: 'continuous', boxShadow: scheme === 'dark' ? undefined : '0 1px 2px 0 rgba(0, 0, 0, 0.04)' },
        frame,
      ]}
      className="bg-card"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={cardAccessibilityLabel(card, today, doneId, { project, tags })}
        accessibilityHint="Mantén pulsado el asa para arrastrarla."
        accessibilityActions={actions}
        onAccessibilityAction={onAction}
        onPress={() => onOpen(id)}
        onPressIn={() => {
          pressed.set(withTiming(1, motion.timing(duration.quick, easing.standard)));
        }}
        onPressOut={() => {
          pressed.set(withTiming(0, motion.timing(duration.quick, easing.standard)));
        }}
        className="gap-2 px-3 py-2.5"
      >
        <KanbanCardBody card={card} tagsById={tagsById} projectsById={projectsById} today={today} doneId={doneId} />
      </Pressable>
      <View className="absolute right-0 top-0 flex-row items-center">
        <Sortable.Handle>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="size-11 items-center justify-center rounded-full"
          >
            <GripVertical size={18} color={tokens.mutedForeground} />
          </View>
        </Sortable.Handle>
        <DropdownMenu
          accessibilityLabel={`Más acciones de la tarea #${card.number}`}
          items={menu}
          trigger={<MenuIcon />}
        />
      </View>
    </Animated.View>
  );
}

export const KanbanCardView = memo(KanbanCardImpl);
