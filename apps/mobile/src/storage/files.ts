// Archivos locales (expo-file-system, API File/Directory de SDK 58) para blobs:
// audio de notas de voz, exportaciones, adjuntos. Todo vive bajo
// Documents/bardo/<área>/. En SDK 58 `File.write()` es asíncrono.
import { Directory, File, Paths } from 'expo-file-system';

export type FileArea = 'voice' | 'exports' | 'imports' | 'planner' | 'cache';

function areaDirectory(area: FileArea): Directory {
  const root = area === 'cache' ? new Directory(Paths.cache, 'bardo') : new Directory(Paths.document, 'bardo', area);
  if (!root.exists) root.create({ intermediates: true, idempotent: true });
  return root;
}

/** Nombre seguro: sin separadores ni caracteres de control. */
export function safeFileName(name: string) {
  const clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim();
  return clean.slice(0, 120) || 'archivo';
}

export function fileIn(area: FileArea, name: string): File {
  return new File(areaDirectory(area), safeFileName(name));
}

export async function writeBytes(area: FileArea, name: string, bytes: Uint8Array): Promise<File> {
  const file = fileIn(area, name);
  if (!file.exists) file.create({ intermediates: true, overwrite: true });
  await file.write(bytes);
  return file;
}

export async function writeText(area: FileArea, name: string, text: string): Promise<File> {
  const file = fileIn(area, name);
  if (!file.exists) file.create({ intermediates: true, overwrite: true });
  await file.write(text);
  return file;
}

export async function readBytes(area: FileArea, name: string): Promise<Uint8Array | null> {
  const file = fileIn(area, name);
  return file.exists ? file.bytes() : null;
}

export async function readText(area: FileArea, name: string): Promise<string | null> {
  const file = fileIn(area, name);
  return file.exists ? file.text() : null;
}

export function deleteFile(area: FileArea, name: string): boolean {
  const file = fileIn(area, name);
  if (!file.exists) return false;
  file.delete();
  return true;
}

export function listFiles(area: FileArea): File[] {
  return areaDirectory(area).list().filter((entry): entry is File => entry instanceof File);
}
