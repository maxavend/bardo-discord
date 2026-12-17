// Texto de Bardo: Inter para el cuerpo y Lexend para títulos, con el peso como
// familia (iOS no sintetiza pesos). Respeta Dynamic Type (allowFontScaling) con
// un tope para que controles compactos no se rompan.
import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { cn } from '@/lib/cn';

export type TextVariant = 'body' | 'small' | 'caption' | 'label' | 'title' | 'heading' | 'display';
export type TextTone = 'default' | 'muted' | 'primary' | 'destructive' | 'inherit';
export type TextWeight = 'regular' | 'medium' | 'semibold' | 'bold';

const variantClass: Record<TextVariant, string> = {
  body: 'text-sm',
  small: 'text-13',
  caption: 'text-xs',
  label: 'text-sm',
  title: 'text-base',
  heading: 'text-lg tracking-tight',
  display: 'text-24 tracking-tight',
};

const defaultWeight: Record<TextVariant, TextWeight> = {
  body: 'regular',
  small: 'regular',
  caption: 'regular',
  label: 'medium',
  title: 'medium',
  heading: 'medium',
  display: 'semibold',
};

const toneClass: Record<TextTone, string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  primary: 'text-primary',
  destructive: 'text-destructive',
  inherit: '',
};

const sansFamily: Record<TextWeight, string> = {
  regular: 'font-sans',
  medium: 'font-sans-medium',
  semibold: 'font-sans-semibold',
  bold: 'font-sans-bold',
};
const headingFamily: Record<TextWeight, string> = {
  regular: 'font-heading',
  medium: 'font-heading-medium',
  semibold: 'font-heading-semibold',
  bold: 'font-heading-bold',
};

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
  weight?: TextWeight;
  /** Fuerza Lexend (por defecto en title/heading/display). */
  heading?: boolean;
  className?: string;
}

export function textClassName({ variant = 'body', tone = 'default', weight, heading }: Pick<TextProps, 'variant' | 'tone' | 'weight' | 'heading'> = {}) {
  const useHeading = heading ?? (variant === 'title' || variant === 'heading' || variant === 'display');
  const w = weight ?? defaultWeight[variant];
  return cn(variantClass[variant], toneClass[tone], useHeading ? headingFamily[w] : sansFamily[w]);
}

export function Text({ variant = 'body', tone = 'default', weight, heading, className, maxFontSizeMultiplier = 1.8, ...props }: TextProps) {
  return (
    <RNText
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      className={cn(textClassName({ variant, tone, weight, heading }), className)}
      {...props}
    />
  );
}

/** Título accesible (VoiceOver lo anuncia como encabezado). */
export function Heading({ variant = 'heading', ...props }: TextProps) {
  return <Text accessibilityRole="header" variant={variant} {...props} />;
}
