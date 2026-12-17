// Tablero (KanbanBoard.jsx). Teléfono: carrusel horizontal con snap obligatorio
// y un borde de la columna siguiente a la vista; iPad (≥ 768): columnas de 272.
//
// Arrastrar (asa de la tarjeta, 200 ms y 8 px de tolerancia como el
// TouchSensor de la web):
// - Dentro de la columna lo resuelve react-native-sortables (Sortable.Grid).
// - Entre columnas, propio sobre Reanimated: en el hilo de UI se cruza el dedo
//   con la geometría de las columnas (onLayout + scroll), se calcula el índice
//   de inserción con los altos de sus tarjetas, se marca la columna (anillo
//   primary/30) y se dibuja la línea de inserción. Cerca de los bordes el
//   tablero se desplaza solo (20 % del ancho, como el autoScroll de dnd-kit) y
//   el snap se apaga mientras se arrastra (data-dragging de la web).
// - Al soltar se calculan afterId/beforeId igual que la web y, si el lugar no
//   cambió, no se llama a la API.
import * as Haptics from 'expo-haptics';
import { Plus } from 'lucide-react-native';
import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, View, useWindowDimensions } from 'react-native';
import Animated, {
  measure,
  scrollTo,
  useAnimatedRef,
  useFrameCallback,
  useReducedMotion,
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated';
import Sortable, { type SortableGridDragEndParams, type DragMoveParams, type DragStartParams } from 'react-native-sortables';
import { scheduleOnRN } from 'react-native-worklets';

import { KANBAN_LIMITS } from '@bardo/shared/kanban/kanban-shared.js';
import { toast } from '@/lib/toast';
import { useTokens } from '@/theme/theme';
import { ScrollFades } from '@/ui/scroll-fades';
import { Button, Icon } from '@/ui';
import type { KeyboardMove } from './card';
import { KanbanColumnView, type ColumnActions, type ColumnDragHandlers } from './column';
import { CARD_GAP, KanbanDragContext, type ColumnGeometry, type KanbanDragState } from './drag-context';
import { boardIndex, visibleIds, PAGE_SIZE, boardGeometry, dropPosition, insertionIndex, insertionOffset, itemsByColumn, type KanbanCard, type KanbanColumn, type KanbanLabel } from './model';

type DragEndParams = SortableGridDragEndParams<KanbanCard>;

export interface KanbanBoardHandle {
  scrollToColumn: (columnId: string) => void;
  scrollColumnToEnd: (columnId: string) => void;
}

interface BoardProps {
  columns: KanbanColumn[];
  cards: Record<string, KanbanCard>;
  allCounts: Record<string, number>;
  tags: KanbanLabel[];
  projects: KanbanLabel[];
  today: string;
  doneId: string | null;
  height: number;
  filtered: boolean;
  quickAddColumnId: string | null;
  onQuickAddChange: (id: string | null) => void;
  onCreate: (columnId: string, title: string) => string;
  onOpenCard: (id: string) => void;
  onMoveCard: (id: string, columnId: string) => void;
  onArchiveCard: (id: string) => void;
  onOpenThread: ((card: KanbanCard) => void) | null;
  onShare: (card: KanbanCard) => void;
  onDropCard: (id: string, columnId: string, position: { afterId: string | null; beforeId: string | null }) => void;
  onDragStateChange: (dragging: boolean) => void;
  columnActions: ColumnActions;
  onAddColumn: () => void;
}

const DROP_MS = 250;

export const KanbanBoardView = forwardRef<KanbanBoardHandle, BoardProps>(function KanbanBoardView(props, ref) {
  const {
    columns, cards, allCounts, tags, projects, today, doneId, height, filtered, quickAddColumnId, onQuickAddChange, onCreate,
    onOpenCard, onMoveCard, onArchiveCard, onOpenThread, onShare, onDropCard: performDrop, onDragStateChange, columnActions, onAddColumn,
  } = props;
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const geometry = boardGeometry(width, columns.length);
  const tagsById = useMemo(() => new Map(tags.map(tag => [tag.id, tag])), [tags]);
  const projectsById = useMemo(() => new Map(projects.map(project => [project.id, project])), [projects]);
  const items = useMemo(() => itemsByColumn(columns, cards), [columns, cards]);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<Record<string, string[]>>({});
  const reveal = useCallback((column: string, id: string) => {
    setRecent(prev => ({ ...prev, [column]: [...(prev[column] || []).filter(key => key !== id), id].slice(-PAGE_SIZE) }));
  }, []);
  const onDropCard = useCallback((id: string, column: string, position: { afterId: string | null; beforeId: string | null }) => {
    performDrop(id, column, position);
    reveal(column, id);
  }, [performDrop, reveal]);
  const shown = useMemo(() => Object.fromEntries(Object.entries(items).map(([column, ids]) =>
    [column, visibleIds(ids, limits[column], recent[column])])), [items, limits, recent]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const [dragging, setDragging] = useState(false);

  const boardRef = useAnimatedRef<Animated.ScrollView>();
  const tokens = useTokens();
  const viewport = useSharedValue(0);
  const boardScroll = useSharedValue(0);
  const onBoardScroll = useAnimatedScrollHandler(event => {
    boardScroll.value = event.contentOffset.x;
  });
  const boardOrigin = useSharedValue({ x: 0, y: 0, width: 0, height: 0 });
  const contentWidth = useSharedValue(0);
  const touch = useSharedValue<{ x: number; y: number } | null>(null);
  const dropAnimationDuration = useSharedValue(reduced ? 0 : DROP_MS);

  const drag: KanbanDragState = {
    activeId: useSharedValue<string | null>(null),
    sourceColumnId: useSharedValue<string | null>(null),
    hoveredColumnId: useSharedValue<string | null>(null),
    insertIndex: useSharedValue(0),
    indicatorY: useSharedValue(0),
    hiddenId: useSharedValue<string | null>(null),
    columns: useSharedValue<Record<string, ColumnGeometry>>({}),
    columnScroll: useSharedValue<Record<string, number>>({}),
    heights: useSharedValue<Record<string, { ids: string[]; heights: number[] }>>({}),
  };
  const dragValue = useMemo(() => drag, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onGeometry = useCallback((columnId: string, patch: Partial<ColumnGeometry>) => {
    const current = dragValue.columns.value[columnId] || { x: 0, y: 0, width: 0, height: 0, listY: 0, listHeight: 0 };
    dragValue.columns.value = { ...dragValue.columns.value, [columnId]: { ...current, ...patch } };
  }, [dragValue]);

  // --- Hilo de UI: columna e índice bajo el dedo -------------------------------
  const hitTest = useCallback((x: number, y: number) => {
    'worklet';
    const origin = boardOrigin.value;
    const contentX = x - origin.x + boardScroll.value;
    const geometries = dragValue.columns.value;
    let hovered: string | null = null;
    let nearest = Infinity;
    for (const key of Object.keys(geometries)) {
      const g = geometries[key];
      if (contentX >= g.x && contentX <= g.x + g.width) {
        hovered = key;
        break;
      }
      const distance = Math.min(Math.abs(contentX - g.x), Math.abs(contentX - g.x - g.width));
      if (distance < nearest && distance < 24) {
        nearest = distance;
        hovered = key;
      }
    }
    dragValue.hoveredColumnId.value = hovered;
    if (!hovered) return;
    const g = geometries[hovered];
    const listY = y - origin.y - g.y - g.listY + (dragValue.columnScroll.value[hovered] ?? 0);
    const entry = dragValue.heights.value[hovered];
    const active = dragValue.activeId.value;
    const heights: number[] = [];
    if (entry) {
      for (let i = 0; i < entry.ids.length; i += 1) if (entry.ids[i] !== active) heights.push(entry.heights[i]);
    }
    const index = insertionIndex(heights, listY, CARD_GAP);
    dragValue.insertIndex.value = index;
    dragValue.indicatorY.value = insertionOffset(heights, index, CARD_GAP);
    dropAnimationDuration.value = hovered !== dragValue.sourceColumnId.value || reduced ? 0 : DROP_MS;
  }, [boardOrigin, boardScroll, dragValue, dropAnimationDuration, reduced]);

  // Auto-scroll horizontal cerca de los bordes (dnd-kit: 20 %, aceleración 10 cada 5 ms).
  const autoScroll = useFrameCallback(frame => {
    const point = touch.value;
    if (!dragValue.activeId.value || !point) return;
    const origin = boardOrigin.value;
    if (!origin.width) return;
    const relative = point.x - origin.x;
    const threshold = origin.width * 0.2;
    let speed = 0;
    if (relative < threshold) speed = -10 * Math.min(1, (threshold - relative) / threshold);
    else if (relative > origin.width - threshold) speed = 10 * Math.min(1, (relative - (origin.width - threshold)) / threshold);
    if (!speed) return;
    const max = Math.max(0, contentWidth.value - origin.width);
    const step = speed * ((frame.timeSincePreviousFrame ?? 16) / 5);
    const next = Math.max(0, Math.min(max, boardScroll.value + step));
    if (next === boardScroll.value) return;
    scrollTo(boardRef, next, 0, false);
    hitTest(point.x, point.y);
  }, false);

  const startJS = useCallback(() => {
    setDragging(true);
    autoScroll.setActive(true);
    onDragStateChange(true);
    Haptics.selectionAsync().catch(() => {});
  }, [autoScroll, onDragStateChange]);

  const columnName = useCallback((id: string | null) => {
    const name = columnsRef.current.find(column => column.id === id)?.name;
    return name ? `la columna «${name}»` : 'una columna';
  }, []);
  const cardLabel = useCallback((id: string) => {
    const card = cardsRef.current[id];
    return card ? `#${card.number} «${card.title}»` : 'la tarea';
  }, []);

  const finish = useCallback(() => {
    touch.value = null;
    dragValue.activeId.value = null;
    dragValue.hoveredColumnId.value = null;
    dragValue.sourceColumnId.value = null;
    autoScroll.setActive(false);
    setDragging(false);
    onDragStateChange(false);
  }, [autoScroll, dragValue, onDragStateChange, touch]);

  const endJS = useCallback((sourceColumnId: string, params: DragEndParams, hovered: string | null, index: number) => {
    const id = params.key;
    const current = itemsRef.current;
    const originalIds = current[sourceColumnId] || [];
    if (hovered && hovered !== sourceColumnId) {
      const position = dropPosition({ id, fromColumnId: sourceColumnId, toColumnId: hovered, targetIds: current[hovered] || [], index: boardIndex(current[hovered] || [], shownRef.current[hovered] || [], index), originalIds });
      onDropCard(id, hovered, { afterId: position.afterId, beforeId: position.beforeId });
      setTimeout(() => {
        if (dragValue.hiddenId.value === id) dragValue.hiddenId.value = null;
      }, 400);
    } else {
      const order = params.indexToKey;
      const at = order.indexOf(id);
      const targetIds = originalIds.filter(key => key !== id);
      const moved = shownRef.current[sourceColumnId]?.indexOf(id) !== at;
      const index = moved ? boardIndex(targetIds, order.filter((key: string) => key !== id), at) : originalIds.indexOf(id);
      const position = dropPosition({ id, fromColumnId: sourceColumnId, toColumnId: sourceColumnId, targetIds, index, originalIds });
      if (!position.unchanged) onDropCard(id, sourceColumnId, { afterId: position.afterId, beforeId: position.beforeId });
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    AccessibilityInfo.announceForAccessibility(`Soltaste la tarea ${cardLabel(id)} en ${columnName(hovered || sourceColumnId)}.`);
    finish();
  }, [cardLabel, columnName, dragValue, finish, onDropCard]);

  const dragHandlers = useMemo<ColumnDragHandlers & { onDragEnd: (columnId: string, params: DragEndParams) => void }>(() => ({
    dropAnimationDuration,
    onDragStart: (params: DragStartParams) => {
      'worklet';
      const measured = measure(boardRef);
      if (measured) boardOrigin.value = { x: measured.pageX, y: measured.pageY, width: measured.width, height: measured.height };
      const all = dragValue.heights.value;
      let source: string | null = null;
      for (const key of Object.keys(all)) {
        if (all[key].ids.includes(params.key)) {
          source = key;
          break;
        }
      }
      dragValue.activeId.value = params.key;
      dragValue.sourceColumnId.value = source;
      dragValue.hoveredColumnId.value = source;
      dragValue.hiddenId.value = null;
      dropAnimationDuration.value = reduced ? 0 : DROP_MS;
      scheduleOnRN(startJS);
    },
    onDragMove: (params: DragMoveParams) => {
      'worklet';
      const point = { x: params.touchData.absoluteX, y: params.touchData.absoluteY };
      touch.value = point;
      hitTest(point.x, point.y);
    },
    onDragEnd: (columnId: string, params: DragEndParams) => {
      'worklet';
      const hovered = dragValue.hoveredColumnId.value;
      // Se soltó en otra columna: se oculta en la de origen hasta que el tablero se actualice.
      if (hovered && hovered !== columnId) dragValue.hiddenId.value = params.key;
      scheduleOnRN(endJS, columnId, params, hovered, dragValue.insertIndex.value);
    },
  }), [boardOrigin, boardRef, dragValue, dropAnimationDuration, endJS, hitTest, reduced, startJS, touch]);

  // Accesibilidad: mover con las acciones de VoiceOver (el teclado de la web).
  const onKeyboardMove = useCallback((id: string, direction: KeyboardMove) => {
    const card = cardsRef.current[id];
    if (!card) return;
    const current = itemsRef.current;
    const cols = columnsRef.current;
    const from = card.columnId;
    const list = current[from] || [];
    const at = list.indexOf(id);
    let to = from;
    let index = at;
    if (direction === 'up') index = Math.max(0, at - 1);
    else if (direction === 'down') index = Math.min(list.length - 1, at + 1);
    else {
      const columnIndex = cols.findIndex(column => column.id === from) + (direction === 'left' ? -1 : 1);
      if (columnIndex < 0 || columnIndex >= cols.length) return;
      to = cols[columnIndex].id;
      index = Math.min(at, (current[to] || []).length);
    }
    const targetIds = (current[to] || []).filter(item => item !== id);
    const position = dropPosition({ id, fromColumnId: from, toColumnId: to, targetIds, index, originalIds: list });
    if (position.unchanged) return;
    onDropCard(id, to, { afterId: position.afterId, beforeId: position.beforeId });
    AccessibilityInfo.announceForAccessibility(`Soltaste la tarea ${cardLabel(id)} en ${columnName(to)}.`);
  }, [cardLabel, columnName, onDropCard]);

  const scrollToEndFns = useRef<Record<string, (() => void) | null>>({});
  const registerScrollToEnd = useCallback((columnId: string, fn: (() => void) | null) => {
    scrollToEndFns.current[columnId] = fn;
  }, []);

  useImperativeHandle(ref, () => ({
    scrollToColumn(columnId) {
      const index = columnsRef.current.findIndex(column => column.id === columnId);
      if (index < 0) return;
      requestAnimationFrame(() => boardRef.current?.scrollTo({ x: boardGeometry(width, columnsRef.current.length).offsets[index], animated: !reduced }));
    },
    scrollColumnToEnd(columnId) {
      scrollToEndFns.current[columnId]?.();
    },
  }), [boardRef, reduced, width]);

  const onCreateCard = useCallback((columnId: string, title: string) => {
    reveal(columnId, onCreate(columnId, title));
    // La tarea nueva queda al final: se muestra aunque la columna tenga scroll.
    scrollToEndFns.current[columnId]?.();
  }, [onCreate, reveal]);

  const full = columns.length >= KANBAN_LIMITS.columns;
  const columnMaxHeight = Math.max(160, height - 12);

  return (
    <KanbanDragContext.Provider value={dragValue}>
      <Sortable.PortalProvider>
        <Animated.ScrollView
          ref={boardRef}
          onLayout={event => { viewport.value = event.nativeEvent.layout.width; }}
          horizontal
          keyboardShouldPersistTaps="handled"
          onScroll={onBoardScroll}
          scrollEventThrottle={16}
          accessibilityRole="list"
          accessibilityLabel="Columnas del tablero"
          showsHorizontalScrollIndicator={!geometry.phone}
          decelerationRate={geometry.phone ? 'fast' : 'normal'}
          snapToOffsets={geometry.phone && !dragging ? geometry.offsets : undefined}
          snapToEnd={false}
          disableIntervalMomentum={geometry.phone}
          onContentSizeChange={w => {
            contentWidth.value = w;
          }}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ paddingHorizontal: geometry.gutter, paddingTop: 4, paddingBottom: 8, gap: geometry.gap, alignItems: 'flex-start' }}
          style={{ height }}
        >
          {columns.map((column, index) => (
            <View
              key={column.id}
              style={{ width: geometry.columnWidth }}
              onLayout={event => {
                const { x, y, width: w, height: h } = event.nativeEvent.layout;
                onGeometry(column.id, { x, y, width: w, height: h });
              }}
            >
              <KanbanColumnView
                column={column}
                index={index}
                columnCount={columns.length}
                remaining={items[column.id].length - shown[column.id].length}
                onMore={() => setLimits(prev => ({ ...prev, [column.id]: (prev[column.id] ?? PAGE_SIZE) + PAGE_SIZE }))}
                cards={(shown[column.id] || []).map(id => cards[id]).filter(Boolean)}
                totalCount={allCounts[column.id] || 0}
                columns={columns}
                tagsById={tagsById}
                projectsById={projectsById}
                today={today}
                doneId={doneId}
                maxHeight={columnMaxHeight}
                filtered={filtered}
                quickAddActive={quickAddColumnId === column.id}
                onQuickAddChange={onQuickAddChange}
                onCreate={onCreateCard}
                onOpenCard={onOpenCard}
                onMoveCard={(id, target) => { onMoveCard(id, target); reveal(target, id); }}
                onArchiveCard={onArchiveCard}
                onOpenThread={onOpenThread}
                onShare={onShare}
                onKeyboardMove={onKeyboardMove}
                columnActions={columnActions}
                dragHandlers={dragHandlers}
                onGeometry={onGeometry}
                registerScrollToEnd={registerScrollToEnd}
              />
            </View>
          ))}
          <View style={{ width: geometry.addWidth }}>
            <Button
              variant="ghost"
              size="sm"
              accessibilityState={{ disabled: full }}
              accessibilityHint={full ? `El tablero ya tiene el máximo de ${KANBAN_LIMITS.columns} columnas` : undefined}
              onPress={full ? () => toast(`El tablero ya tiene el máximo de ${KANBAN_LIMITS.columns} columnas`) : onAddColumn}
              className="justify-start border border-dashed border-border-75"
              style={full ? { opacity: 0.6 } : undefined}
              textClassName="text-muted-foreground"
            >
              <Icon as={Plus} color="mutedForeground" />
              Agregar columna
            </Button>
          </View>
        </Animated.ScrollView>
        <ScrollFades horizontal offset={boardScroll} viewport={viewport} content={contentWidth} color={tokens.background} />
      </Sortable.PortalProvider>
    </KanbanDragContext.Provider>
  );
});
