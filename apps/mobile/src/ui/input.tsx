// Input / Textarea (activity-app/src/components/ui/input.tsx, textarea.tsx):
// fondo bg-input/50, sin borde, anillo de foco con --ring. `invalid` = aria-invalid.
import { forwardRef, useState, type ComponentRef } from 'react';
import { TextInput, type TextInputProps } from 'react-native';

import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';

export interface InputProps extends TextInputProps {
  invalid?: boolean;
  className?: string;
}

function useFieldChrome(invalid?: boolean, editable = true) {
  const [focused, setFocused] = useState(false);
  const chrome = cn(
    'border',
    invalid ? 'border-destructive' : focused ? 'border-ring' : 'border-transparent',
    !editable && 'opacity-50',
  );
  return { focused, setFocused, chrome };
}

export const Input = forwardRef<ComponentRef<typeof TextInput>, InputProps>(function Input(
  { invalid, className, onFocus, onBlur, editable = true, ...props },
  ref,
) {
  const tokens = useTokens();
  const { setFocused, chrome } = useFieldChrome(invalid, editable);
  return (
    <TextInput
      ref={ref}
      editable={editable}
      placeholderTextColor={tokens.mutedForeground}
      selectionColor={tokens.primary}
      cursorColor={tokens.primary}
      maxFontSizeMultiplier={1.6}
      accessibilityState={{ disabled: !editable }}
      aria-invalid={invalid}
      onFocus={event => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        setFocused(false);
        onBlur?.(event);
      }}
      className={cn('min-h-11 w-full min-w-0 rounded-3xl bg-input-50 px-4 py-0 font-sans text-[17px] text-foreground', chrome, className)}
      {...props}
    />
  );
});

// El título se escribe directamente sobre la página y crece con el contenido.
export function TitleInput(props: InputProps) {
  return <Input {...props} multiline scrollEnabled={false}
    className="min-h-11 rounded-xl bg-transparent px-1 py-2 font-heading-semibold text-[20px] leading-6" />;
}

export const Textarea = forwardRef<ComponentRef<typeof TextInput>, InputProps>(function Textarea(
  { invalid, className, onFocus, onBlur, editable = true, ...props },
  ref,
) {
  const tokens = useTokens();
  const { setFocused, chrome } = useFieldChrome(invalid, editable);
  return (
    <TextInput
      ref={ref}
      multiline
      textAlignVertical="top"
      editable={editable}
      placeholderTextColor={tokens.mutedForeground}
      selectionColor={tokens.primary}
      cursorColor={tokens.primary}
      maxFontSizeMultiplier={1.6}
      aria-invalid={invalid}
      accessibilityState={{ disabled: !editable }}
      onFocus={event => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={event => {
        setFocused(false);
        onBlur?.(event);
      }}
      className={cn('min-h-24 w-full min-w-0 rounded-2xl bg-input-50 px-4 py-3 font-sans text-[17px] leading-6 text-foreground', chrome, className)}
      {...props}
    />
  );
});
