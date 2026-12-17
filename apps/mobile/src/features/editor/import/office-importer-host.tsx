// Monta el conversor de PDF/Word (WebView invisible) y lo registra en Docs con
// registerDocumentConverter: «Subir archivo» y las importaciones pendientes lo
// usan. Montar UNA vez dentro del canal (por ejemplo en el layout de
// app/(channel)) DESPUÉS de instalar unpdf, mammoth, turndown y
// turndown-plugin-gfm en apps/mobile. Sin montarlo, PDF y Word muestran el
// aviso «Esta versión de Bardo para iPhone todavía no lee…» de Docs.
import { File } from 'expo-file-system';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';

import { ImportError, registerDocumentConverter, type DocumentConverter } from '@/features/docs/import-file';

import OfficeImporterDom, { type OfficeImporterRef } from './office-importer.dom';

const CHUNK_BYTES = 384 * 1024;
const CONVERT_TIMEOUT_MS = 120_000;

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return globalThis.btoa(binary);
}

type Waiter = { resolve: (markdown: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export function OfficeImporterHost() {
  const ref = useRef<OfficeImporterRef>(null);
  const waiters = useRef(new Map<string, Waiter>());
  const seq = useRef(0);

  const onResult = useCallback(async (jobId: string, ok: boolean, markdown: string, code: string, message: string) => {
    const waiter = waiters.current.get(jobId);
    if (!waiter) return;
    waiters.current.delete(jobId);
    clearTimeout(waiter.timer);
    if (ok) waiter.resolve(markdown);
    else waiter.reject(new ImportError(code as never, message));
  }, []);

  useEffect(() => {
    const convert: DocumentConverter = async file => {
      const importer = ref.current;
      if (typeof importer?.begin !== 'function') throw new ImportError('unsupported', 'Bardo todavía está preparando el lector de archivos. Vuelve a intentarlo en unos segundos.');
      const bytes = await new File(file.uri).bytes();
      const jobId = `job-${(seq.current += 1)}`;
      const result = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.current.delete(jobId);
          reject(new ImportError('unreadable', 'No pudimos leer este archivo. Puede ser demasiado pesado para este dispositivo: divídelo en partes más pequeñas.'));
        }, CONVERT_TIMEOUT_MS);
        waiters.current.set(jobId, { resolve, reject, timer });
      });
      importer.begin(jobId, file.name);
      for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
        importer.chunk(jobId, toBase64(bytes.subarray(offset, offset + CHUNK_BYTES)));
      }
      importer.finish(jobId);
      return { markdown: await result };
    };
    const unregister = registerDocumentConverter(convert);
    const pending = waiters.current;
    return () => {
      unregister();
      pending.forEach(waiter => {
        clearTimeout(waiter.timer);
        waiter.reject(new ImportError('unreadable', 'Se interrumpió la lectura del archivo. Vuelve a intentarlo.'));
      });
      pending.clear();
    };
  }, []);

  const dom = useMemo(() => ({ useExpoDOMWebView: false, style: { width: 1, height: 1 }, scrollEnabled: false }), []);

  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}>
      <OfficeImporterDom ref={ref} dom={dom} onResult={onResult} />
    </View>
  );
}
