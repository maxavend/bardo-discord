// Pantallas de error del shell (ActivityErrorShell de la web): «Error al abrir
// Bardo» + título + mensaje + reintentar, y una salida a otro canal cuando
// corresponde. Siempre ofrecen una salida.
import { useLaunchReady } from '@/shell/launch-ready';
import { CloudOff, Lock, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { bootContentEnter } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { Button, Icon, Text } from '@/ui';

export type ShellErrorKind = 'offline' | 'forbidden' | 'expired' | 'update' | 'unknown';

const COPY: Record<ShellErrorKind, { icon: LucideIcon; title: string; description: string; primary: string }> = {
  offline: { icon: CloudOff, title: 'No pudimos abrir tu espacio', description: 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.', primary: 'Intentar de nuevo' },
  forbidden: { icon: Lock, title: 'No pudimos abrir tu espacio', description: 'Ya no tienes acceso a este canal de Discord.', primary: 'Reintentar' },
  expired: { icon: Lock, title: 'No pudimos abrir tu espacio', description: 'Tu sesión venció. Vuelve a entrar a Bardo.', primary: 'Volver a entrar' },
  update: { icon: RefreshCw, title: 'Actualiza Bardo', description: 'Esta versión ya no es compatible. Instala la última desde la App Store.', primary: 'Volver a comprobar' },
  unknown: { icon: TriangleAlert, title: 'No pudimos abrir tu espacio', description: 'Algo falló al mostrar esta pantalla. Vuelve a cargar para seguir.', primary: 'Volver a cargar' },
};

export const ERROR_SHELL_COPY = COPY;

export interface ErrorShellProps {
  kind?: ShellErrorKind;
  /** Línea chica sobre el título («Error al abrir Bardo»). */
  eyebrow?: string;
  title?: string;
  description?: string;
  primaryLabel?: string;
  /** Puede ser asíncrona: el botón muestra «Reintentando…» mientras tanto. */
  onPrimary?: () => unknown;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

export function ErrorShell({
  kind = 'unknown',
  eyebrow = 'Error al abrir Bardo',
  title,
  description,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: ErrorShellProps) {
  const copy = COPY[kind];
  useLaunchReady(true);
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    if (!onPrimary || busy) return;
    setBusy(true);
    try {
      await onPrimary();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-1 items-center justify-center bg-background px-6"
      style={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}
    >
      <Animated.View entering={bootContentEnter} style={{ width: '100%', maxWidth: 420, gap: 12 }} accessibilityLabel="Error al cargar Bardo">
        <Icon as={copy.icon} size={24} color={tokens.mutedForeground} />
        <Text variant="small" tone="muted" weight="medium">{eyebrow}</Text>
        <Text variant="heading" accessibilityRole="header">{title ?? copy.title}</Text>
        <Text tone="muted">{description ?? copy.description}</Text>
        <View className="mt-2 flex-row flex-wrap items-center gap-3">
          {onPrimary ? (
            <Button onPress={retry} loading={busy} haptic>
              {busy ? 'Reintentando…' : primaryLabel ?? copy.primary}
            </Button>
          ) : null}
          {onSecondary && secondaryLabel ? <Button variant="ghost" onPress={onSecondary}>{secondaryLabel}</Button> : null}
        </View>
      </Animated.View>
    </View>
  );
}
