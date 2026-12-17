// Columna del tablero (KanbanColumn.jsx): cabecera con menú, lista de tarjetas
// con su propio scroll (reordenar dentro de la columna con
// react-native-sortables), vacío y alta rápida. Bajo el dedo en un arrastre
// entre columnas: anillo primary/30 al instante y línea de inserción.
import { CheckCircle2, Plus } from 'lucide-react-native';
import { memo, useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { TextInput, View } from 'react-native';
import Animated, { useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import Sortable, { type SortableGridDragEndParams, type DragMoveParams, type DragStartParams, type SortableGridRenderItem } from 'react-native-sortables';

import { KANBAN_LIMITS } from '@bardo/shared/kanban/kanban-shared.js';
import { ScrollFades } from '@/ui/scroll-fades';
import { libraryColors } from '@/theme/tokens';
import { useColorScheme, useTokens } from '@/theme/theme';
import { Button, DropdownMenu, MenuIcon, Icon, Input, Text, type MenuItem } from '@/ui';
import { KanbanCardView, type KeyboardMove } from './card';
import { CARD_GAP, useKanbanDrag, type ColumnGeometry } from './drag-context';
import { emptyColumnText, withAlpha, type KanbanCard, type KanbanColumn as Column, type KanbanLabel } from './model';

type DragEndParams = SortableGridDragEndParams<KanbanCard>;

export interface ColumnActions {
  onRename: (column: Column) => void;
  onSetDone: (id: string) => void;
  onMoveColumn: (id: string, delta: number) => void;
  onDelete: (column: Column) => void;
}

/** Alta rápida (KanbanColumn.jsx:19-99). Enter crea y deja el campo abierto. */
function QuickAddCard({ columnId, columnName, active, onActiveChange, onCreate }: {
  columnId: string;
  columnName: string;
  active: boolean;
  onActiveChange: (id: string | null) => void;
  onCreate: (columnId: string, title: string) => void;
}) {
  const [title, setTitle] = useState('');
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (active) requestAnimationFrame(() => inputRef.current?.focus());
  }, [active]);

  if (!active) {
    return (
      <Button variant="ghost" size="xs" onPress={() => onActiveChange(columnId)} className="justify-start" textClassName="text-muted-foreground" accessibilityLabel={`Agregar tarea en ${columnName}`}>
        <Icon as={Plus} color="mutedForeground" />
        Agregar tarea
      </Button>
    );
  }

  const submit = () => {
    const value = title.trim();
    if (!value) return;
    onCreate(columnId, value.slice(0, KANBAN_LIMITS.title));
    setTitle('');
  };
  const close = () => {
    setTitle('');
    onActiveChange(null);
  };

  return (
    <View className="gap-1.5">
      <Input
        ref={inputRef}
        value={title}
        maxLength={KANBAN_LIMITS.title}
        onChangeText={setTitle}
        onSubmitEditing={submit}
        submitBehavior="submit"
        returnKeyType="done"
        onBlur={() => {
          if (!title.trim()) onActiveChange(null);
        }}
        placeholder="¿Qué hay que hacer?"
        accessibilityLabel={`Nueva tarea en ${columnName}`}
      />
      <View className="flex-row items-center gap-1.5">
        <Button disabled={!title.trim()} onPress={submit}>Agregar</Button>
        <Button variant="ghost" textClassName="text-muted-foreground" onPress={close}>Cancelar</Button>
      </View>
    </View>
  );
}

function ColumnMenu({ column, index, columnCount, actions }: { column: Column; index: number; columnCount: number; actions: ColumnActions }) {
  const items: MenuItem[] = [
    { label: 'Renombrar', icon: 'pencil', onSelect: () => actions.onRename(column) },
    ...(!column.isDone ? [{ label: 'Usar como columna «Hecho»', icon: 'checkmark.circle' as const, onSelect: () => actions.onSetDone(column.id) }] : []),
    { label: 'Mover a la izquierda', icon: 'arrow.left', disabled: index === 0, onSelect: () => actions.onMoveColumn(column.id, -1) },
    { label: 'Mover a la derecha', icon: 'arrow.right', disabled: index === columnCount - 1, onSelect: () => actions.onMoveColumn(column.id, 1) },
    { type: 'separator' },
    {
      label: column.isDone ? 'La columna «Hecho» no se puede eliminar' : 'Eliminar columna',
      icon: 'trash',
      destructive: true,
      disabled: column.isDone || columnCount <= 1,
      onSelect: () => actions.onDelete(column),
    },
  ];
  return (
    <DropdownMenu
      accessibilityLabel={`Opciones de la columna ${column.name}`}
      items={items}
      trigger={<MenuIcon />}
    />
  );
}

export interface ColumnDragHandlers {
  onDragStart: (params: DragStartParams) => void;
  onDragMove: (params: DragMoveParams) => void;
  onDragEnd: (columnId: string, params: DragEndParams) => void;
  dropAnimationDuration: SharedValue<number>;
}

interface ColumnProps {
  column: Column;
  index: number;
  columnCount: number;
  cards: KanbanCard[];
  remaining: number;
  onMore: () => void;
  totalCount: number;
  columns: Column[];
  tagsById: Map<string, KanbanLabel>;
  projectsById: Map<string, KanbanLabel>;
  today: string;
  doneId: string | null;
  maxHeight: number;
  filtered: boolean;
  quickAddActive: boolean;
  onQuickAddChange: (id: string | null) => void;
  onCreate: (columnId: string, title: string) => void;
  onOpenCard: (id: string) => void;
  onMoveCard: (id: string, columnId: string) => void;
  onArchiveCard: (id: string) => void;
  onOpenThread: ((card: KanbanCard) => void) | null;
  onShare: (card: KanbanCard) => void;
  onKeyboardMove: (id: string, direction: KeyboardMove) => void;
  columnActions: ColumnActions;
  dragHandlers: ColumnDragHandlers;
  onGeometry: (columnId: string, patch: Partial<ColumnGeometry>) => void;
  /** Recibe la función que lleva la lista al final (tras crear una tarea). */
  registerScrollToEnd?: (columnId: string, scrollToEnd: (() => void) | null) => void;
}

function KanbanColumnImpl(props: ColumnProps) {
  const {
    column, index, columnCount, cards, remaining, onMore, totalCount, columns, tagsById, projectsById, today, doneId, maxHeight, filtered,
    quickAddActive, onQuickAddChange, onCreate, onOpenCard, onMoveCard, onArchiveCard, onOpenThread, onShare, onKeyboardMove,
    columnActions, dragHandlers, onGeometry, registerScrollToEnd,
  } = props;
  const tokens = useTokens();
  const surface = libraryColors[useColorScheme()].panel;
  const drag = useKanbanDrag();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const heightsRef = useRef<Record<string, number>>({});
  const id = column.id;
  const ids = cards.map(card => card.id);
  const idsKey = ids.join('|');

  // Altos en orden visible para calcular dónde cae la tarjeta que llega de otra columna.
  const publishHeights = useCallback(() => {
    if (!drag) return;
    const order = idsKey ? idsKey.split('|') : [];
    const heights = order.map(cardId => heightsRef.current[cardId] ?? 64);
    drag.heights.set({ ...drag.heights.value, [id]: { ids: order, heights } });
  }, [drag, id, idsKey]);
  useEffect(publishHeights, [publishHeights]);
  const onHeight = useCallback((cardId: string, height: number) => {
    if (heightsRef.current[cardId] === height) return;
    heightsRef.current[cardId] = height;
    publishHeights();
  }, [publishHeights]);

  const offset = useSharedValue(0);
  const viewport = useSharedValue(0);
  const content = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler(event => {
    offset.value = event.contentOffset.y;
    if (!drag) return;
    drag.columnScroll.set({ ...drag.columnScroll.value, [id]: event.contentOffset.y });
  });

  useEffect(() => {
    registerScrollToEnd?.(id, () => requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true })));
    return () => registerScrollToEnd?.(id, null);
  }, [id, registerScrollToEnd, scrollRef]);

  const ring = withAlpha(tokens.ring, 0.3);
  const frame = useAnimatedStyle(() => ({
    // Sin transición, como ring-2 de la web.
    borderColor: drag && drag.activeId.value && drag.hoveredColumnId.value === id ? ring : 'transparent',
  }));
  const indicator = useAnimatedStyle(() => {
    const visible = Boolean(drag && drag.activeId.value && drag.hoveredColumnId.value === id && drag.sourceColumnId.value !== id);
    return { opacity: visible ? 1 : 0, transform: [{ translateY: drag ? drag.indicatorY.value : 0 }] };
  });

  const renderItem = useCallback<SortableGridRenderItem<KanbanCard>>(({ item }) => (
    <KanbanCardView
      card={item}
      columns={columns}
      tagsById={tagsById}
      projectsById={projectsById}
      today={today}
      doneId={doneId}
      onOpen={onOpenCard}
      onMove={onMoveCard}
      onArchive={onArchiveCard}
      onOpenThread={onOpenThread}
      onShare={onShare}
      onKeyboardMove={onKeyboardMove}
      onHeight={onHeight}
    />
  ), [columns, tagsById, projectsById, today, doneId, onOpenCard, onMoveCard, onArchiveCard, onOpenThread, onShare, onKeyboardMove, onHeight]);

  const handleEnd = dragHandlers.onDragEnd;
  const onDragEnd = useCallback((params: DragEndParams) => {
    'worklet';
    handleEnd(id, params);
  }, [handleEnd, id]);

  // Al editar, mantener el campo al alcance del pulgar y por encima del
  // teclado incluso cuando la columna tiene más tarjetas de las que caben.
  const quickAdd = !column.isDone && (
    <QuickAddCard
      key={id}
      columnId={id}
      columnName={column.name}
      active={quickAddActive}
      onActiveChange={onQuickAddChange}
      onCreate={onCreate}
    />
  );

  return (
    <Animated.View
      accessibilityLabel={column.name}
      style={[{ maxHeight, backgroundColor: surface, borderWidth: 2, borderRadius: 22, borderCurve: 'continuous' }, frame]}
      className="min-h-0 gap-2 p-1.5"
    >
      <View className="min-h-11 flex-row items-center gap-1.5 pl-2">
        <View accessible accessibilityRole="header" accessibilityLabel={`${column.isDone ? 'Columna «Hecho»: ' : ''}${column.name}, ${totalCount === 1 ? '1 tarea' : `${totalCount} tareas`}`} className="min-w-0 shrink flex-row items-center gap-1.5">
          {column.isDone ? <CheckCircle2 size={14} color={tokens.primary} /> : null}
          <Text weight="semibold" numberOfLines={1} heading className="shrink text-15">{column.name}</Text>
          <Text tone="muted" variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{totalCount}</Text>
        </View>
        <View className="ml-auto">
          <ColumnMenu column={column} index={index} columnCount={columnCount} actions={columnActions} />
        </View>
      </View>

      {quickAddActive && quickAdd}
      <View style={{ flexShrink: 1, minHeight: 0 }}
        onLayout={({ nativeEvent: { layout } }) => {
          viewport.value = layout.height;
          onGeometry(id, { listY: layout.y, listHeight: layout.height });
        }}>
        <Animated.ScrollView
          keyboardShouldPersistTaps="handled"
          ref={scrollRef}
          onScroll={onScroll}
          scrollEventThrottle={16}
          style={{ flexGrow: 0, flexShrink: 1 }}
          contentContainerStyle={{ minHeight: 48 }}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={(_, height) => { content.value = height; }}
          accessibilityLabel={`Tareas en ${column.name}`}
        >
          {cards.length ? (
            <Sortable.Grid
              data={cards}
              renderItem={renderItem}
              keyExtractor={card => card.id}
              columns={1}
              rowGap={CARD_GAP}
              customHandle
              overDrag="both"
              scrollableRef={scrollRef}
              autoScrollEnabled
              autoScrollDirection="vertical"
              autoScrollActivationOffset={Math.max(48, Math.round(maxHeight * 0.2))}
              dragActivationDelay={200}
              dragActivationFailOffset={8}
              activationAnimationDuration={150}
              dropAnimationDuration={dragHandlers.dropAnimationDuration}
              activeItemScale={1}
              activeItemOpacity={1}
              activeItemShadowOpacity={0.12}
              inactiveItemOpacity={1}
              inactiveItemScale={1}
              itemEntering={null}
              itemExiting={null}
              onDragStart={dragHandlers.onDragStart}
              onDragMove={dragHandlers.onDragMove}
              onDragEnd={onDragEnd}
            />
          ) : (
            <View className="items-center rounded-xl border border-dashed border-border-75 px-3 py-4">
              <Text tone="muted" variant="caption" className="text-center">{emptyColumnText(column, filtered, totalCount)}</Text>
            </View>
          )}
          {remaining > 0 && (
            <Button variant="secondary" size="sm" className="mt-2" onPress={onMore}>
              Mostrar más tareas ({remaining})
            </Button>
          )}
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', left: 4, right: 4, top: -1, height: 2, borderRadius: 1, backgroundColor: tokens.primary }, indicator]}
          />
        </Animated.ScrollView>
        <ScrollFades offset={offset} viewport={viewport} content={content} color={surface} />
      </View>

      {!quickAddActive && quickAdd}
    </Animated.View>
  );
}

export const KanbanColumnView = memo(KanbanColumnImpl);
