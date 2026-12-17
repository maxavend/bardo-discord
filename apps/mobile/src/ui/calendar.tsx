// Calendar y TimePicker: DatePicker nativo de SwiftUI (@expo/ui) con el acento
// de Bardo. La web usa calendar.jsx + time-picker.jsx; aquí la rueda/calendario
// del sistema resuelve accesibilidad y Dynamic Type.
import { DatePicker, Host } from '@expo/ui/swift-ui';
import { datePickerStyle, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';

import { useColorScheme, useTokens } from '@/theme/theme';

export interface CalendarProps {
  value: Date;
  onChange: (date: Date) => void;
  min?: Date;
  max?: Date;
  /** 'graphical' = mes completo; 'compact' = botón que abre el calendario. */
  variant?: 'graphical' | 'compact';
  title?: string;
}

export function Calendar({ value, onChange, min, max, variant = 'graphical', title = 'Fecha' }: CalendarProps) {
  const scheme = useColorScheme();
  const tokens = useTokens();
  return (
    <Host matchContents={variant === 'compact'} colorScheme={scheme} style={variant === 'graphical' ? { width: '100%', height: 360 } : undefined}>
      <DatePicker
        title={title}
        selection={value}
        range={min || max ? { start: min, end: max } : undefined}
        displayedComponents={['date']}
        onDateChange={onChange}
        modifiers={[datePickerStyle(variant), tint(tokens.primary), ...(variant === 'compact' ? [labelsHidden()] : [])]}
      />
    </Host>
  );
}

export interface TimePickerProps {
  value: Date;
  onChange: (date: Date) => void;
  variant?: 'compact' | 'wheel';
  title?: string;
}

export function TimePicker({ value, onChange, variant = 'compact', title = 'Hora' }: TimePickerProps) {
  const scheme = useColorScheme();
  const tokens = useTokens();
  return (
    <Host matchContents colorScheme={scheme}>
      <DatePicker
        title={title}
        selection={value}
        displayedComponents={['hourAndMinute']}
        onDateChange={onChange}
        modifiers={[datePickerStyle(variant), tint(tokens.primary), labelsHidden()]}
      />
    </Host>
  );
}
