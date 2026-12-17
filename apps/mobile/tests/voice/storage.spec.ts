// Almacenamiento local de notas (forma de recording-storage.js) con kv y archivos en memoria. EQUIPO: voice.
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItemSync: () => null, setItemSync: () => {}, removeItemSync: () => {} } }));

import { recoverInterrupted, VoiceStorage, type VoiceFs, type VoiceKv } from '../../src/features/voice/storage';

function memory() {
  const values = new Map<string, unknown>();
  const files = new Map<string, number>();
  const kv: VoiceKv = {
    getJSON: <T,>(key: string, fallback: T) => (values.has(key) ? (structuredClone(values.get(key)) as T) : fallback),
    setJSON: (key, value) => void values.set(key, structuredClone(value)),
  };
  const fs: VoiceFs = {
    async write(scope, name, bytes) {
      files.set(`${scope}/${name}`, bytes.length);
      return { uri: `file://${scope}/${name}`, mimeType: '', size: bytes.length };
    },
    async adopt(scope, name, source, move) {
      const size = files.get(source) ?? 0;
      if (!size) throw new Error('missing');
      if (move) files.delete(source);
      files.set(`${scope}/${name}`, size);
      return { uri: `file://${scope}/${name}`, mimeType: '', size };
    },
    info: (scope, name) => (files.has(`${scope}/${name}`) ? { uri: `file://${scope}/${name}`, size: files.get(`${scope}/${name}`)! } : null),
    remove: (scope, name) => void files.delete(`${scope}/${name}`),
    removeUri: uri => void files.delete(uri),
    sizeOf: uri => files.get(uri) ?? 0,
  };
  return { kv, fs, files };
}

const base = { name: 'Idea', durationMs: 1000, createdAt: 1, mimeType: 'audio/wav' };

describe('VoiceStorage', () => {
  it('guarda, lee, renombra y borra notas', async () => {
    const { kv, fs, files } = memory();
    const storage = new VoiceStorage('personal:1', kv, fs);
    await storage.savePersonal({ id: 'rec-a', ...base }, { bytes: new Uint8Array(10) });
    expect(await storage.listPersonal()).toEqual([expect.objectContaining({ id: 'rec-a', fileSize: 10 })]);
    expect(await storage.get('rec-a')).toEqual({ uri: 'file://personal:1/rec-a.wav', mimeType: 'audio/wav', size: 10 });
    expect(await storage.renamePersonal('rec-a', 'Otra')).toBe(true);
    expect((await storage.getPersonalMetadata('rec-a'))?.name).toBe('Otra');
    await storage.delete('rec-a');
    expect(await storage.listPersonal()).toEqual([]);
    expect(files.size).toBe(0);
  });

  it('separa las notas por cuenta', async () => {
    const { kv, fs } = memory();
    await new VoiceStorage('personal:1', kv, fs).savePersonal({ id: 'rec-a', ...base }, { bytes: new Uint8Array(4) });
    expect(await new VoiceStorage('personal:2', kv, fs).listPersonal()).toEqual([]);
  });

  it('no deja filas si falla el archivo', async () => {
    const { kv, fs } = memory();
    const storage = new VoiceStorage('personal:1', kv, fs);
    await expect(storage.savePersonal({ id: 'rec-b', ...base }, { uri: 'nada', move: true })).rejects.toThrow();
    expect(await storage.listPersonal()).toEqual([]);
  });

  it('recupera grabaciones interrumpidas y descarta las vacías', async () => {
    const { kv, fs, files } = memory();
    const storage = new VoiceStorage('personal:1', kv, fs);
    files.set('tmp/a.aac', 500);
    const meta = { sessionId: 'personal-audio', blockTitle: 'Nota de voz', sourcesLabel: 'Micrófono', mimeType: 'audio/aac', startedAt: 5 };
    await storage.putInProgress({ id: 'rec-a', uri: 'tmp/a.aac', ...meta });
    await storage.putInProgress({ id: 'rec-b', uri: 'tmp/b.aac', ...meta });
    const count = await recoverInterrupted(storage, 'personal-audio', async () => 2400);
    expect(count).toBe(1);
    expect(await storage.listPersonal()).toEqual([expect.objectContaining({ id: 'rec-a', name: 'Nota de voz (recuperada)', recovered: true, durationMs: 2400 })]);
    expect(await storage.listInProgress()).toEqual([]);
    expect(files.has('tmp/a.aac')).toBe(false);
  });
});
