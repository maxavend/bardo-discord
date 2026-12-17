// Movimiento propio de Notas de voz (voice-library.css), con los tokens de
// src/theme/motion.ts. Todas las entradas respetan «Reducir movimiento».
// EQUIPO: voice.
import { Keyframe } from 'react-native-reanimated';

import { distance, duration, easing, ReduceMotion } from '@/theme/motion';

const sys = ReduceMotion.System;

/** .t-panel-slide[data-open]: opacity .2 + translateY 4 → 1/0, 150 ms. Sin salida (la web no tiene). */
export const panelSlide = new Keyframe({
  0: { opacity: 0.2, transform: [{ translateY: distance.micro }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** .voice-detail-pane (móvil): opacity .3 + translateX 8 → 1/0, 150 ms. */
export const detailPaneEnter = new Keyframe({
  0: { opacity: 0.3, transform: [{ translateX: distance.base }] },
  100: { opacity: 1, transform: [{ translateX: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** .voice-list-pane (móvil): opacity .5 + translateX −6 → 1/0, 150 ms. */
export const listPaneEnter = new Keyframe({
  0: { opacity: 0.5, transform: [{ translateX: -distance.small }] },
  100: { opacity: 1, transform: [{ translateX: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** Dock del grabador: opacity 0 + translateY 8 → 1/0, 150 ms. */
export const dockEnter = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: distance.base }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: easing.smoothOut },
}).duration(duration.quick).reduceMotion(sys);

/** Filas y botón de reproducir: escala .98 en 120 ms. */
export const ROW_PRESS_SCALE = 0.98;
export const PRESS_MS = 120;
