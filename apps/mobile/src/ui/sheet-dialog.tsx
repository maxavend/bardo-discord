// La presentación y el radio pertenecen a iOS. RN solo mide el contenido.
import { BottomSheet, Group, Host, RNHostView } from '@expo/ui/swift-ui';
import { interactiveDismissDisabled, presentationBackground, presentationDetents, presentationDragIndicator } from '@expo/ui/swift-ui/modifiers';
import { useNavigation, useRouter } from 'expo-router';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View, type LayoutChangeEvent, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cn } from '@/lib/cn';
import { useColorScheme, useTokens } from '@/theme/theme';
import { FadingScrollView } from './scroll-fades';
import { Text } from './text';
import { ToolbarButton } from './toolbar-button';

/** Opciones de Stack.Screen para una ruta-hoja. */
export function sheetScreenOptions({ detents = [0.5, 1], grabber = true }: { detents?: number[] | 'fitToContents'; grabber?: boolean } = {}) {
  return {
    presentation: 'formSheet' as const,
    sheetAllowedDetents: detents,
    sheetGrabberVisible: grabber,
    // iOS adapta la curva de la hoja a la pantalla y a su altura.
    headerShown: false,
    contentStyle: { backgroundColor: 'transparent' },
  };
}

type ReportHeight = (height: number) => void;
const SheetHeight = createContext<ReportHeight | undefined>(undefined);

// El origen de la lista incluye los campos fijos que la preceden. Medir su
// contenido, nunca el alto visible, evita realimentar el detent al arrastrar.
export function useSheetListSize(frozen = false, override?: ReportHeight) {
  const parent = useContext(SheetHeight);
  const report = override ?? parent;
  const measure = useRef<{ top?: number; content?: number }>({});
  function update(part: 'top' | 'content', value: number) {
    if (!report) return;
    // El primer layout puede llegar cuando aún se muestran los esqueletos.
    measure.current[part] = value;
    if (frozen) return;
    const { top, content } = measure.current;
    if (top != null && content != null && content > 0) report(Math.ceil(top + content));
  }
  return {
    onLayout: (event: LayoutChangeEvent) => update('top', event.nativeEvent.layout.y),
    onContentSizeChange: (_width: number, height: number) => update('content', height),
  };
}

export function SheetScrollView({ freezeHeight, ...props }: Omit<ScrollViewProps, 'onLayout' | 'onContentSizeChange' | 'onScroll' | 'scrollEventThrottle'> & { freezeHeight?: boolean }) {
  const measure = useSheetListSize(freezeHeight);
  return <FadingScrollView keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" {...props} {...measure} />;
}

// En el Stack, react-native-screens expresa las alturas como fracción
// del espacio disponible. El grupo (modals) se presenta desde la raíz.
export function useRouteSheetHeight(maxFraction: number, parent = false): ReportHeight {
  const navigation = useNavigation();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const last = useRef<number | null>(null);
  return content => {
    const available = Math.max(1, height - insets.top - insets.bottom);
    const fraction = Math.min(maxFraction, Math.ceil(100 * content / available) / 100);
    if (fraction <= 0 || last.current === fraction) return;
    last.current = fraction;
    const target = parent ? navigation.getParent() : navigation;
    target?.setOptions({ sheetAllowedDetents: [fraction, 1] });
  };
}

export interface SheetScreenProps {
  title?: string;
  children: ReactNode;
  className?: string;
  doneLabel?: string | null;
}

export function SheetScreen({ title, children, className, doneLabel }: SheetScreenProps) {
  const router = useRouter();
  const report = useRouteSheetHeight(0.88, true);
  return (
    <SheetHeight.Provider value={report}>
      <SheetScrollView className={cn('flex-1 bg-popover', className)} contentInsetAdjustmentBehavior="never">
        {title || doneLabel ? (
          <View className="flex-row items-center gap-3 px-5 pt-5 pb-2">
            <View className="flex-1">
              {title ? <Text variant="title" weight="semibold" accessibilityRole="header">{title}</Text> : null}
            </View>
            {doneLabel ? <ToolbarButton label={doneLabel} icon="checkmark" onPress={() => router.back()} /> : null}
          </View>
        ) : null}
        {children}
      </SheetScrollView>
    </SheetHeight.Provider>
  );
}

export interface SheetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  children: ReactNode;
  dismissible?: boolean;
  accessibilityLabel?: string;
  /** Estimación hasta recibir la primera medición de la lista. */
  initialHeight?: number;
}

/** Usar SheetScrollView o useSheetListSize en la lista virtualizada. */
export function SheetDialog({ open, onOpenChange, title, children, dismissible = true, accessibilityLabel, initialHeight }: SheetDialogProps) {
  const scheme = useColorScheme();
  const tokens = useTokens();
  const { height } = useWindowDimensions();
  const [headerHeight, setHeaderHeight] = useState(72);
  const [bodyHeight, setBodyHeight] = useState(initialHeight);
  const maxHeight = Math.floor(height * 0.72);
  const compact = Math.min(maxHeight, (bodyHeight ?? maxHeight) + (title ? headerHeight : 0));
  return (
    <Host colorScheme={scheme} style={{ position: 'absolute', width: 1, height: 1 }}>
      <BottomSheet isPresented={open} onIsPresentedChange={next => {
        if (next || dismissible) onOpenChange(next);
      }}>
        <Group modifiers={[
          presentationBackground(tokens.popover),
          presentationDetents([{ height: compact }, 'large']),
          presentationDragIndicator('visible'),
          interactiveDismissDisabled(!dismissible),
        ]}>
          <RNHostView>
            <View className="flex-1 bg-popover" accessibilityViewIsModal accessibilityLabel={accessibilityLabel}>
              {title ? (
                <View className="flex-row items-center gap-3 px-5 pt-5 pb-2"
                  onLayout={event => setHeaderHeight(Math.ceil(event.nativeEvent.layout.height))}>
                  <Text className="flex-1" variant="title" weight="semibold" accessibilityRole="header">{title}</Text>
                  <ToolbarButton secondary icon="xmark" label="Cerrar" busy={!dismissible} onPress={() => onOpenChange(false)} />
                </View>
              ) : null}
              {/* Al igual que Modal de RN, la hoja tiene su propio desplazamiento.
                  Los selectores virtualizados no son hijos del scroll que los abrió. */}
              <ScrollView.Context.Provider value={null}>
                <View className="flex-1">
                  <SheetHeight.Provider value={setBodyHeight}>{children}</SheetHeight.Provider>
                </View>
              </ScrollView.Context.Provider>
            </View>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}
