// Field (field.tsx): etiqueta + control + descripción + error, con la
// accesibilidad unida (el error se anuncia). Orientación vertical u horizontal.
import { createContext, useContext, useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react-native';
import { Pressable, View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { Icon } from './icon';
import { Text, type TextProps } from './text';

const FieldContext = createContext<{ id: string; invalid?: boolean; disabled?: boolean }>({ id: '' });
export const useField = () => useContext(FieldContext);

export interface FieldProps extends ViewProps {
  orientation?: 'vertical' | 'horizontal';
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Field({ orientation = 'vertical', invalid, disabled, className, children, ...props }: FieldProps) {
  const id = useId();
  return (
    <FieldContext.Provider value={{ id, invalid, disabled }}>
      <View
        className={cn(orientation === 'vertical' ? 'w-full gap-2' : 'w-full flex-row items-center gap-3', disabled && 'opacity-50', className)}
        {...props}
      >
        {children}
      </View>
    </FieldContext.Provider>
  );
}

export function FieldGroup({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('w-full gap-5', className)} {...props} />;
}

export function FieldSet({ legend, className, children, ...props }: ViewProps & { legend?: string; className?: string }) {
  return (
    <View accessibilityRole="none" className={cn('gap-4', className)} {...props}>
      {legend ? <Text variant="title" accessibilityRole="header">{legend}</Text> : null}
      {children}
    </View>
  );
}

export function FieldLabel({ className, ...props }: TextProps) {
  const { id } = useField();
  return <Text nativeID={`${id}-label`} variant="label" className={cn('leading-snug', className)} {...props} />;
}

export function FieldDescription({ className, ...props }: TextProps) {
  return <Text variant="body" tone="muted" className={cn('leading-normal', className)} {...props} />;
}

export function FieldError({ className, children, ...props }: TextProps) {
  if (!children) return null;
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" tone="destructive" className={className} {...props}>
      {children}
    </Text>
  );
}

export function FieldContent({ className, ...props }: ViewProps & { className?: string }) {
  return <View className={cn('flex-1 gap-1', className)} {...props} />;
}

/** Campo que abre un selector en una hoja o en la misma ficha. */
export function FieldTrigger({ label, hint, expanded, disabled, onPress, children }: {
  label: string;
  hint?: string;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
      accessibilityState={{ expanded, disabled: !!disabled }} disabled={disabled} onPress={onPress}
      className={cn('min-h-11 w-full flex-row items-center gap-2 rounded-3xl border bg-input-50 px-4 active:bg-muted',
        expanded ? 'border-ring' : 'border-transparent', disabled && 'opacity-50')}>
      <View className="min-w-0 flex-1 flex-row items-center gap-2">{children}</View>
      <Icon as={ChevronDown} size={16} color="mutedForeground" style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
    </Pressable>
  );
}
