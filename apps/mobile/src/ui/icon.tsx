// Íconos: lucide-react-native (los mismos de la web). <Icon as={FileText} />
// toma el color del token y el tamaño del control que lo contiene.
import type { LucideIcon, LucideProps } from 'lucide-react-native';
import { createContext, useContext } from 'react';

import { useTokens } from '@/theme/theme';
import type { Palette } from '@/theme/tokens';

export interface IconContextValue {
  color?: string;
  size?: number;
}

/** Botones y badges publican aquí el color/tamaño de su texto para sus íconos. */
export const IconContext = createContext<IconContextValue>({});

export interface IconProps extends Omit<LucideProps, 'color'> {
  as: LucideIcon;
  /** Token de color (p. ej. 'mutedForeground') o color literal. */
  color?: keyof Palette | (string & {});
  size?: number;
}

export function Icon({ as: Component, color, size, strokeWidth = 2, ...props }: IconProps) {
  const tokens = useTokens();
  const inherited = useContext(IconContext);
  const resolved = color ? ((tokens as unknown as Record<string, string>)[color] ?? color) : inherited.color ?? tokens.foreground;
  return <Component color={resolved} size={size ?? inherited.size ?? 16} strokeWidth={strokeWidth} {...props} />;
}
