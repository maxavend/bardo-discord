// Importaciones PDF/Word pendientes (subidas desde Discord): se descarga el
// original, se convierte a Markdown en el dispositivo con el importador
// registrado (import/office-importer-host.tsx) y se guarda con /normalize.
// Port de normalizePendingImports (production-import-normalizer.js) y de su
// registro de fallos (production-bridge.js:519-560): un archivo que no se puede
// leer muestra el error en vez de quedar «Procesando archivo…» para siempre.
import { channelFetch } from '@/core';
import { docsKey } from '@/features/docs/storage';
import { convertPickedFile, hasDocumentConverter, ImportError } from '@/features/docs/import-file';
import { writeBytes } from '@/storage/files';

import { normalizeDocument, type BardoDocument } from '../model/doc';
import { adoptServerDocument, docsRequest } from '../sync/docs-store';

const INTERRUPTED_IMPORT_MESSAGE = 'Bardo se cerró mientras leía este archivo. Puede ser demasiado pesado para este dispositivo: descarga el original o vuelve a subirlo dividido en partes más pequeñas.';
const MAX_INTERRUPTED_ATTEMPTS = 2;

interface ImportFailure {
  code: string;
  message: string;
  attempts?: number;
  at: number;
}

function readFailures(): Record<string, ImportFailure> {
  const key = docsKey('importFailures');
  if (!key) return {};
  try {
    return JSON.parse((globalThis as { localStorage?: Storage }).localStorage?.getItem(key) || '{}') || {};
  } catch {
    return {};
  }
}

function writeFailures(failures: Record<string, ImportFailure>) {
  const key = docsKey('importFailures');
  if (!key) return;
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(key, JSON.stringify(failures));
  } catch {
    // Sin almacenamiento: se reintentará en la próxima apertura.
  }
}

function isFinalFailure(failure: ImportFailure | undefined) {
  return Boolean(failure && (failure.code !== 'interrupted' || (failure.attempts || 0) >= MAX_INTERRUPTED_ATTEMPTS));
}

/** Error de lectura guardado para un documento pendiente (lo muestra el lector). */
export function importFailureFor(id: string): string | null {
  const failure = readFailures()[id];
  return isFinalFailure(failure) ? failure!.message || 'No pudimos leer este archivo.' : null;
}

const running = new Set<string>();

/**
 * Normaliza un documento pendiente. Devuelve el documento listo, null si no hay
 * nada que hacer (o falta el importador) y lanza solo errores de red.
 */
export async function normalizePendingImport(doc: BardoDocument): Promise<BardoDocument | null> {
  if (doc?.importStatus !== 'pending' || !doc.hasSource) return null;
  if (doc.sourceType !== 'pdf' && doc.sourceType !== 'docx') return null;
  if (!hasDocumentConverter() || running.has(doc.id)) return null;
  if (isFinalFailure(readFailures()[doc.id])) return null;

  running.add(doc.id);
  const failures = readFailures();
  const attempts = (failures[doc.id]?.code === 'interrupted' ? failures[doc.id].attempts || 0 : 0) + 1;
  failures[doc.id] = { code: 'interrupted', attempts, message: INTERRUPTED_IMPORT_MESSAGE, at: Date.now() };
  writeFailures(failures);
  const finish = () => {
    const current = readFailures();
    if (current[doc.id]?.code === 'interrupted') {
      delete current[doc.id];
      writeFailures(current);
    }
  };

  try {
    const response = await channelFetch(`/api/docs/${encodeURIComponent(doc.id)}/source`, {
      headers: { Accept: 'application/octet-stream' },
      cache: 'no-store',
      timeoutMs: 60_000,
    });
    if (response.status === 404) throw new ImportError('unreadable', 'El archivo original ya no está disponible. Vuelve a subirlo.');
    if (!response.ok) throw { status: response.status, data: null };
    const bytes = new Uint8Array(await response.arrayBuffer());
    const extension = doc.sourceType === 'pdf' ? 'pdf' : 'docx';
    const name = `${(doc.title || 'Documento').replace(/[\\/:*?"<>|]/g, '-').slice(0, 80)}.${extension}`;
    const file = await writeBytes('cache', `import-${doc.id.replace(/[^\w-]/g, '_')}.${extension}`, bytes);
    let markdown: string;
    try {
      ({ markdown } = await convertPickedFile({ uri: file.uri, name, size: bytes.byteLength }, async () => bytes));
    } finally {
      try {
        file.delete();
      } catch {
        // Archivo temporal: iOS limpia la caché igual.
      }
    }
    let saved: BardoDocument | null = null;
    try {
      const data = await docsRequest(`/api/docs/${encodeURIComponent(doc.id)}/normalize`, { method: 'POST', body: { markdown } });
      saved = normalizeDocument(data?.document) || { ...doc, markdown, importStatus: 'ready', hasSource: false };
    } catch (error) {
      // Otra sesión ya lo normalizó: usar esa versión.
      const http = error as { status?: number; data?: { document?: unknown } };
      if (http?.status === 409 && http.data?.document) saved = normalizeDocument(http.data.document);
      else throw error;
    }
    finish();
    if (saved) adoptServerDocument(saved);
    return saved;
  } catch (error) {
    if (error instanceof ImportError) {
      const current = readFailures();
      current[doc.id] = { code: error.code, message: error.userMessage, at: Date.now() };
      writeFailures(current);
      adoptServerDocument({ ...doc, importStatus: 'failed', importError: error.userMessage });
      return null;
    }
    // Red o servidor: se reintenta en la próxima apertura sin contar como intento fallido.
    finish();
    throw error;
  } finally {
    running.delete(doc.id);
  }
}
