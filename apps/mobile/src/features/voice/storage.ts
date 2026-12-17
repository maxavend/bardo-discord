import { forgetWaveform } from '@bardo/shared/voice/waveform-cache.js';
// Almacenamiento local de Notas de voz: la misma superficie que
// createRecordingStorage(indexedDB, 'personal:<userId>') de la web
// (listPersonal, get, savePersonal, renamePersonal, delete, inprogress), sobre
// kv (metadatos) + archivos en Documents/bardo/voice/<alcance>/<id>.<ext>.
// Las notas viven solo en este iPhone y en esta cuenta, como en la web.
// EQUIPO: voice.
import { Directory, File, Paths } from 'expo-file-system';

import { kv } from '@/storage/kv';
import { extensionForMimeType, type AudioFile, type VoiceNote } from './model';

export interface InProgressRecording {
  id: string;
  sessionId: string;
  blockTitle: string;
  sourcesLabel: string;
  mimeType: string;
  /** Archivo que AVAudioRecorder va escribiendo. */
  uri: string;
  startedAt: number;
}

interface Row {
  note: VoiceNote;
  file: string;
}

export interface VoiceKv {
  getJSON<T>(key: string, fallback: T): T;
  setJSON(key: string, value: unknown): void;
}

/** Operaciones de archivo que usa el almacenamiento (inyectables en pruebas). */
export interface VoiceFs {
  write(scope: string, name: string, bytes: Uint8Array): Promise<AudioFile>;
  /** Copia (o mueve) un archivo existente al almacén. */
  adopt(scope: string, name: string, sourceUri: string, move: boolean): Promise<AudioFile>;
  info(scope: string, name: string): { uri: string; size: number } | null;
  remove(scope: string, name: string): void;
  removeUri(uri: string): void;
  sizeOf(uri: string): number;
}

const NOTES_KEY = 'bardo-voice-notes-v1@';
const PROGRESS_KEY = 'bardo-voice-inprogress-v1@';
const listeners = new Map<string, Set<() => void>>();

function scopeFolder(scope: string) {
  return encodeURIComponent(scope).replace(/%/g, '_');
}

export const fileSystem: VoiceFs = {
  async write(scope, name, bytes) {
    const dir = new Directory(Paths.document, 'bardo', 'voice', scopeFolder(scope));
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, name);
    if (!file.exists) file.create({ intermediates: true, overwrite: true });
    await file.write(bytes);
    return { uri: file.uri, mimeType: '', size: file.size ?? bytes.length };
  },
  async adopt(scope, name, sourceUri, move) {
    const dir = new Directory(Paths.document, 'bardo', 'voice', scopeFolder(scope));
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const source = new File(sourceUri);
    const target = new File(dir, name);
    if (target.exists) target.delete();
    if (move) source.move(target);
    else source.copy(target);
    const saved = new File(dir, name);
    return { uri: saved.uri, mimeType: '', size: saved.size ?? 0 };
  },
  info(scope, name) {
    const file = new File(Paths.document, 'bardo', 'voice', scopeFolder(scope), name);
    return file.exists ? { uri: file.uri, size: file.size ?? 0 } : null;
  },
  remove(scope, name) {
    const file = new File(Paths.document, 'bardo', 'voice', scopeFolder(scope), name);
    if (file.exists) file.delete();
  },
  removeUri(uri) {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // Ya no existe.
    }
  },
  sizeOf(uri) {
    try {
      const file = new File(uri);
      return file.exists ? file.size ?? 0 : 0;
    } catch {
      return 0;
    }
  },
};

export type AudioInput = { bytes: Uint8Array } | { uri: string; move?: boolean };

export class VoiceStorage {
  constructor(readonly scope: string, private readonly store: VoiceKv = kv, private readonly fs: VoiceFs = fileSystem) {}

  private rows(): Row[] {
    const rows = this.store.getJSON<Row[]>(NOTES_KEY + this.scope, []);
    return Array.isArray(rows) ? rows.filter(row => row?.note?.id && row.file) : [];
  }

  private writeRows(rows: Row[]) {
    this.store.setJSON(NOTES_KEY + this.scope, rows);
    listeners.get(this.scope)?.forEach(listener => listener());
  }

  async listPersonal(): Promise<VoiceNote[]> {
    return this.rows().map(row => row.note);
  }

  async getPersonalMetadata(id: string): Promise<VoiceNote | null> {
    return this.rows().find(row => row.note.id === id)?.note ?? null;
  }

  async get(id: string): Promise<AudioFile | null> {
    const row = this.rows().find(item => item.note.id === id);
    if (!row) return null;
    const info = this.fs.info(this.scope, row.file);
    if (!info || !info.size) return null;
    return { uri: info.uri, mimeType: row.note.mimeType, size: info.size };
  }

  /** Guarda el archivo y después los metadatos; si algo falla, borra el archivo nuevo. */
  async savePersonal(note: VoiceNote, audio: AudioInput): Promise<VoiceNote> {
    const file = `${note.id}.${extensionForMimeType(note.mimeType)}`;
    let saved: AudioFile;
    try {
      saved = 'bytes' in audio
        ? await this.fs.write(this.scope, file, audio.bytes)
        : await this.fs.adopt(this.scope, file, audio.uri, Boolean(audio.move));
    } catch (error) {
      this.fs.remove(this.scope, file);
      throw error;
    }
    forgetWaveform(this.scope, note.id);
    const stored: VoiceNote = { ...note, fileSize: saved.size || note.fileSize || 0 };
    try {
      const rows = this.rows().filter(row => row.note.id !== note.id);
      this.writeRows([{ note: stored, file }, ...rows]);
      this.clearProgressRow(note.id);
    } catch (error) {
      this.fs.remove(this.scope, file);
      throw error;
    }
    return stored;
  }

  async renamePersonal(id: string, name: string): Promise<boolean> {
    const rows = this.rows();
    const row = rows.find(item => item.note.id === id);
    if (!row) return false;
    row.note = { ...row.note, name };
    this.writeRows(rows);
    return true;
  }

  async delete(id: string): Promise<void> {
    forgetWaveform(this.scope, id);
    const rows = this.rows();
    const row = rows.find(item => item.note.id === id);
    this.writeRows(rows.filter(item => item.note.id !== id));
    if (row) this.fs.remove(this.scope, row.file);
  }

  // --- Grabaciones en curso (recuperación tras un cierre inesperado) ---------

  async listInProgress(): Promise<InProgressRecording[]> {
    const rows = this.store.getJSON<InProgressRecording[]>(PROGRESS_KEY + this.scope, []);
    return Array.isArray(rows) ? rows : [];
  }

  async putInProgress(meta: InProgressRecording) {
    const rows = (await this.listInProgress()).filter(row => row.id !== meta.id);
    this.store.setJSON(PROGRESS_KEY + this.scope, [...rows, meta]);
  }

  private clearProgressRow(id: string) {
    const rows = this.store.getJSON<InProgressRecording[]>(PROGRESS_KEY + this.scope, []);
    if (Array.isArray(rows) && rows.some(row => row.id === id)) {
      this.store.setJSON(PROGRESS_KEY + this.scope, rows.filter(row => row.id !== id));
    }
  }

  /** Descarta una grabación en curso y su archivo temporal. */
  async clearInProgress(id: string) {
    const row = (await this.listInProgress()).find(item => item.id === id);
    this.clearProgressRow(id);
    if (row?.uri) this.fs.removeUri(row.uri);
  }

  sizeOf(uri: string) {
    return this.fs.sizeOf(uri);
  }

  subscribe(listener: () => void) {
    let set = listeners.get(this.scope);
    if (!set) listeners.set(this.scope, (set = new Set()));
    set.add(listener);
    return () => {
      set!.delete(listener);
    };
  }
}

const cache = new Map<string, VoiceStorage>();

/** Almacén de notas de la cuenta (`personal:<userId>`, como currentVoiceStorage de la web). */
export function voiceStorageFor(userId: string) {
  const scope = `personal:${userId}`;
  let storage = cache.get(scope);
  if (!storage) cache.set(scope, (storage = new VoiceStorage(scope)));
  return storage;
}

/**
 * Recupera grabaciones interrumpidas (PersonalRecorder.jsx recoverPersonal): el
 * archivo ADTS que AVAudioRecorder iba escribiendo se guarda como nota
 * «<título> (recuperada)». `durationOf` mide la duración real del archivo.
 */
export async function recoverInterrupted(
  storage: VoiceStorage,
  sessionId: string,
  durationOf: (uri: string) => Promise<number>,
  skipId?: string | null,
) {
  let recovered = 0;
  for (const meta of (await storage.listInProgress()).filter(row => row.sessionId === sessionId && row.id !== skipId)) {
    const size = meta.uri ? storage.sizeOf(meta.uri) : 0;
    if (!size) {
      await storage.clearInProgress(meta.id);
      continue;
    }
    let durationMs = 0;
    try {
      durationMs = Math.round(await durationOf(meta.uri));
    } catch {
      durationMs = 0;
    }
    if (!durationMs) {
      await storage.clearInProgress(meta.id);
      continue;
    }
    await storage.savePersonal({
      id: meta.id,
      name: `${meta.blockTitle || 'Grabación'} (recuperada)`,
      durationMs,
      createdAt: meta.startedAt,
      mimeType: meta.mimeType,
      sourcesLabel: meta.sourcesLabel,
      recovered: true,
      fileSize: size,
    }, { uri: meta.uri, move: true });
    recovered++;
  }
  return recovered;
}
