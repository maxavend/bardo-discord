// Checkbox (checkbox.tsx): caja de 16 px, radio 5, bg-input/90; marcada en
// primary con el check de lucide. Área táctil ampliada a 44 px.
import * as Haptics from 'expo-haptics';
import { Check, Minus } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { cn } from '@/lib/cn';
import { duration, easing } from '@/theme/motion';
import { useTokens } from '@/theme/theme';

export interface CheckboxProps {
  checked: boolean | 'indeterminate';
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
  accessibilityLabel?: string;
  className?: string;
}

const checkIn = ZoomIn.duration(duration.quick).easing(easing.bounce);

export function Checkbox({ checked, onCheckedChange, disabled, invalid, accessibilityLabel, className }: CheckboxProps) {
  const tokens = useTokens();
  const on = checked === true || checked === 'indeterminate';
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: checked === 'indeterminate' ? 'mixed' : checked, disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={14}
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onCheckedChange?.(checked !== true);
      }}
      className={cn(disabled && 'opacity-50', className)}
    >
      <View
        style={{ borderRadius: 5 }}
        className={cn('size-4 items-center justify-center border', on ? 'border-primary bg-primary' : 'border-transparent bg-input-90', invalid && !on && 'border-destructive')}
      >
        {on ? (
          <Animated.View entering={checkIn}>
            {checked === 'indeterminate' ? <Minus size={12} color={tokens.primaryForeground} strokeWidth={3} /> : <Check size={12} color={tokens.primaryForeground} strokeWidth={3} />}
          </Animated.View>
        ) : null}
      </View>
    </Pressable>
  );
}
