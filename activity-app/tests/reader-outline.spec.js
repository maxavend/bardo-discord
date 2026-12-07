import {test, expect} from '@playwright/test';
import {makeDoc, seedDocs} from './docs-helpers.js';

test('el índice enfoca la sección elegida y conserva el enlace al documento', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  const paragraph = '<p>' + 'La revisión incluye acuerdos, entregas y próximos pasos. '.repeat(20) + '</p>';
  const body = ['Contexto', 'Decisiones', 'Seguimiento'].map(title => '<h2>' + title + '</h2>' + paragraph.repeat(3)).join('')
    + '<ol start="3"><li>Validar la entrega</li></ol><ul><li>Enviar los acuerdos</li></ul>'
    + '<details><summary>Notas internas</summary><h3>Anexo plegado</h3></details>';
  const doc = makeDoc({title: 'Guía de revisión', body});
  const hash = '#doc-' + doc.id;
  await seedDocs(page, [doc], {hash});
  const outline = page.getByRole('navigation', {name: 'En este documento'});
  await expect(outline).toBeVisible();
  await expect(page.locator('.reader-body ol')).toHaveCSS('list-style-type', 'decimal');
  await expect(page.locator('.reader-body ul')).toHaveCSS('list-style-type', 'disc');
  const toggle = outline.getByRole('button', {name: 'En este documento'});
  if (await toggle.isVisible()) {
    await toggle.press('Enter');
    await outline.getByRole('button', {name: 'Contexto'}).press('Escape');
    await expect(toggle).toBeFocused();
    await toggle.press('Enter');
  }
  await expect(outline.getByRole('button', {name: 'Anexo plegado'})).toHaveCount(0);
  await outline.getByRole('button', {name: 'Seguimiento'}).press('Enter');
  const heading = page.getByRole('heading', {name: 'Seguimiento'});
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  expect(new URL(page.url()).hash).toBe(hash);
  expect(await heading.evaluate(node => node.getBoundingClientRect().top >= document.querySelector('.doc-topbar').getBoundingClientRect().bottom - 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
