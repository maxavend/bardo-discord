// Estados del tablero: esqueleto de carga (LoadingSkeleton variant board),
// error de carga y la barra «Tarea #N archivada · Deshacer»
// (PlannerUndoToast.jsx).
import { X } from 'lucide-react-native';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { distance, duration, easing } from '@/theme/motion';
import { shadow } from '@/theme/tokens';
import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle, Icon, IconButton, RenglonVacio, Text } from '@/ui';

/** sk-breathe: opacidad 1 → .68 → 1 en 1,6 s, 200 ms de espera, solo 3 veces. */
function useBreathe() {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduced) return undefined;
    const half = { duration: 800, easing: Easing.inOut(Easing.ease) };
    opacity.value = withDelay(200, withRepeat(withSequence(withTiming(0.68, half), withTiming(1, half)), 3));
    return () => cancelAnimation(opacity);
  }, [opacity, reduced]);
  return useAnimatedStyle(() => ({ opacity: opacity.value }));
}

function Block({ height, width = '100%', className }: { height: number; width?: number | `${number}%`; className?: string }) {
  return <View style={{ height, width }} className={`rounded-md bg-sk-fill ${className ?? ''}`} />;
}

/** Título y 3 columnas con 2/3/1 tareas (LoadingSkeleton.jsx:43-58). */
export function BoardSkeleton({ columnWidth, gutter, gap }: { columnWidth: number; gutter: number; gap: number }) {
  const breathe = useBreathe();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Cargando tareas…" className="flex-1">
      <Animated.View style={[{ paddingHorizontal: gutter, gap: 16 }, breathe]} importantForAccessibility="no-hide-descendants">
        <Block height={18} width={120} />
        <View style={{ flexDirection: 'row', gap }}>
          {[2, 3, 1].map((count, column) => (
            <View key={column} style={{ width: columnWidth }} className="gap-2 rounded-2xl bg-muted-50 p-2">
              <Block height={12} width={88} className="mx-1.5 my-2" />
              {Array.from({ length: count }, (_, index) => (
                <View key={index} className="gap-2 rounded-xl border border-sk-edge bg-card px-3 py-2.5">
                  <Block height={10} width="85%" />
                  <Block height={10} width="55%" />
                  <Block height={8} width={36} />
                </View>
              ))}
            </View>
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

/** No se pudo cargar (KanbanModule.jsx:215-240). */
export function BoardLoadError({ status, onRetry, onReauth }: { status?: number; onRetry: () => void; onReauth: () => void }) {
  const expired = status === 401;
  return (
    <View className="flex-1 px-4 pt-10">
      <Empty className="flex-none">
        <RenglonVacio width={96} />
        <EmptyHeader>
          <EmptyTitle>{expired ? 'Tu sesión de Bardo terminó' : 'No se pudieron cargar las tareas'}</EmptyTitle>
          <EmptyDescription>
            {expired
              ? 'Vuelve a entrar para sincronizar tus cambios pendientes.'
              : status === 403 ? 'No tienes acceso a este canal en Discord.' : 'Revisa tu conexión e inténtalo de nuevo.'}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="secondary" size="sm" onPress={expired ? onReauth : onRetry}>{expired ? 'Volver a entrar' : 'Reintentar'}</Button>
        </EmptyContent>
      </Empty>
    </View>
  );
}

export const UNDO_TOAST_MS = 6000;

/** animate-in fade-in slide-in-from-bottom-2, 150 ms; sin animación de salida. */
const undoEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.base }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.ease },
}).duration(duration.quick).reduceMotion(ReduceMotion.System);

export function UndoBar({ entry, onUndo, onDismiss }: { entry: { id: string; message: string } | null; onUndo: () => void; onDismiss: () => void }) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!entry) return undefined;
    const timer = setTimeout(onDismiss, UNDO_TOAST_MS);
    return () => clearTimeout(timer);
  }, [entry, onDismiss]);
  if (!entry) return null;
  return (
    <Animated.View
      key={entry.id}
      entering={undoEnter}
      accessibilityLiveRegion="polite"
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + 76, alignItems: 'center', zIndex: 60 }}
    >
      <View style={{ width: '100%', maxWidth: 384, boxShadow: shadow.popover }} className="flex-row items-center gap-2 rounded-xl border border-border bg-popover py-1.5 pl-4 pr-1.5">
        <Text numberOfLines={1} className="min-w-0 flex-1">{entry.message}</Text>
        <Button variant="ghost" size="sm" textClassName="font-sans-semibold text-primary" onPress={onUndo}>Deshacer</Button>
        <IconButton variant="ghost" label="Cerrar aviso" onPress={onDismiss}>
          <Icon as={X} color="mutedForeground" />
        </IconButton>
      </View>
    </Animated.View>
  );
}
