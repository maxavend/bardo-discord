// InputGroup (input-group.tsx): campo con adornos (ícono, botón, texto) dentro
// de la misma píldora. <InputGroup><InputGroupAddon><Icon as={Search}/></InputGroupAddon>
//   <InputGroupInput placeholder="Buscar" /></InputGroup>
import { createContext, forwardRef, useContext, useState, type ComponentRef, type ReactNode } from 'react';
import { TextInput, View, type TextInputProps, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { Button, type ButtonProps } from './button';
import { Search } from 'lucide-react-native';
import { Icon, IconContext } from './icon';
import { Text } from './text';

const FocusContext = createContext<(focused: boolean) => void>(() => {});

export interface InputGroupProps extends ViewProps {
  invalid?: boolean;
  disabled?: boolean;
  multiline?: boolean;
  className?: string;
  children?: ReactNode;
}

export function InputGroup({ invalid, disabled, multiline, className, children, ...props }: InputGroupProps) {
  const [focused, setFocused] = useState(false);
  return (
    <FocusContext.Provider value={setFocused}>
    <View
      className={cn(
        'w-full min-w-0 flex-row items-center border bg-input-50',
        multiline ? 'min-h-24 flex-col items-stretch rounded-2xl' : 'min-h-11 rounded-3xl',
        invalid ? 'border-destructive' : focused ? 'border-ring' : 'border-transparent',
        disabled && 'opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </View>
    </FocusContext.Provider>
  );
}

export function InputGroupAddon({ align = 'inline-start', className, children, ...props }: ViewProps & { align?: 'inline-start' | 'inline-end' | 'block-start' | 'block-end'; className?: string }) {
  const tokens = useTokens();
  return (
    <IconContext.Provider value={{ color: tokens.mutedForeground, size: 18 }}>
      <View
        className={cn(
          'flex-row items-center justify-center gap-2 py-2',
          align === 'inline-start' && 'pl-4',
          align === 'inline-end' && 'pr-2',
          (align === 'block-start' || align === 'block-end') && 'w-full justify-start px-3',
          className,
        )}
        {...props}
      >
        {typeof children === 'string' ? <Text tone="muted" weight="medium">{children}</Text> : children}
      </View>
    </IconContext.Provider>
  );
}

export const InputGroupInput = forwardRef<ComponentRef<typeof TextInput>, TextInputProps & { className?: string }>(function InputGroupInput(
  { className, onFocus, onBlur, ...props },
  ref,
) {
  const tokens = useTokens();
  const setFocused = useContext(FocusContext);
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={tokens.mutedForeground}
      selectionColor={tokens.primary}
      cursorColor={tokens.primary}
      maxFontSizeMultiplier={1.6}
      onFocus={event => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        setFocused(false);
        onBlur?.(event);
      }}
      className={cn('min-h-[42px] min-w-0 flex-1 bg-transparent px-2.5 py-0 font-sans text-[17px] text-foreground', props.multiline && 'py-2.5', className)}
      {...props}
    />
  );
});

export function InputGroupButton({ size = 'xs', variant = 'ghost', className, ...props }: ButtonProps) {
  return <Button size={size} variant={variant} className={cn('rounded-full', className)} {...props} />;
}

export function InputGroupText({ className, children }: { className?: string; children?: ReactNode }) {
  return <Text tone="muted" className={className}>{children}</Text>;
}

/** Búsqueda de listas con la acción de borrado nativa del campo iOS. */
export function SearchField({ className, ...input }: Pick<TextInputProps,
  'accessibilityLabel' | 'placeholder' | 'value' | 'maxLength' | 'onChangeText' | 'autoFocus'> & { className?: string }) {
  return (
    <InputGroup className={className}>
      <InputGroupAddon><Icon as={Search} size={18} /></InputGroupAddon>
      <InputGroupInput {...input} returnKeyType="search" autoCorrect={false}
        autoCapitalize="none" clearButtonMode="while-editing" />
    </InputGroup>
  );
}
