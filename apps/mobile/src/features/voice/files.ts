// Archivos de audio: importar (import-audio.js), descargar (downloadBlob →
// hoja de compartir de iOS: «Guardar en Archivos», AirDrop…) y copiar la
// referencia para documentos. EQUIPO: voice.
import { copyTextToClipboard } from '@bardo/shared/docs-clipboard.js';
import * as Clipboard from 'expo-clipboard';
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { toast } from '@/lib/toast';
import { decodeFile } from './audio-engine';
import { downloadName, IMPORT_ERRORS, newNoteId, planImport, utiForMimeType, type AudioFile, type VoiceNote } from './model';
import { pcmToWavBytes } from './pcm';
import type { VoiceStorage } from './storage';

/** Tipos que ofrece el selector de archivos (audio/* y webm, que iOS puede clasificar como video). */
const PICKER_TYPES = ['audio/*', 'video/webm'];

export interface PickedAudio {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

/** Abre «Archivos» para elegir un audio. null si se cancela. */
export async function pickAudioFile(): Promise<PickedAudio | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: PICKER_TYPES, copyToCacheDirectory: true, multiple: false });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  return { uri: asset.uri, name: asset.name, mimeType: asset.mimeType || '', size: asset.size ?? -1 };
}

function aborted(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new Error('Aborted');
}

/**
 * importAudioFile + savePersonal: valida, comprueba que se puede decodificar,
 * conserva el archivo si iOS lo reproduce y si no lo guarda como WAV.
 */
export async function importAudio(file: PickedAudio, storage: VoiceStorage, signal: AbortSignal): Promise<VoiceNote> {
  const plan = planImport(file);
  aborted(signal);
  let decoded;
  try {
    decoded = await decodeFile(file.uri, plan.convert ? undefined : 8000);
  } catch {
    throw new Error(IMPORT_ERRORS.unreadable);
  }
  aborted(signal);
  if (!Number.isFinite(decoded.duration) || decoded.duration <= 0) throw new Error(IMPORT_ERRORS.silent);
  const note: VoiceNote = {
    id: newNoteId(randomUUID),
    name: plan.name,
    durationMs: Math.round(decoded.duration * 1000),
    sourcesLabel: 'Archivo importado',
    createdAt: Date.now(),
    mimeType: plan.mimeType || 'audio/wav',
  };
  try {
    return await storage.savePersonal(note, plan.convert ? { bytes: pcmToWavBytes(decoded) } : { uri: file.uri, move: false });
  } catch {
    throw new Error(IMPORT_ERRORS.save);
  }
}

/** «Descargar audio»: copia con nombre legible en caché y abre la hoja de compartir. */
export async function shareAudio(audio: Pick<AudioFile, 'uri' | 'mimeType'>, name: string, fallback = 'Nota de voz') {
  try {
    const dir = new Directory(Paths.cache, 'bardo', 'compartir');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const target = new File(dir, downloadName(name, audio.mimeType, fallback).replace(/^\.+/, ''));
    if (target.exists) target.delete();
    new File(audio.uri).copy(target);
    await Sharing.shareAsync(target.uri, { mimeType: audio.mimeType, UTI: utiForMimeType(audio.mimeType), dialogTitle: name });
  } catch {
    toast('No se pudo descargar el audio.');
  }
}

/** «Copiar para documento»: `bardo-voice:<id>`. */
export async function copyNoteReference(id: string) {
  const copied = await copyTextToClipboard(`bardo-voice:${id}`, { clipboard: { writeText: async (text: string) => { await Clipboard.setStringAsync(text); } } as unknown as globalThis.Clipboard });
  toast(copied ? 'Nota copiada. Pégala en cualquier documento de Bardo.' : 'El navegador no permitió copiar la nota.');
}
