import { advanceLaunch, END, INTRO, LOOP, REVEAL, TOTAL, ZOOM, launchContentScale, launchHandoff, launchSource } from '../../src/ui/launch-motion';

test('el relevo de Swift a RN conserva la fase aunque el arranque tarde varios ciclos', () => {
  expect(launchHandoff(null, 12345)).toBe(0);
  expect(launchHandoff(8000, 3000)).toBe(0);
  expect(launchHandoff(1000, 1250)).toBe(250);
  expect(launchHandoff(1000, 1000 + INTRO + 4 * LOOP + 217)).toBe(INTRO + 217);
});

test('la sesión rápida salta la espera y la lenta termina su onda antes del zoom', () => {
  expect(advanceLaunch(0, 16, true)).toBe(16);
  expect(advanceLaunch(INTRO - 8, 16, true)).toBe(REVEAL);
  let time = 0;
  for (let i = 0; i < 1250; i++) time = advanceLaunch(time, 16, false);
  expect(time).toBeGreaterThanOrEqual(INTRO);
  expect(time).toBeLessThan(INTRO + LOOP);
  for (let i = 0; i < 14; i++) time = advanceLaunch(time, 16, true);
  expect(time).toBeGreaterThanOrEqual(REVEAL);
  expect(advanceLaunch(REVEAL, ZOOM - 1, true)).toBe(END - 1);
  expect(advanceLaunch(END - 1, 16, false)).toBe(END);
});

test('el contenido recupera su tamaño antes de retirar la máscara', () => {
  expect(launchContentScale(INTRO)).toBe(1);
  expect(launchContentScale(REVEAL + 66)).toBeCloseTo(1.055);
  expect(launchContentScale(REVEAL + 300)).toBeGreaterThan(1);
  expect(launchContentScale(REVEAL + 300)).toBeLessThan(1.055);
  expect(launchContentScale(END)).toBe(1);
});

test.each(['light', 'dark'] as const)('el Lottie %s descubre toda la pantalla y usa solo vectores', scheme => {
  for (const [w, h] of [[320, 568], [430, 932], [1024, 1366], [393, 852]]) {
    const scene = launchSource(scheme, w, h);
    const [canvas, camera, , , , , backdrop] = scene.layers;
    const [surface, iris, fill] = backdrop.shapes;
    expect(scene.assets).toHaveLength(0);
    expect(scene.op / scene.fr * 1000).toBe(TOTAL);
    expect(canvas.ks.p.k).toEqual([w / 2, h / 2, 0]);
    expect(surface.s.k[0]).toBeGreaterThan(w);
    expect(surface.s.k[1]).toBeGreaterThan(h);
    expect(fill.r).toBe(2);
    expect(iris.p.k).toEqual(camera.ks.p.k);
    const zoom = camera.ks.s.k;
    const diameter = iris.s.k[2].s[0];
    expect(zoom[0].t / scene.fr * 1000).toBeCloseTo(REVEAL);
    expect(zoom.at(-1).t / scene.fr * 1000).toBeCloseTo(END);
    expect(END - REVEAL).toBe(600);
    expect(iris.s.k.at(-1).s[0]).toBeGreaterThan(Math.hypot(w, h));
    for (const [i, key] of zoom.entries()) {
      expect(iris.s.k[i + 2].t).toBe(key.t);
      expect(iris.s.k[i + 2].s[0]).toBeCloseTo(diameter * key.s[0] / 100, 2);
    }
  }
});
