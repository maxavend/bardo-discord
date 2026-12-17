// Toaster (toaster.jsx): pila abajo, rounded-lg, borde, bg-popover, px-4 py-3,
// text-sm, 4 s. Pinta lo que llega por lib/toast con sonner-native (gesto para
// descartar, anuncio a VoiceOver) y la entrada toastEnter (8 px, 200 ms).
import { useEffect } from 'react';
import { Toaster as SonnerToaster, toast as sonner } from 'sonner-native';

import { subscribeToast } from '@/lib/toast';
import { toastEnter } from '@/theme/motion';
import { useColorScheme, useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

export function Toaster() {
  const tokens = useTokens();
  const scheme = useColorScheme();

  useEffect(
    () =>
      subscribeToast((text, options) => {
        const common = { description: options.description, duration: options.duration ?? 4000, id: options.id, action: options.action };
        if (options.type === 'success') sonner.success(text, common);
        else if (options.type === 'error') sonner.error(text, common);
        else if (options.type === 'warning') sonner.warning(text, common);
        else if (options.type === 'info') sonner.info(text, common);
        else sonner(text, common);
      }),
    [],
  );

  return (
    <SonnerToaster
      theme={scheme}
      position="bottom-center"
      duration={4000}
      visibleToasts={3}
      offset={96}
      swipeDirections={['bottom', 'left', 'right']}
      animation={{ enter: toastEnter }}
      toastOptions={{
        style: { backgroundColor: tokens.popover, borderColor: tokens.border, borderWidth: 1, borderRadius: 20, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 12 },
        titleStyle: { color: tokens.popoverForeground, fontFamily: fonts.sansMedium, fontSize: 15 },
        descriptionStyle: { color: tokens.mutedForeground, fontFamily: fonts.sans, fontSize: 13 },
        actionButtonStyle: { backgroundColor: tokens.primary, minHeight: 44, minWidth: 44, borderRadius: 22 },
        actionButtonTextStyle: { color: tokens.primaryForeground, fontFamily: fonts.sansMedium },
        error: { borderColor: tokens.destructive30 },
      }}
    />
  );
}
