import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {launchBrowser} from '../lib.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = join(root, 'behance');
mkdirSync(dir, {recursive: true});
export const embed = (file, mime = 'image/png') =>
  'data:' + mime + ';base64,' + readFileSync(join(root, file), 'base64');
const font = embed('edicion/assets/Outfit-Variable.woff2', 'font/woff2');
const icon = embed('edicion/assets/icono.svg', 'image/svg+xml');
const browser = await launchBrowser();
try {
  for (const lang of ['es', 'en']) {
    const es = lang === 'es';
    const html = join(dir, es ? 'portada.es.html' : 'portada.html');
    const ui = embed('capturas/13-piloto/escritorio-oscuro.png');
    const doc = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=808"><title>Bardo · ${es ? 'Portada' : 'Cover'}</title>
<style>
@font-face{font-family:Outfit;src:url(${font});font-weight:100 900}
*{margin:0;box-sizing:border-box}
main{background:#0e1016;color:#eff1f6;width:808px;height:632px;overflow:hidden;position:relative;isolation:isolate;text-align:center;font:400 16px Outfit;-webkit-font-smoothing:antialiased}
main::before{content:"";position:absolute;inset:36% -10% -36%;background:radial-gradient(closest-side,#8231bbaa,transparent);z-index:-2}
header{height:324px;display:flex;flex-direction:column;justify-content:center;align-items:center}
header img{width:64px;height:64px;filter:drop-shadow(0 10px 22px #0008)}
h1{font-size:52px;font-weight:500;letter-spacing:-.05em;line-height:1;margin:20px 0 14px}
p{line-height:1.3;letter-spacing:.01em;color:#a8bdd7}
figure{--cut:1230;position:relative;margin:auto;width:calc(308px * 2880 / var(--cut));border-radius:calc(308px * 34 / var(--cut))}
figure::before,figure::after{content:"";position:absolute;inset:0;border-radius:inherit}
figure::before{box-shadow:0 24px 60px #0008;z-index:-1}
figure::after{box-shadow:inset 0 0 0 1px #ffffff17}
figure img{display:block;width:100%;border-radius:inherit}
</style>
<main><header><img src="${icon}" alt=""><h1>Bardo</h1><p>Discord · Web · ${es ? 'Escritorio' : 'Desktop'}</p></header>
<figure><img src="${ui}" alt="${es ? 'Tablero del proyecto Piloto móvil' : 'Task board filtered by project'}"></figure></main></html>`;
    writeFileSync(html, doc);
    for (const scale of [1, 2]) {
      const page = await browser.newPage({viewport: {width: 808, height: 632}, deviceScaleFactor: scale});
      await page.goto(pathToFileURL(html).href);
      await page.evaluate(() => document.fonts.ready);
      const [y, top, fontOK] = await page.evaluate(() => [
        document.querySelector('header img').getBoundingClientRect().y,
        document.querySelector('figure').getBoundingClientRect().y,
        document.fonts.check('500 52px Outfit'),
      ]);
      if (Math.abs(y - 76.6) > 0.1 || top !== 324 || !fontOK) throw Error('Alineación o fuente');
      const path = join(
        dir,
        'behance-cover' + (es ? '-es' : '') + '-' + (scale === 2 ? '1616x1264@2x' : '808x632') + '.png',
      );
      await page.screenshot({path});
      await page.close();
      console.log(path, y * scale, top * scale);
    }
  }
} finally {
  await browser.close();
}
