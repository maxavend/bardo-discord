import {mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import sharp from 'sharp';
import {launchBrowser} from '../lib.mjs';
import {scenes, stack} from './contenido.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'behance');
const web = join(root, 'web');
for (const folder of [dir, web]) mkdirSync(folder, {recursive: true});
const read = (path) => readFileSync(join(root, 'edicion', path));
const uri = (data, type = 'image/png') => 'data:' + type + ';base64,' + data.toString('base64');
const font = uri(read('assets/Outfit-Variable.woff2'), 'font/woff2');
const css = '@font-face{font-family:Outfit;src:url(' + font + ');font-weight:100 900}' + read('laminas.css');
const icon = uri(read('assets/icono.svg'), 'image/svg+xml');
const logo = uri(read('assets/bardo.svg'), 'image/svg+xml');
const folders = readdirSync(join(root, 'capturas'));
const num = (n) => String(n).padStart(2, '0');
const manifest = [];
const files = new Map();
for (const scene of scenes.filter((s) => s.id)) {
  for (const [i, id] of (scene.phones || [scene.id]).entries()) {
    const folder = folders.find((f) => parseInt(f) === id);
    const entry = {
      id: folder,
      es: scene.phones ? scene.es[4][i] : scene.es[4],
      en: scene.phones ? scene.en[4][i] : scene.en[4],
    };
    for (const theme of ['claro', 'oscuro']) {
      const source = join(
        root,
        'capturas',
        folder,
        (scene.phones ? 'movil' : 'escritorio') + '-' + theme + (scene.width ? '-pieza' : '') + '.png',
      );
      const image = sharp(source);
      const {width} = await image.metadata();
      const crop = scene.crop || (scene.cut ? [0, 0, width, scene.cut] : null);
      if (crop) {
        const [left, top, w, h] = crop;
        image.extract({left, top, width: w, height: h});
      }
      const data = await image.png().toBuffer();
      const {width: w, height: h} = await sharp(data).metadata();
      if (entry.width && (entry.width !== w || entry.height !== h)) throw Error(folder + ' encuadres distintos');
      Object.assign(entry, {width: w, height: h, [theme]: folder + '-' + theme + '.webp'});
      await sharp(data).webp({lossless: true}).toFile(join(web, entry[theme]));
      if (scene.theme.includes('night') === (theme === 'oscuro')) files.set(id, uri(data));
    }
    manifest.push(entry);
  }
}
writeFileSync(join(web, 'bardo.json'), JSON.stringify(manifest, null, 2) + '\n');
const browser = await launchBrowser();
const label = (x, name) => ({
  left: x,
  top: 14,
  input: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="44"><text x="0" y="29" font-family="Arial" font-size="20" fill="#eff1f6">' +
      name +
      '</text></svg>',
  ),
});
const thumbs = [label(24, 'Bardo    /    Español'), label(1296, 'Bardo    /    English')];
const all = [];
try {
  for (const lang of ['es', 'en']) {
    const es = lang === 'es';
    const out = join(dir, es ? 'png-es' : 'png');
    mkdirSync(out, {recursive: true});
    const html = join(dir, es ? 'index.es.html' : 'index.html');
    const sections = scenes.map((scene, i) => {
      const [slug, label, title, body, alt] = scene[lang];
      const folio =
        '<header class="folio"><span>' +
        label +
        '</span><span>' +
        (i === 0 || !scene.id ? 'maxavend' : 'Bardo') +
        '</span></header>';
      const lead = '<p class="lede">' + body + '</p>';
      const heading = '<h2>' + title.replace('|', '<span>') + '</span></h2>';
      const figure = (id, description) =>
        '<figure class="' +
        (scene.width ? 'piece' : 'window') +
        '"' +
        (scene.width ? ' style="--width:' + scene.width + 'px;--radius:32px"' : '') +
        '><img alt="' +
        description +
        '" src="' +
        files.get(id) +
        '"></figure>';
      let bodyHTML;
      if (i === 0) {
        bodyHTML =
          '<div class="hero"><img alt="" src="' +
          icon +
          '"><h1>Bardo</h1>' +
          lead +
          '</div>' +
          figure(scene.id, alt);
      } else if (!scene.id) {
        bodyHTML =
          '<div class="signature"><img class="end-icon" alt="" src="' +
          icon +
          '"><img class="logotype" alt="Bardo" src="' +
          logo +
          '"><p class="tagline">' +
          body +
          '</p><div class="stack">' +
          stack.map((row) => '<div><b>' + row[0] + '</b>' + row[es ? 1 : 2] + '</div>').join('') +
          '</div></div><footer><span>Maximiliano Avendaño · Design Engineer</span><span>v0.7.0</span><a href="https://github.com/maxavend/bardo-discord">github.com/maxavend/bardo-discord</a></footer>';
      } else if (scene.width) {
        bodyHTML = '<div class="art"><div>' + heading + lead + '</div>' + figure(scene.id, alt) + '</div>';
      } else {
        bodyHTML =
          '<div class="head"><div>' +
          heading +
          '</div>' +
          lead +
          '</div>' +
          (scene.phones
            ? '<div class="phones">' + scene.phones.map((id, k) => figure(id, alt[k])).join('') + '</div>'
            : figure(scene.id, alt));
      }
      return (
        '<section class="scene ' +
        scene.theme +
        '" id="' +
        slug +
        '" aria-label="' +
        label +
        '">' +
        folio +
        bodyHTML +
        '</section>'
      );
    });
    writeFileSync(
      html,
      '<!doctype html><html lang="' +
        lang +
        '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bardo · Maximiliano Avendaño</title><style>' +
        css +
        '</style></head><body><main id="book">' +
        sections.join('\n') +
        '</main></body></html>',
    );
    const page = await browser.newPage({viewport: {width: 1400, height: 1400}, deviceScaleFactor: 2});
    await page.goto(pathToFileURL(html).href);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.decode()));
    });
    for (const w of [390, 768, 1024, 1280, 1400]) {
      await page.setViewportSize({width: w, height: 1400});
      const failures = await page.evaluate(() => {
        const bad = [];
        if (!document.fonts.check('500 68px Outfit') || document.fonts.size !== 1) bad.push('Outfit');
        for (const el of document.querySelectorAll('img,.scene,h2,p,.folio,footer,.stack div,figure')) {
          const r = el.getBoundingClientRect();
          if (r.left < -0.2 || r.right > innerWidth + 0.2 || el.scrollWidth > el.clientWidth + 1)
            bad.push(el.closest('section').id + ' ' + el.tagName + ' desborde');
          if (el.tagName === 'IMG' && Math.abs(r.height - (r.width * el.naturalHeight) / el.naturalWidth) > 1)
            bad.push('proporciones');
        }
        const phones = [...document.querySelectorAll('.phones img')].map((el) => el.clientHeight);
        if (new Set(phones).size !== 1) bad.push('alturas');
        for (const h of document.querySelectorAll('h2')) {
          if (innerWidth === 1400 && h.clientHeight > parseFloat(getComputedStyle(h).lineHeight) * 2.1)
            bad.push('tres líneas ' + h.innerText);
        }
        return bad;
      });
      if (failures.length) throw Error([lang, w, ...failures].join(' '));
    }
    const style = await page.addStyleTag({
      content: '.scene{display:none}.scene.active{display:block}.scene.end.active{display:flex}',
    });
    for (const [i, scene] of scenes.entries()) {
      const name = num(i + 1) + '-' + scene[lang][0];
      const loc = page.locator('section').nth(i);
      const h = await loc.evaluate((el) => {
        document.querySelector('.active')?.classList.remove('active');
        el.classList.add('active');
        const height = Math.ceil(el.getBoundingClientRect().height);
        el.style.height = height + 'px';
        return height;
      });
      const path = join(out, name + '.png');
      const data = await loc.screenshot({path});
      const {width, height} = await sharp(data).metadata();
      if (width !== 2800 || height !== h * 2) throw Error('Tamaño incorrecto ' + name);
      const input = await sharp(data).resize(404).png().toBuffer();
      const off = es ? 0 : 3;
      thumbs.push({input, left: 24 + (off + (i % 3)) * 424, top: 64 + Math.floor(i / 3) * 410});
      all.push({name, lang, width, height});
    }
    await style.evaluate((el) => el.remove());
    await page.close();
  }
} finally {
  await browser.close();
}
for (const [i, suffix] of ['-es', ''].entries()) {
  const left = 24 + i * 1272;
  for (const [j, size] of ['808x632', '1616x1264@2x'].entries()) {
    const input = await sharp(join(dir, 'behance-cover' + suffix + '-' + size + '.png'))
      .resize(404)
      .png()
      .toBuffer();
    thumbs.push({input, left: left + (j + 1) * 424, top: 1704});
  }
}
await sharp({create: {width: 2572, height: 2100, channels: 3, background: '#242836'}})
  .composite(thumbs)
  .png()
  .toFile(join(root, 'vista-general-slides.png'));
console.table(all);
