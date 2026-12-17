// Lógica pura de Notas de voz (equivalencias con VoiceLibrary.jsx / ExcerptEditor.jsx). EQUIPO: voice.
import {
  audibleRanges, downloadName, filterNotes, formatClock, IMPORT_ERRORS, libraryContext, newest, offsetInRanges, planImport,
  rangesSeconds, remapCutPoints, segmentAt, selectionClock, signalFromMetering, spliceMarks, splitPoint, testAdvice, timeOnWave,
  trimMarks, type VoiceNote,
} from '../../src/features/voice/model';

const note = (id: string, name: string, createdAt: number): VoiceNote => ({ id, name, createdAt, durationMs: 1000, mimeType: 'audio/wav' });

describe('biblioteca', () => {
  it('busca sin tildes ni mayúsculas', () => {
    const notes = [note('a', 'Reunión de diseño', 1), note('b', 'Idea', 2)];
    expect(filterNotes(notes, 'reunion').map(item => item.id)).toEqual(['a']);
    expect(filterNotes(notes, '  ')).toHaveLength(2);
  });

  it('ordena de más reciente a más antigua', () => {
    expect([note('a', 'a', 1), note('b', 'b', 5)].sort(newest).map(item => item.id)).toEqual(['b', 'a']);
  });

  it('describe el contexto y el reloj como la web', () => {
    expect(libraryContext(1)).toMatch(/1 nota/);
    expect(formatClock(65_000)).toBe('01:05');
  });

  it('nombra la descarga con la extensión del tipo', () => {
    expect(downloadName('Idea: 1/2', 'audio/wav')).toMatch(/\.wav$/);
  });
});

describe('importar', () => {
  it('conserva formatos que iOS reproduce y convierte los demás', () => {
    expect(planImport({ name: 'voz.m4a', mimeType: 'audio/mp4', size: 10 })).toMatchObject({ convert: false, name: 'voz' });
    expect(planImport({ name: 'voz.webm', mimeType: 'video/webm', size: 10 }).convert).toBe(true);
  });

  it('rechaza archivos que no son audio o están vacíos', () => {
    expect(() => planImport({ name: 'a.pdf', mimeType: 'application/pdf', size: 10 })).toThrow(IMPORT_ERRORS.notAudio);
    expect(() => planImport({ name: 'a.mp3', mimeType: 'audio/mpeg', size: 0 })).toThrow(IMPORT_ERRORS.empty);
  });
});

describe('editor', () => {
  const rate = 10;

  it('omite silencios dentro de la selección', () => {
    const ranges = audibleRanges(0, 100, [[10, 30], [50, 120]]);
    expect(ranges).toEqual([[10, 30], [50, 100]]);
    expect(rangesSeconds(ranges, rate)).toBe(7);
    expect(audibleRanges(0, 100, null)).toEqual([[0, 100]]);
  });

  it('lleva el tiempo de escucha a la onda saltando silencios', () => {
    const ranges: [number, number][] = [[10, 30], [50, 100]];
    expect(timeOnWave(1, { startSec: 0, endSec: 10, sampleRate: rate, ranges })).toBe(2);
    expect(timeOnWave(3, { startSec: 0, endSec: 10, sampleRate: rate, ranges })).toBe(6);
    expect(offsetInRanges(6, ranges, rate)).toBe(3);
  });

  it('ajusta marcas al quitar, reemplazar y recortar', () => {
    expect(spliceMarks([1, 3, 6], 2, 4)).toEqual([1, 4]);
    expect(spliceMarks([1, 6], 2, 4, 1)).toEqual([1, 5]);
    expect(trimMarks([1, 3, 6], 20, 50, rate)).toEqual([1]);
    expect(remapCutPoints([2, 6], [[10, 30], [50, 100]], rate)).toEqual([1, 3]);
  });

  it('elige el tramo entre divisiones y valida un punto de división', () => {
    expect(segmentAt([2, 5], 3, 10)).toEqual([2, 5]);
    expect(segmentAt([2, 5], 7, 10)).toEqual([5, 10]);
    expect(splitPoint(0, rate, 10, [])).toBeNull();
    expect(splitPoint(4.04, rate, 10, [])).toBe(4);
    expect(splitPoint(4, rate, 10, [4])).toBeNull();
  });

  it('muestra la duración o el tiempo transcurrido', () => {
    expect(selectionClock(12.3, false, 0)).not.toBe(selectionClock(12.3, true, 1));
  });
});

describe('sonido', () => {
  it('convierte la medición de AVAudioRecorder en señal', () => {
    expect(signalFromMetering(-160)).toEqual({ db: -Infinity, peak: 0, level: 0 });
    expect(signalFromMetering(-30).level).toBeCloseTo(0.5);
    expect(signalFromMetering(0).peak).toBe(1);
  });

  it('da el consejo de la prueba como la web', () => {
    expect(testAdvice({ maxPeak: 1, loudestDb: -3 })).toMatch(/límite/);
    expect(testAdvice({ maxPeak: 0.1, loudestDb: -60 })).toMatch(/Apenas/);
    expect(testAdvice({ maxPeak: 0.3, loudestDb: -40 })).toMatch(/baja/);
    expect(testAdvice({ maxPeak: 0.5, loudestDb: -20 })).toMatch(/adecuado/);
  });
});
