// Estado del arrastre compartido entre el tablero, las columnas y las tarjetas
// (también la copia de la tarjeta que react-native-sortables lleva al portal).
// Todo en shared values: el dedo se sigue en el hilo de UI sin renders.
import { createContext, useContext } from 'react';
import type { SharedValue } from 'react-native-reanimated';

export interface ColumnGeometry {
  /** Posición de la columna dentro del contenido del tablero. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Arriba de la lista de tarjetas dentro de la columna. */
  listY: number;
  listHeight: number;
}

export interface KanbanDragState {
  /** Tarjeta que se arrastra (null = ninguna). */
  activeId: SharedValue<string | null>;
  /** Columna de origen del arrastre. */
  sourceColumnId: SharedValue<string | null>;
  /** Columna bajo el dedo (anillo primary/30 y línea de inserción). */
  hoveredColumnId: SharedValue<string | null>;
  /** Índice de inserción en la columna bajo el dedo (sin la tarjeta activa). */
  insertIndex: SharedValue<number>;
  /** Línea de inserción (y dentro de la lista de la columna destino). */
  indicatorY: SharedValue<number>;
  /** Tarjeta que se soltó en otra columna: se oculta hasta que el tablero se actualiza. */
  hiddenId: SharedValue<string | null>;
  /** Geometría de cada columna (onLayout). */
  columns: SharedValue<Record<string, ColumnGeometry>>;
  /** Scroll vertical de cada columna. */
  columnScroll: SharedValue<Record<string, number>>;
  /** Alto de cada tarjeta visible, en orden, por columna. */
  heights: SharedValue<Record<string, { ids: string[]; heights: number[] }>>;
}

export const KanbanDragContext = createContext<KanbanDragState | null>(null);

export function useKanbanDrag() {
  return useContext(KanbanDragContext);
}

/** Separación entre tarjetas (gap-2). */
export const CARD_GAP = 8;
