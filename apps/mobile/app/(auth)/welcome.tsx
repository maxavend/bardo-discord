// Bienvenida en 3 pasos (DesktopWelcome de la web), una vez por persona.
// El tercer paso cambia los atajos de teclado por los gestos del iPhone.
import { router } from 'expo-router';
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { markWelcomeSeen } from '@/core';
import { cn } from '@/lib/cn';
import { ModuleTitle, saveThemePreference, useSession } from '@/shell';
import { useMotion } from '@/theme/motion';
import { useThemePreference, useTokens, type ThemePreference } from '@/theme/theme';
import { Button, Icon, PressableScale, Text, WorkspaceMark } from '@/ui';

const THEMES: { value: ThemePreference; label: string; icon: LucideIcon }[] = [
  { value: 'system', label: 'Sistema', icon: Monitor },
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Oscuro', icon: Moon },
];

/** Gestos del iPhone, en el lugar de los atajos de teclado de escritorio. */
const MOBILE_GESTURES = [
  { label: 'Ver más acciones', keys: 'Mantén pulsado' },
  { label: 'Volver atrás', keys: 'Desliza desde el borde' },
  { label: 'Cambiar de canal', keys: 'Toca el símbolo de Bardo' },
  { label: 'Tema y ajustes', keys: 'Toca tu avatar' },
  { label: 'Actualizar una lista', keys: 'Desliza hacia abajo' },
];

const STEPS = 3;

function ThemeOption({ label, icon, selected, onPress }: { label: string; icon: LucideIcon; selected: boolean; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      className={cn(
        'min-h-20 flex-1 items-center justify-center gap-2 rounded-2xl border bg-card px-2 py-3',
        selected ? 'border-primary bg-accent' : 'border-transparent',
      )}
    >
      <Icon as={icon} size={20} color={selected ? tokens.primary : tokens.mutedForeground} />
      <Text variant="small" weight="medium" className="text-center">{label}</Text>
    </PressableScale>
  );
}

export default function Welcome() {
  const { user } = useSession();
  const [step, setStep] = useState(0);
  const tokens = useTokens();
  const [theme] = useThemePreference();
  const insets = useSafeAreaInsets();
  const { tabSwap } = useMotion();
  const name = user?.global_name || user?.username || '';

  // Al cambiar de paso, VoiceOver lee el nuevo título (no al abrir).
  const content = [
    {
      title: name ? `Hola, ${name}` : 'Te damos la bienvenida a Bardo',
      body: <Text tone="muted" variant="title" weight="regular" heading={false}>Cada canal de Discord tiene su espacio en Bardo. Cuando vuelvas, podrás retomar la lectura o seguir con tus tareas donde las dejaste.</Text>,
    },
    {
      title: 'Elige cómo se ve',
      body: (
        <View className="gap-4">
          <Text tone="muted">Puedes cambiarlo cuando quieras desde tu avatar.</Text>
          <View className="flex-row gap-2" accessibilityRole="radiogroup" accessibilityLabel="Tema">
            {THEMES.map(option => (
              <ThemeOption
                key={option.value}
                label={option.label}
                icon={option.icon}
                selected={theme === option.value}
                onPress={() => saveThemePreference(option.value, user?.id ?? null)}
              />
            ))}
          </View>
        </View>
      ),
    },
    {
      title: 'Gestos para ir rápido',
      body: (
        <View className="gap-3">
          <Text tone="muted">Funcionan en toda la app.</Text>
          <View className="overflow-hidden rounded-3xl bg-card p-2">
            {MOBILE_GESTURES.map((item, index) => (
              <View key={item.label} className={cn('min-h-11 flex-row items-center justify-between gap-3 px-3 py-2', index > 0 && 'border-t border-border')}>
                <Text className="flex-1">{item.label}</Text>
                <Text variant="caption" tone="muted" className="max-w-[55%] text-right">{item.keys}</Text>
              </View>
            ))}
          </View>
        </View>
      ),
    },
  ][step];

  useEffect(() => {
    if (step > 0) AccessibilityInfo.announceForAccessibility(content.title);
    // Solo al cambiar de paso.
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const last = step === STEPS - 1;
  const finish = () => {
    if (user) markWelcomeSeen(user.id);
    router.replace('/servers');
  };

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }}>
      <View className="flex-row items-center gap-4 px-6">
        <View className="flex-1 flex-row gap-1.5" accessible={false}>
          {Array.from({ length: STEPS }, (_, i) => (
            <View key={i} style={{ height: 4, flex: 1, borderRadius: 2, backgroundColor: i <= step ? tokens.punto : tokens.muted }} />
          ))}
        </View>
        <Text variant="small" tone="muted" weight="medium">Paso {step + 1} de {STEPS}</Text>
      </View>
      <ScrollView key={step} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24 }}>
        <Animated.View entering={tabSwap} style={{ flexGrow: 1, justifyContent: 'center', gap: 16, paddingVertical: 24, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
          {step === 0 ? <WorkspaceMark size={68} /> : null}
          <ModuleTitle variant="display">{content.title}</ModuleTitle>
          {content.body}
        </Animated.View>
      </ScrollView>
      <View className="flex-row gap-3 px-6 pt-3">
        {step > 0
          ? <Button size="lg" variant="ghost" onPress={() => setStep(step - 1)}>Atrás</Button>
          : <Button size="lg" variant="ghost" onPress={finish}>Saltar</Button>}
        <Button size="lg" className="flex-1" haptic onPress={() => (last ? finish() : setStep(step + 1))}>
          {last ? 'Elegir un canal' : 'Siguiente'}
        </Button>
      </View>
    </View>
  );
}
