import {test, expect} from '@playwright/test';
import {insertDocument} from '../../test/helpers/sqlite-d1.js';
import {channelUrl, createChannelTest} from './support/channel-access.js';

async function endOfParagraph(paragraph) {
  await paragraph.evaluate(async element => {
    element.closest('[contenteditable]').focus();
    const caret = document.createRange();
    caret.selectNodeContents(element);
    caret.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(caret);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test('graba mientras escribe, pega una referencia y recupera el audio solo en la cuenta y dispositivo de origen', async ({browser}) => {
  const {db, owner, member, close} = await createChannelTest(browser);
  try {
    const docId = 'voz-del-documento';
    const title = 'Decisiones de la entrevista';
    const name = 'Acuerdo de cierre';
    insertDocument(db, {id: docId, title});
    await owner.addInitScript(() => {
      // El reloj del grabador puede avanzar antes de que el oscilador
      // entregue su primer fragmento en un equipo ocupado.
      window.MediaRecorder = class extends MediaRecorder {
        constructor(...args) {
          super(...args);
          this.addEventListener('dataavailable', event => {
            if (event.data.size > 0) window.hasRecordedAudio = true;
          });
        }
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const stream = context.createMediaStreamDestination();
        oscillator.connect(stream);
        oscillator.start();
        await context.resume();
        return stream.stream;
      };
    });
    const url = channelUrl + '&document=' + docId;
    await owner.goto(url);
    await owner.getByRole('button', {name: 'Editar', exact: true}).click();
    const body = owner.getByRole('textbox', {name: 'Contenido del documento'});
    await endOfParagraph(body.locator('p').last());
    await owner.keyboard.press('Enter');
    await owner.keyboard.type('/grabar');
    await expect(owner.getByRole('option', {name: 'Grabar nota de voz'})).toBeVisible();
    await owner.keyboard.press('Enter');
    const source = owner.getByRole('dialog', {name: 'Grabar audio'});
    await source.getByRole('button', {name: 'Preparar audio'}).click();
    await source.getByRole('button', {name: 'Empezar a grabar'}).click();
    const running = owner.getByRole('region', {name: 'Grabación en curso'});
    await body.locator('p').last().click();
    await owner.keyboard.insertText('Escrito mientras grababa.');
    await expect(running).toContainText('00:01');
    await expect.poll(() => owner.evaluate(() => window.hasRecordedAudio)).toBe(true);
    await running.getByRole('button', {name: 'Detener grabación'}).click();
    await owner.getByRole('dialog').getByRole('textbox', {name: 'Nombre'}).fill(name);
    await owner.getByRole('button', {name: 'Guardar e insertar'}).click();
    const first = body.locator('bardo-voice-note').first();
    await expect(first.getByRole('button', {name: 'Reproducir nota de voz'})).toBeVisible();
    const id = await first.getAttribute('data-note-id');
    const writtenDuringRecording = body.locator('p').filter({hasText: 'Escrito mientras grababa.'});
    await expect(writtenDuringRecording).toBeVisible();
    expect(await writtenDuringRecording.evaluate(paragraph =>
      Boolean(paragraph.closest('[contenteditable]').querySelector('bardo-voice-note')
        .compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING)
    )).toBe(true);
    await endOfParagraph(body.locator('p').last());
    await owner.keyboard.press('Enter');
    await owner.keyboard.insertText('AntesXYZ');
    for (let i = 0; i < 3; i++) await owner.keyboard.press('ArrowLeft');
    await body.evaluate((element, id) => {
      const clipboard = new DataTransfer();
      clipboard.setData('text/plain', 'bardo-voice:' + id);
      element.dispatchEvent(new ClipboardEvent('paste', {clipboardData: clipboard, bubbles: true, cancelable: true}));
    }, id);
    await expect(body.locator('bardo-voice-note')).toHaveCount(2);
    await expect(body.locator('bardo-voice-note').last()).toContainText(name);
    await expect(body.locator('p').filter({hasText: /^Antes$/})).toBeVisible();
    const afterPaste = body.locator('p').filter({hasText: /^XYZ$/});
    await expect(afterPaste).toBeVisible();
    await endOfParagraph(afterPaste);
    await owner.keyboard.press('Enter');
    await owner.keyboard.type('/voice');
    await expect(owner.getByRole('option', {name: 'Insertar nota de voz'})).toBeVisible();
    await owner.keyboard.press('Enter');
    const picker = owner.getByRole('dialog', {name: 'Insertar nota de voz'});
    await picker.getByRole('button', {name: new RegExp(name)}).click();
    const speed = picker.getByRole('combobox', {name: 'Velocidad de reproducción'});
    await speed.click();
    await owner.getByRole('option', {name: '1.5×', exact: true}).click();
    await expect(speed).toHaveText('1.5×');
    await expect(picker.locator('.voice-player audio')).toHaveJSProperty('playbackRate', 1.5);
    await picker.getByRole('button', {name: 'Editar audio'}).click();
    const startHandle = picker.getByRole('slider', {name: 'Ajustar inicio', exact: true});
    await startHandle.press('ArrowRight');
    await expect(startHandle).toHaveValue('0.01');
    await startHandle.press('Shift+ArrowRight');
    await expect(startHandle).toHaveValue('0.11');
    await picker.getByRole('textbox', {name: 'Nombre del extracto'}).fill('Conclusión');
    await picker.getByRole('button', {name: 'Guardar extracto'}).click();
    await picker.getByRole('button', {name: 'Insertar en documento'}).click();
    await expect(body.locator('bardo-voice-note')).toHaveCount(3);
    await expect(body.locator('bardo-voice-note').filter({hasText: 'Conclusión'}).getByRole('button', {name: 'Reproducir nota de voz'})).toBeVisible();
    await expect(body).not.toContainText('/voice');
    await expect(body).not.toContainText('/grabar');
    await owner.getByRole('button', {name: 'Ver más'}).click();
    await owner.getByRole('menuitem', {name: 'Insertar nota de voz'}).click();
    await expect(picker).toBeVisible();
    await owner.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await owner.getByRole('button', {name: 'Listo', exact: true}).click();
    const readAudio = owner.locator('.doc-body bardo-voice-note audio').first();
    const readPlayer = owner.locator('.doc-body bardo-voice-note').first();
    await expect(readPlayer.getByRole('button', {name: 'Reproducir nota de voz'})).toBeVisible();
    await expect.poll(() => db.row('SELECT original_markdown FROM documents WHERE id = ?', docId).original_markdown)
      .toContain('bardo-voice:' + id);
    await owner.reload();
    await expect(readPlayer.getByRole('button', {name: 'Reproducir nota de voz'})).toBeVisible();
    await readAudio.evaluate(async audio => { await audio.play(); audio.pause(); });
    await expect(owner.locator('.doc-body')).toContainText('Escrito mientras grababa.');
    await member.goto(url);
    const otherNote = member.locator('.doc-body bardo-voice-note').first();
    await expect(otherNote).toContainText(name);
    await expect(otherNote.getByText(/no está disponible en esta cuenta/)).toBeVisible();
    await expect(otherNote.locator('audio')).toBeHidden();
  } finally {
    await close();
  }
});

test('los selectores de sonido guardan la calidad y permiten volver con el teclado', async ({browser}) => {
  const {owner, close} = await createChannelTest(browser);
  try {
    await owner.goto(channelUrl + '#voice');
    const settings = owner.getByRole('button', {name: 'Ajustes de sonido'});
    await settings.click();
    const dialog = owner.getByRole('dialog', {name: 'Ajustes de sonido'});
    const device = dialog.getByRole('combobox', {name: 'Micrófono de entrada'});
    await expect(device).toHaveText('Predeterminado del sistema');
    const quality = dialog.getByRole('combobox', {name: 'Calidad de grabación'});
    await quality.click();
    await owner.getByRole('option', {name: 'Alta · 192 kb/s'}).click();
    await expect(quality).toHaveText('Alta · 192 kb/s');
    await quality.press('Enter');
    await owner.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(quality).toBeFocused();
    await owner.reload();
    await settings.click();
    await expect(quality).toHaveText('Alta · 192 kb/s');
  } finally {
    await close();
  }
});

test('Ajustes de sonido conserva el tamaño del diálogo mientras carga', async ({browser}) => {
  const {owner, close} = await createChannelTest(browser);
  const download = Promise.withResolvers();
  try {
    await owner.emulateMedia({reducedMotion: 'reduce'});
    await owner.route(/\/assets\/SoundSettings[.-].*\.js$/, async route => {
      await download.promise;
      await route.continue();
    });
    await owner.goto(channelUrl + '#voice');
    const settings = owner.getByRole('button', {name: 'Ajustes de sonido'});
    await settings.click();
    const dialog = owner.getByRole('dialog', {name: 'Ajustes de sonido'});
    const skeleton = dialog.locator('[data-variant="sound-settings"]');
    await expect(skeleton.locator('.sk-shapes')).toBeVisible();
    await expect(skeleton.getByRole('status')).toHaveClass('sr-only');
    const skeletonBox = await dialog.boundingBox();

    download.resolve();
    await expect(dialog.getByRole('combobox', {name: 'Micrófono de entrada'})).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    const loadedBox = await dialog.boundingBox();
    expect(loadedBox.height).toBeCloseTo(skeletonBox.height);
    expect(loadedBox.y).toBeCloseTo(skeletonBox.y);
    await owner.keyboard.press('Escape');
    await expect(settings).toBeFocused();
  } finally {
    download.resolve();
    await close();
  }
});
