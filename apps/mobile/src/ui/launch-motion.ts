import type { AnimationObject } from 'lottie-react-native';

import light from '../../assets/motion/bardo-light.json';
import dark from '../../assets/motion/bardo-dark.json';

// Figma 3:2 y 3:13, a 60 fps. Entrada → ciclo de espera → zoom de 600 ms.
// La composición exportada tiene dos ciclos para previsualizarla sin código.
export const INTRO = 550;
export const LOOP = 1000;
export const REVEAL = 2560;
export const ZOOM = 600;
export const END = REVEAL + ZOOM;
export const TOTAL = 3800;

// AppDelegate registra el inicio al mostrar el primer fotograma de Lottie.
// En otras plataformas o sin vista nativa se reproduce desde cero.
export function launchHandoff(epoch: unknown, now: number) {
  if (typeof epoch !== 'number' || !Number.isFinite(epoch) || epoch <= 0 || epoch > now) return 0;
  const elapsed = now - epoch;
  return elapsed < INTRO ? elapsed : INTRO + (elapsed - INTRO) % LOOP;
}

/** El progreso de Lottie se controla en el hilo de UI. La espera no limita la
 * duración de la carga. Si llega el contenido a mitad de onda, la terminamos
 * antes de hacer zoom para que el punto coincida con la máscara. */
export function advanceLaunch(time: number, delta: number, ready: boolean) {
  'worklet';
  if (time >= REVEAL) return Math.min(END, time + delta);
  if (time < INTRO) {
    if (time + delta < INTRO) return time + delta;
    return ready ? REVEAL : INTRO;
  }
  const phase = time - INTRO;
  if (!ready) return INTRO + ((phase + delta) % LOOP);
  if (phase >= 780 || phase === 0) return REVEAL;
  return phase + delta * 4 >= 780 ? REVEAL : time + delta * 4;
}

// La pantalla real se asienta detrás de la apertura desde el primer
// fotograma en el que empieza a desaparecer la tinta del punto.
export function launchContentScale(time: number) {
  'worklet';
  if (time < REVEAL || time >= END) return 1;
  const progress = Math.max(0, (time - REVEAL - 66) / (ZOOM - 66));
  return 1 + 0.055 * (1 - progress) ** 3;
}

// Mantiene la marca en 104 pt y el círculo centrado en el punto. El último
// fotograma debe descubrir incluso la esquina más lejana en un iPad.
export function launchSource(scheme: 'light' | 'dark', width: number, height: number): AnimationObject {
  const original = scheme === 'dark' ? dark : light;
  const scene: AnimationObject = JSON.parse(JSON.stringify(original));
  scene.w = Math.round(width);
  scene.h = Math.round(height);
  const [canvas, camera, , , , , aperture] = scene.layers;
  canvas.ks.p.k = [scene.w / 2, scene.h / 2, 0];
  const [surface, hole] = aperture.shapes;
  surface.s.k = [scene.w + 4, scene.h + 4];
  const diameter = 104 * 54 / 215;
  const endScale = Math.max(36, (Math.hypot(scene.w, scene.h) + 4) / diameter);
  if (endScale > 36) {
    for (const [index, frame] of camera.ks.s.k.entries()) {
      const factor = 1 + (frame.s[0] / 100 - 1) * (endScale - 1) / 35;
      frame.s = [factor * 100, factor * 100, 100];
      hole.s.k[index + 2].s = [factor * diameter, factor * diameter];
    }
  }
  return scene;
}
