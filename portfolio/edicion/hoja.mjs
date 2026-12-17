import sharp from 'sharp';
import {readdirSync, cpSync, mkdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const proof = process.argv.includes('--prueba');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(resolve(process.argv[2]), 'serie');
const selected = [1, 2, 4, 6, 8, 10, 13, 15, 16, 24, 26, 31, 33];
const source = readdirSync(dir)
  .filter((f) => /^\d\d-/.test(f))
  .sort();
const scenes = source.filter((f) => selected.includes(Number(f.slice(0, 2))));
if (scenes.length !== selected.length || (!proof && source.length !== 34)) throw Error('Faltan vistas');
mkdirSync(join(root, 'capturas'), {recursive: true});
if (!proof) for (const name of scenes) cpSync(join(dir, name), join(root, 'capturas', name), {recursive: true});
const text = (x, y, size, label, color = '#f2f5ff') => ({
  input: Buffer.from(
    `<svg width="560" height="${size * 2}" xmlns="http://www.w3.org/2000/svg"><text x="0" y="${size}" font-family="Arial" font-size="${size}" fill="${color}">${label}</text></svg>`,
  ),
  left: x,
  top: y,
});
const preview = async (file, w, h) => sharp(file).resize(w, h, {fit: 'inside'}).png().toBuffer();
const all = [
  text(32, 24, 28, 'Bardo   /   Lumen'),
  text(32, 70, 18, 'Escritorio y móvil    ·    Claro y oscuro    ·    Piezas', '#bca1ef'),
];
const mini = [text(28, 20, 26, 'Bardo     /     Selección de vistas')];
for (const [i, name] of source.entries()) {
  const d = join(dir, name);
  const files = readdirSync(d)
    .filter((f) => f.endsWith('.png'))
    .sort();
  if (!proof && ![4, 8].includes(files.length)) throw Error(name);
  const x = 32 + (i % 2) * 1010,
    y = 132 + Math.floor(i / 2) * 254;
  const label = name.replaceAll('-', ' ');
  const chosen = scenes.includes(name);
  all.push(text(x, y, 19, label, chosen ? '#d2acff' : '#b1bbcf'));
  for (const [j, file] of files.entries()) {
    const isPiece = file.includes('pieza'),
      mobile = file.startsWith('movil');
    const {width, height} = await sharp(join(d, file)).metadata();
    if (!isPiece && (mobile ? width !== 1170 || height !== 2532 : width !== 2880 || height !== 1800))
      throw Error(file);
    const left =
      x +
      (isPiece
        ? 748 + files.filter((f, k) => k < j && f.includes('pieza')).length * 60
        : (mobile ? 548 : 0) + (file.includes('oscuro') ? (mobile ? 96 : 274) : 0));
    all.push({input: await preview(join(d, file), isPiece ? 56 : mobile ? 88 : 266, 192), left, top: y + 36});
  }
  if (chosen) {
    const idx = scenes.indexOf(name);
    const phone = [4, 6, 24].includes(parseInt(name));
    const piece = [10, 15, 26, 33].includes(parseInt(name));
    const xx = 28 + (idx % 3) * 430,
      yy = 82 + Math.floor(idx / 3) * 303;
    const file = join(
      d,
      (phone ? 'movil' : 'escritorio') +
        ([2, 8, 15, 26, 33].includes(parseInt(name)) ? '-claro' : '-oscuro') +
        (piece ? '-pieza' : '') +
        '.png',
    );
    const input = await preview(file, 404, 252);
    const {width, height} = await sharp(input).metadata();
    mini.push(text(xx, yy, 17, label), {
      input,
      left: xx + Math.floor((404 - width) / 2),
      top: yy + 32 + Math.floor((252 - height) / 2),
    });
  }
}
for (const [width, height, items, name] of [
  [2060, 4468, all, 'hoja-de-contacto'],
  [1320, 1613, mini, 'seleccion'],
]) {
  if (proof && name !== 'seleccion') continue;
  await sharp({create: {width, height, channels: 3, background: '#0e1016'}})
    .composite(items)
    .png()
    .toFile(join(root, name + '.png'));
}
