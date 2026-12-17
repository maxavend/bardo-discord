// Select: Picker nativo de iOS (SwiftUI, estilo menú) con el valor como etiqueta.
// API: <Select value onValueChange options={[{ value, label }]} placeholder />.
// variant "segmented" = control segmentado nativo (pocas opciones cortas).
import { Host, Picker, Text as SwiftText } from '@expo/ui/swift-ui';
import { accessibilityLabel as a11yLabel, controlSize, pickerStyle, tag, tint, disabled as swiftDisabled } from '@expo/ui/swift-ui/modifiers';

import { useColorScheme, useTokens } from '@/theme/theme';

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
}

export interface SelectProps<V extends string | number> {
  value: V | null;
  onValueChange: (value: V) => void;
  options: SelectOption<V>[];
  label?: string;
  accessibilityLabel?: string;
  variant?: 'menu' | 'segmented' | 'wheel' | 'inline';
  disabled?: boolean;
}

export function Select<V extends string | number>({ value, onValueChange, options, label, accessibilityLabel, variant = 'menu', disabled = false }: SelectProps<V>) {
  const scheme = useColorScheme();
  const tokens = useTokens();
  return (
    <Host matchContents={variant !== 'segmented'} colorScheme={scheme} style={variant === 'segmented' ? { height: 48, width: '100%' } : undefined}>
      <Picker<V | null>
        label={label}
        selection={value}
        onSelectionChange={next => (next !== null ? onValueChange(next) : undefined)}
        modifiers={[swiftDisabled(disabled), pickerStyle(variant), ...(variant === 'segmented' ? [controlSize('large')] : []), tint(tokens.primary), a11yLabel(accessibilityLabel ?? label ?? 'Elegir')]}
      >
        {options.map(option => (
          <SwiftText key={String(option.value)} modifiers={[tag(option.value)]}>
            {option.label}
          </SwiftText>
        ))}
      </Picker>
    </Host>
  );
}
