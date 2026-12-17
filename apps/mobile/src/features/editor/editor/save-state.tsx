// Estado de guardado de la cabecera del editor (.save-state de la web):
// «Guardando…», «Guardado», «Sin conexión», «No se guardó», «Se guardó una
// copia», «Borrador», «Solo lectura», «Procesando…». Al cambiar, la píldora
// pasa de 0,82 a 1 de opacidad y la etiqueta sube 4 px (150 ms, ease-in-out),
// como save-state-enter / save-state-label-enter. Con «Reducir movimiento»,
// solo el cambio de texto.
import { Check, Clock } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import Animated, { Keyframe, ReduceMotion } from 'react-native-reanimated';

import { Icon, Text, toast } from '@/ui';
import { distance, duration, easing } from '@/theme/motion';

const labelEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.micro }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.easeInOut },
}).duration(duration.quick).reduceMotion(ReduceMotion.System);

const pillEnter = new Keyframe({
  0: { opacity: 0.82 },
  100: { opacity: 1, easing: easing.easeInOut },
}).duration(duration.quick).reduceMotion(ReduceMotion.System);

export type SaveTone = 'default' | 'warning' | 'destructive';

export interface SaveStateProps {
  label: string;
  tone: SaveTone;
  icon: 'saving' | 'saved' | null;
  /** Explicación (title de la web): se muestra al tocar la píldora. */
  hint?: string;
}

export function SaveState({ label, tone, icon, hint }: SaveStateProps) {
  const color = tone === 'warning' ? 'warning' : tone === 'destructive' ? 'destructive' : 'mutedForeground';
  return (
    <Pressable
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
      disabled={!hint}
      onPress={() => hint && toast(hint)}
      className="min-h-11 justify-center"
    >
      <Animated.View key={label} entering={pillEnter} style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        {icon ? <Icon as={icon === 'saving' ? Clock : Check} size={14} color={color} /> : null}
        <View style={{ paddingHorizontal: 4 }}>
          <Animated.View entering={labelEnter}>
            <Text variant="caption" weight="medium" tone="inherit" className={tone === 'warning' ? 'text-warning' : tone === 'destructive' ? 'text-destructive' : 'text-muted-foreground'} numberOfLines={1}>
              {label}
            </Text>
          </Animated.View>
        </View>
      </Animated.View>
    </Pressable>
  );
}
