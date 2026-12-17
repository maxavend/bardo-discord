// Valores de movimiento de la web (styles.css: --duration-*, --ease-*,
// --distance-*, --scale-*, --blur-*) sin dependencias: sirven en pruebas,
// en estilos y como base de src/theme/motion.ts (Reanimated).
export const duration = {
  stagger: 40,
  micro: 80,
  quick: 150,
  fast: 250,
  medium: 350,
  slow: 400,
  verySlow: 500,
} as const;

/** Curvas como cubic-bezier, para transiciones CSS de Reanimated (`transitionTimingFunction`). */
export const cssEasing = {
  smoothOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  bounce: 'cubic-bezier(0.34, 1.36, 0.64, 1)',
  bounceStrong: 'cubic-bezier(0.34, 3.85, 0.64, 1)',
  /** Curva por defecto de Tailwind (transition-transform del switch). */
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  ease: 'ease',
  easeInOut: 'ease-in-out',
  easeOut: 'ease-out',
  linear: 'linear',
  /** Capsula del hub y hojas de iOS. */
  sheet: 'cubic-bezier(0.32, 0.72, 0, 1)',
} as const;

/** --distance-* (px). */
export const distance = { micro: 4, small: 6, base: 8, medium: 12, large: 30 } as const;
/** --scale-* */
export const scale = { s96: 0.96, s97: 0.97, s98: 0.98, s99: 0.99, dialogFrom: 0.985, menuFrom: 0.95, pressHub: 0.94 } as const;
/** --blur-* (px); en RN se usa con expo-blur / expo-glass-effect, nunca animado. */
export const blur = { small: 2, base: 3, large: 8, header: 20, hub: 22 } as const;
