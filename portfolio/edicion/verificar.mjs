import sharp from 'sharp';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {scenes} from './contenido.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'behance');
const manifest = JSON.parse(readFileSync(join(root, 'web', 'bardo.json')));
const list = (path) =>
  readdirSync(path)
    .filter((f) => f.endsWith('.png'))
    .sort();
const pixels = (file) => sharp(file).removeAlpha().raw().toBuffer({resolveWithObject: true});
assert.equal(manifest.length, 13);
let n = 0;
for (const entry of manifest) {
  const folder = join(root, 'capturas', entry.id);
  const pngs = list(folder);
  for (const file of pngs) {
    const {
      data,
      info: {width, height, channels},
    } = await sharp(join(folder, file)).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    if (file.includes('pieza')) {
      assert.equal(channels, 4);
      assert.equal(data[3], 0);
      assert.equal(data[(Math.floor(height / 2) * width + Math.floor(width / 2)) * 4 + 3], 255);
    } else {
      assert.deepEqual([width, height], file.startsWith('movil') ? [1170, 2532] : [2880, 1800]);
    }
    n++;
  }
  for (const theme of ['claro', 'oscuro']) {
    const {
      data,
      info: {width, height},
    } = await pixels(join(root, 'web', entry[theme]));
    assert.deepEqual([width, height], [entry.width, entry.height]);
    // Los bordes de los recortes de interfaz deben caer sobre píxeles de fondo.
    if ([1, 2, 4, 6, 13, 16, 24].includes(parseInt(entry.id))) {
      for (const y of parseInt(entry.id) === 2 ? [0, height - 1] : [height - 1]) {
        const start = y * width * 3;
        for (let i = 0; i < width * 3; i++)
          assert.ok(Math.abs(data[start + i] - data[start + (i % 3)]) < 4, entry.id);
      }
    }
  }
}
assert.equal(n, 68);
const covers = list(dir);
assert.equal(covers.length, 4);
for (const cover of covers) {
  const {
    data,
    info: {width, height},
  } = await pixels(join(dir, cover));
  const scale = cover.includes('@2x') ? 2 : 1;
  assert.deepEqual([width, height], [808 * scale, 632 * scale]);
  const row = (y) => data.subarray(y * width * 3, (y + 1) * width * 3);
  const violet = (y) => row(y).some((b, i) => i % 3 === 2 && b > 190);
  const y = Array.from({length: 180}, (_, i) => i).find(violet);
  assert.ok(Math.abs(y - 76.6 * scale) < 1);
  assert.ok(Math.abs(row(324 * scale)[(3 * width) / 2] - row(324 * scale - 1)[(3 * width) / 2]) > 4);
}
const sizes = [];
for (const lang of ['es', 'en']) {
  const path = join(dir, lang === 'es' ? 'png-es' : 'png');
  const html = readFileSync(join(dir, lang === 'es' ? 'index.es.html' : 'index.html'), 'utf8');
  assert.ok(html.includes(lang === 'es' ? 'id="calendario"' : 'id="calendar"'));
  assert.ok(html.includes(lang === 'es' ? 'id="horario"' : 'id="time-slot"'));
  assert.ok(!/<img [^>]*src="(?!data:)/i.test(html));
  assert.equal(list(path).length, scenes.length);
  for (const [i, file] of list(path).entries()) {
    assert.ok(file.endsWith('-' + scenes[i][lang][0] + '.png'));
    const {
      data,
      info: {width, height},
    } = await pixels(join(path, file));
    assert.equal(width, 2800);
    if (lang === 'es') sizes.push(height);
    else assert.equal(height, sizes[i]);
    let edge = 0,
      min = 255,
      max = 0;
    for (let k = 0; k < data.length; k += 3) {
      const l = data[k + 1];
      if (l < min) min = l;
      if (l > max) max = l;
    }
    assert.ok(max - min > 125, file);
    for (const [y, inner] of [
      [0, 1],
      [height - 1, height - 2],
    ]) {
      for (let x = 0; x < width * 3; x++)
        edge = Math.max(edge, Math.abs(data[y * width * 3 + x] - data[inner * width * 3 + x]));
    }
    assert.ok(edge <= 5, file + ' borde ' + edge);
  }
}
console.log('OK · 68 capturas y piezas, 26 WebP, 4 portadas y 24 láminas.');
