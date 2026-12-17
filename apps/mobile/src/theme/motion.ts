// Movimiento de Bardo en Reanimated 4. Los valores son los tokens de la web
// (styles.css:37-69, Transitions.dev): ganan sobre las tablas genéricas para
// mantener paridad. Todo corre en el hilo de UI; reduce motion es obligatorio:
// cada config lleva ReduceMotion.System y useMotion() da la versión reducida.
//
// Reglas (skill animate-expo): sin hover → estado presionado; cambios de pestaña
// sin deslizar; transform/opacity antes que layout; nunca scale(0); springs solo
// cuando un dedo arrastra o suelta.
import { useMemo } from 'react';
import {
  Easing,
  FadeIn,
  FadeOut,
  Keyframe,
  ReduceMotion,
  useReducedMotion,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated';

import { cssEasing, distance, duration, scale } from './motion-tokens';

/** --duration-* (ms). */
export { duration, cssEasing, distance, scale, blur } from './motion-tokens';

/** Las mismas curvas como funciones de Reanimated. */
export const easing = {
  /** --ease-smooth-out */
  smoothOut: Easing.bezier(0.22, 1, 0.36, 1),
  /** --ease-bounce */
  bounce: Easing.bezier(0.34, 1.36, 0.64, 1),
  /** --ease-bounce-strong */
  bounceStrong: Easing.bezier(0.34, 3.85, 0.64, 1),
  standard: Easing.bezier(0.4, 0, 0.2, 1),
  /** CSS `ease` */
  ease: Easing.bezier(0.25, 0.1, 0.25, 1),
  /** CSS `ease-in-out` (motion/react easeInOut) */
  easeInOut: Easing.bezier(0.42, 0, 0.58, 1),
  /** CSS `ease-out` */
  easeOut: Easing.bezier(0, 0, 0.58, 1),
  linear: Easing.linear,
  sheet: Easing.bezier(0.32, 0.72, 0, 1),
  /** .boot-content (main.jsx) */
  bootContent: Easing.bezier(0.16, 1, 0.3, 1),
  /** Punto del hub de escritorio: alcance y asentamiento. */
  dotReach: Easing.bezier(0.3, 0, 0.2, 1),
  dotSettle: Easing.bezier(0.5, 0, 0.1, 1),
  /** Vaivén de las ondas del logotipo animado. */
  wave: Easing.bezier(0.45, 0, 0.55, 1),
} as const;

/**
 * Resortes. Los de interacción vienen de la tabla de animate-expo (duración +
 * dampingRatio); los de íconos replican los valores de motion/react de la web.
 */
export const spring = {
  settle: { duration: 400, dampingRatio: 1 },
  snapBack: { duration: 400, dampingRatio: 0.8 },
  sheet: { duration: 300, dampingRatio: 0.8 },
  iconUpload: { stiffness: 200, damping: 10, mass: 1 },
  iconCopy: { stiffness: 160, damping: 17, mass: 1 },
  iconDelete: { stiffness: 500, damping: 30, mass: 1 },
  iconPlayPause: { stiffness: 260, damping: 20, mass: 1 },
  iconSettings: { stiffness: 50, damping: 10, mass: 1 },
} as const satisfies Record<string, WithSpringConfig>;

/** Config de withTiming con la curva de Bardo y reduce motion del sistema. */
export function timing(ms: number = duration.fast, curve = easing.smoothOut): WithTimingConfig {
  return { duration: ms, easing: curve, reduceMotion: ReduceMotion.System };
}

export function springConfig(config: WithSpringConfig): WithSpringConfig {
  return { ...config, reduceMotion: ReduceMotion.System };
}

/** Transición CSS de Reanimated para cambios de estado sin gesto (press, toggle, color). */
export function cssTransition(
  properties: string | string[],
  ms: number = duration.fast,
  curve: keyof typeof cssEasing = 'smoothOut',
) {
  return {
    transitionProperty: properties,
    transitionDuration: ms,
    transitionTimingFunction: cssEasing[curve],
  } as const;
}

// ---------------------------------------------------------------------------
// Entradas y salidas (layout animations). Se construyen una vez, a nivel de
// módulo. Todas respetan reduce motion del sistema (saltan al estado final).

const sys = ReduceMotion.System;

/** .route-active: opacity .8 → 1, 150 ms (cada vista raíz de módulo). */
export const routeEnter = new Keyframe({
  0: { opacity: 0.8 },
  100: { opacity: 1, easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** .library-inner: translateY 8 → 0, 250 ms. */
export const libraryContentEnter = new Keyframe({
  0: { transform: [{ translateY: distance.base }] },
  100: { transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.fast).reduceMotion(sys);

/** [data-slot=tabs-content]: opacity .75 + translateY 4 → 1/0, 150 ms. */
export const panelEnter = new Keyframe({
  0: { opacity: 0.75, transform: [{ translateY: distance.micro }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** .tab-swap: opacity 0 + translateY 4 → 1/0, 250 ms. Con reduce motion queda solo el fundido. */
export const tabSwap = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.micro }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.fast).reduceMotion(sys);
export const tabSwapReduced = FadeIn.duration(duration.fast).easing(easing.smoothOut).reduceMotion(ReduceMotion.Never);

/** .header-slot-enter: opacity .72 + translateY 4, 250 ms (acciones de cabecera por vista). */
export const headerSlotEnter = new Keyframe({
  0: { opacity: 0.72, transform: [{ translateY: distance.micro }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.fast).reduceMotion(sys);

/** .boot-screen: fundido 280 ms. */
export const bootScreenEnter = FadeIn.duration(280).easing(easing.smoothOut).reduceMotion(sys);
/** .boot-content: opacity 0, translateY 8, scale .98 → 1/0/1, 360 ms. */
export const bootContentEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.base }, { scale: scale.s98 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: easing.bootContent },
}).duration(360).reduceMotion(sys);

/** Velo de diálogos y popovers: fundido 100 ms. */
export const overlayEnter = FadeIn.duration(100).easing(easing.smoothOut).reduceMotion(sys);
export const overlayExit = FadeOut.duration(100).easing(easing.smoothOut).reduceMotion(sys);

/** Diálogo centrado: opacity + scale .985 → 1 en 150 ms; sale en 80 ms. */
export const dialogEnter = new Keyframe({
  0: { opacity: 0, transform: [{ scale: scale.dialogFrom }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);
export const dialogExit = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: scale.dialogFrom }], easing: easing.smoothOut },
}).duration(duration.micro).reduceMotion(sys);

/** Diálogo-hoja en teléfono (<640): opacity + translateY 24 → 0, 200 ms. */
export const sheetEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 24 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(200).reduceMotion(sys);
export const sheetExit = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: 24 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** Popover: fundido 100 ms. */
export const popoverEnter = overlayEnter;
export const popoverExit = overlayExit;

/** Menú JS (cuando no se usa el UIMenu nativo): fade + zoom .95 + 8 px, 100 ms, `ease`. */
export const menuEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: -distance.base }, { scale: scale.menuFrom }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: easing.ease },
}).duration(100).reduceMotion(sys);
export const menuExit = FadeOut.duration(100).easing(easing.ease).reduceMotion(sys);

/** Tooltip: fade + zoom .95 + 8 px, 150 ms `ease`. */
export const tooltipEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.base }, { scale: scale.menuFrom }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: easing.ease },
}).duration(duration.quick).reduceMotion(sys);
export const tooltipExit = FadeOut.duration(duration.quick).easing(easing.ease).reduceMotion(sys);

/** Toast: translateY 8 → 0, 200 ms `ease`, sin fundido de entrada. */
export const toastEnter = new Keyframe({
  0: { transform: [{ translateY: distance.base }] },
  100: { transform: [{ translateY: 0 }], easing: easing.ease },
}).duration(200).reduceMotion(sys);

/** .t-panel-slide / dock del grabador: opacity 0 + translateY 8 → 1/0, 150 ms. */
export const panelSlideEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.base }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/**
 * Estado de movimiento de la pantalla. `reduced` viene del sistema
 * (Configuración > Accesibilidad > Movimiento). `timing()` devuelve duración 0
 * con reduce motion para cambios que no deben animarse.
 */
export function useMotion() {
  const reduced = useReducedMotion();
  return useMemo(
    () => ({
      reduced,
      timing: (ms: number = duration.fast, curve = easing.smoothOut): WithTimingConfig =>
        reduced ? { duration: 0 } : { duration: ms, easing: curve },
      transition: (properties: string | string[], ms: number = duration.fast, curve: keyof typeof cssEasing = 'smoothOut') =>
        cssTransition(properties, reduced ? 0 : ms, curve),
      tabSwap: reduced ? tabSwapReduced : tabSwap,
    }),
    [reduced],
  );
}

export { useReducedMotion, ReduceMotion };
