// WAV y edición sobre PCM en JS con audio-timeline.js de la web sin cambios. EQUIPO: voice.
import { joinAudio, replaceAudioRange, speechRanges, timelineRange } from '@bardo/shared/voice/audio-timeline.js';

import { createAudioExcerpt, PcmBuffer, pcmContext, pcmToWavBytes, synthesizedWavBytes } from '../../src/features/voice/pcm';

const ramp = (length: number, rate = 100) => new PcmBuffer([Float32Array.from({ length }, (_, i) => i / length)], rate);
const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

describe('WAV', () => {
  it('escribe una cabecera RIFF de 16 bits', () => {
    const bytes = pcmToWavBytes(ramp(50, 8000));
    const view = new DataView(bytes.buffer);
    expect(text(bytes, 0, 4)).toBe('RIFF');
    expect(text(bytes, 8, 12)).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(bytes.length).toBe(44 + 50 * 2);
  });

  it('crea un extracto con la duración pedida', () => {
    const excerpt = createAudioExcerpt(ramp(1000), 2, 5);
    expect(excerpt.mimeType).toBe('audio/wav');
    expect(excerpt.durationMs).toBe(3000);
    expect(excerpt.bytes.length).toBe(44 + 300 * 2);
  });

  it('genera audio de demo con silencios', () => {
    const bytes = synthesizedWavBytes(1000, 8000, 440);
    expect(bytes.length).toBe(44 + 8000 * 2);
  });
});

describe('audio-timeline.js sobre PcmBuffer', () => {
  it('recorta, une y reemplaza tramos', () => {
    const buffer = ramp(1000);
    const [first, last] = timelineRange(buffer, 2, 5);
    expect([first, last]).toEqual([200, 500]);
    const trimmed = joinAudio(pcmContext, buffer, [{ source: buffer, start: first, end: last }]);
    expect(trimmed.length).toBe(300);
    const removed = replaceAudioRange(pcmContext, buffer, first, last);
    expect(removed.length).toBe(700);
    const replaced = replaceAudioRange(pcmContext, buffer, first, last, ramp(50));
    expect(replaced.length).toBe(750);
  });

  it('detecta voz en una señal con silencios', () => {
    const rate = 8000;
    const data = new Float32Array(rate * 3);
    for (let i = rate; i < rate * 2; i++) data[i] = Math.sin(i / 3) * 0.5;
    const ranges = speechRanges(new PcmBuffer([data], rate));
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges[0][0]).toBeGreaterThan(rate * 0.5);
  });
});
