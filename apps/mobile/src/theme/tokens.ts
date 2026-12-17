// Tokens de Bardo (identidad «tinta, papel y punto») para usar fuera de className.
// Colores: src/theme/palette.ts (generado desde src/global.css).
// Fuente de verdad visual: activity-app/src/styles.css. No inventes valores:
// si falta uno, agrégalo aquí y en global.css con el mismo número.
import type { TextStyle, ViewStyle } from 'react-native';

export { palettes, cssColorNames } from './palette';
export type { ColorScheme, Palette } from './palette';

/** --radius 0.625rem = 10 px y su escala (styles.css:1980-1986). Píldoras: 9999. */
export const radius = {
  sm: 6,
  md: 8,
  lg: 10,
  xl: 14,
  '2xl': 18,
  '3xl': 22,
  '4xl': 26,
  /** --bardo-container-radius = 4xl */
  container: 26,
  full: 9999,
} as const;

/**
 * Familias por peso. iOS registra cada TTF con su nombre PostScript; no hay
 * síntesis de pesos con una sola familia. 450 → 400 y 650 → 600 (la web usa
 * Inter Variable con eje opsz; aquí son estáticas: desviación documentada).
 */
export const fonts = {
  sans: 'Inter-Regular',
  sansMedium: 'Inter-Medium',
  sansSemibold: 'Inter-SemiBold',
  sansBold: 'Inter-Bold',
  heading: 'Lexend-Regular',
  headingMedium: 'Lexend-Medium',
  headingSemibold: 'Lexend-SemiBold',
  headingBold: 'Lexend-Bold',
} as const;

export type FontWeightName = 'regular' | 'medium' | 'semibold' | 'bold';

export function fontFamily(kind: 'sans' | 'heading', weight: FontWeightName = 'regular'): string {
  const suffix = weight === 'regular' ? '' : weight === 'medium' ? 'Medium' : weight === 'semibold' ? 'Semibold' : 'Bold';
  return fonts[`${kind}${suffix}` as keyof typeof fonts];
}

/** Escala de Tailwind (tamaño / alto de línea) más los tamaños propios de la web. */
export const fontSize = {
  '2xs': { fontSize: 10, lineHeight: 14 },
  '11': { fontSize: 11, lineHeight: 14 },
  xs: { fontSize: 12, lineHeight: 16 },
  '13': { fontSize: 13, lineHeight: 18 },
  sm: { fontSize: 14, lineHeight: 20 },
  '15': { fontSize: 15, lineHeight: 22 },
  base: { fontSize: 16, lineHeight: 24 },
  '17': { fontSize: 17, lineHeight: 24 },
  lg: { fontSize: 18, lineHeight: 28 },
  '19': { fontSize: 19, lineHeight: 26 },
  '20': { fontSize: 20, lineHeight: 28 },
  '24': { fontSize: 24, lineHeight: 30 },
} as const satisfies Record<string, Pick<TextStyle, 'fontSize' | 'lineHeight'>>;

/** Interletrado de títulos (em → puntos se calcula con el tamaño). */
export const tracking = { tight: -0.01, tighter: -0.02, heading: -0.025 } as const;
export const letterSpacing = (fontSizePt: number, em: number) => fontSizePt * em;

/** Capas (z-index) de styles.css. */
export const zIndex = {
  webHomeStickyToolbar: 20,
  webHomeHeader: 30,
  sessionDock: 35,
  header: 40,
  overlay: 50,
  keyboardToolbar: 90,
} as const;

/** Medidas de layout de la web que el shell reutiliza. */
export const layout = {
  /** --bardo-topbar: 56 escritorio / 64 bajo 768 px. */
  topbar: 64,
  topbarRegular: 56,
  /** Ancho de lectura --bardo-content. */
  content: 690,
  libraryColumn: 760,
  /** Barra del hub móvil: alto 62 (54 minimizada), separación inferior 10. */
  hubBarHeight: 62,
  hubBarMinimized: 54,
  hubBarGap: 10,
  /** Mínimo táctil (styles.css usa 44 en botones de cabecera). */
  touchTarget: 44,
  /** Contenido sobre la barra del hub: 96 + área segura. */
  hubContentInset: 96,
} as const;

/**
 * Sombras. RN 0.88 (New Architecture) acepta `boxShadow` como en CSS.
 * En oscuro las tarjetas no llevan sombra (styles.css:112-115).
 */
export const shadow = {
  card: '0 1px 3px 0 rgba(0, 0, 0, 0.04)',
  bardoCardLight: '0 1px 2px rgba(48, 34, 70, 0.05), 0 8px 24px -14px rgba(52, 30, 84, 0.22)',
  header: '0 1px 3px rgba(0, 0, 0, 0.04)',
  hubBar: '0 10px 30px -8px rgba(0, 0, 0, 0.45)',
  lens: '0 8px 22px -6px rgba(0, 0, 0, 0.5)',
  dock: '0 8px 32px -4px rgba(0, 0, 0, 0.12), 0 2px 8px -2px rgba(0, 0, 0, 0.06)',
  segment: '0 1px 2px rgba(0, 0, 0, 0.06)',
  popover: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)',
  dialog: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
} as const satisfies Record<string, NonNullable<ViewStyle['boxShadow']>>;

/** Fondo del velo de diálogos: black/30 (dialog.tsx:35). */
export const overlayColor = 'rgba(0, 0, 0, 0.3)';

// Mezclas de tarjeta con muted (75 %) o primary (11 %) en styles.source.css.
export const libraryColors = {
  dark: { panel: '#25232C', featured: '#2F293C' },
  light: { panel: '#F4F3F8', featured: '#F0E6FC' },
} as const;
