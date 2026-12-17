'use dom';

// Conversor de PDF y Word a Markdown en un DOM component (WebView invisible):
// usa convertDocumentFile de la web (production-import-normalizer.js, con
// unpdf, mammoth y turndown), así el resultado es idéntico al de Discord.
// Los bytes llegan en trozos base64 por la ref (useDOMImperativeHandle) y el
// resultado vuelve por `onResult`.
//
// REQUIERE en apps/mobile/package.json: unpdf, mammoth, turndown y
// turndown-plugin-gfm (mismas versiones que activity-app). Sin ellos este
// archivo no compila: por eso no lo importa src/features/editor/index.ts y solo
// lo monta import/office-importer-host.tsx.
import { useRef, type Ref } from 'react';
import { useDOMImperativeHandle, type DOMImperativeFactory } from 'expo/dom';

import { convertDocumentFile, ImportError } from '@bardo/shared/production-import-normalizer.js';

export interface OfficeImporterRef extends DOMImperativeFactory {
  begin: (...args: any[]) => void;
  chunk: (...args: any[]) => void;
  finish: (...args: any[]) => void;
}

export interface OfficeImporterProps {
  ref?: Ref<OfficeImporterRef>;
  dom?: import('expo/dom').DOMProps;
  onResult: (jobId: string, ok: boolean, markdown: string, code: string, message: string) => Promise<void> | void;
}

function decodeBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export default function OfficeImporterDom({ ref, onResult }: OfficeImporterProps) {
  const jobs = useRef(new Map<string, { name: string; parts: Uint8Array[] }>());

  useDOMImperativeHandle(
    ref as Ref<OfficeImporterRef>,
    () => ({
      begin: (jobId: unknown, name: unknown) => {
        jobs.current.set(String(jobId), { name: String(name || 'Documento'), parts: [] });
      },
      chunk: (jobId: unknown, base64: unknown) => {
        jobs.current.get(String(jobId))?.parts.push(decodeBase64(String(base64 || '')));
      },
      finish: (jobId: unknown) => {
        const id = String(jobId);
        const job = jobs.current.get(id);
        jobs.current.delete(id);
        if (!job) return;
        const size = job.parts.reduce((total, part) => total + part.byteLength, 0);
        const bytes = new Uint8Array(size);
        let offset = 0;
        job.parts.forEach(part => {
          bytes.set(part, offset);
          offset += part.byteLength;
        });
        const file = {
          name: job.name,
          size,
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        };
        convertDocumentFile(file)
          .then(result => onResult(id, true, result.markdown, '', ''))
          .catch((error: unknown) => {
            const known = error instanceof ImportError ? error : null;
            void onResult(
              id,
              false,
              '',
              (known as { code?: string } | null)?.code || 'unreadable',
              (known as { userMessage?: string } | null)?.userMessage || 'No pudimos leer este archivo. Puede estar dañado o en un formato que Bardo no reconoce.',
            );
          });
      },
    }),
    [onResult],
  );

  return null;
}
