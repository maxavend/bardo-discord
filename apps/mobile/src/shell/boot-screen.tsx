// Pantalla de arranque (boot-screen de la web): símbolo centrado + esqueleto de
// la cabecera, sobre el fondo del tema. Entra con bootScreenEnter (280 ms).
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { bootContentEnter, bootScreenEnter } from '@/theme/motion';
import { LibraryPanel, ListSkeleton, Skeleton, WorkspaceMark } from '@/ui';

export function BootScreen({ label = 'Abriendo Bardo…' }: { label?: string }) {
  return (
    <Animated.View entering={bootScreenEnter} style={{ flex: 1 }}>
      <View className="flex-1 bg-background px-4 pt-20" accessibilityLabel={label} accessibilityRole="progressbar">
        <Animated.View entering={bootContentEnter} className="gap-6">
          <View className="flex-row items-center gap-3">
            <WorkspaceMark size={26} />
            <Skeleton width="38%" height={18} />
            <View className="flex-1" />
            <Skeleton width={44} height={44} className="rounded-full" />
          </View>
          <Skeleton width="76%" height={28} />
          <Skeleton width="55%" height={16} />
          <Skeleton width="100%" height={96} className="rounded-2xl" />
          <LoadingSkeleton rows={3} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

/** Esqueleto de contenido de un módulo (lista). */
export function LoadingSkeleton({ rows = 4, variant = 'list' }: {
  rows?: number;
  variant?: 'list' | 'home' | 'player' | 'agenda' | 'voice';
}) {
  if (variant === 'voice') return (
    <LibraryPanel gap={8}>
      <Skeleton width="100%" height={44} className="rounded-full" />
      <ListSkeleton rows={rows} label="Cargando notas de voz" />
    </LibraryPanel>
  );
  if (variant === 'home') return (
    <View className="gap-4" accessible accessibilityLabel="Cargando inicio" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, index) => (
        <LibraryPanel key={index} gap={16} featured={index === 0}>
          <View className="min-h-8 flex-row items-center justify-between">
            <Skeleton width="46%" height={20} />
            <Skeleton width="25%" height={13} />
          </View>
          <ListSkeleton rows={index === 1 ? 1 : 2} />
        </LibraryPanel>
      ))}
    </View>
  );
  return (
    <View className="gap-3 p-4" accessibilityLabel="Cargando" accessibilityRole="progressbar">
      {variant !== 'player' && <Skeleton width="45%" height={20} />}
      {variant === 'agenda' && <View className="flex-row items-center gap-3">
        <Skeleton width={44} height={44} className="rounded-full" />
        <Skeleton width="65%" height={32} />
      </View>}
      {variant === 'player' && <View className="gap-2">
        <Skeleton width="100%" height={28} />
        <View className="flex-row items-center justify-between">
          <Skeleton width={44} height={44} className="rounded-full" />
          <Skeleton width="40%" height={14} />
          <Skeleton width={44} height={44} className="rounded-full" />
        </View>
      </View>}
      {variant !== 'player' && <ListSkeleton rows={rows} />}
    </View>
  );
}
