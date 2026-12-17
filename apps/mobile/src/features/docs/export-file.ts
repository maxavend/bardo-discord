// «Descargar» (exportDoc / downloadOriginal, App.jsx:2163-2206). La web abre el
// enlace firmado en el navegador; en iPhone se descarga a la caché y se abre la
// hoja de compartir (Guardar en Archivos, AirDrop, Mail…). Si no se puede
// compartir, se abre el enlace en Safari dentro de la app.
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';

import { isDemoMode } from '@/core';
import { writeText } from '@/storage/files';
import { toast } from '@/ui';

import { DocsError, UNSAVED_MESSAGE, exportLink, type ExportFormat } from './api';
import { documentFileStem, documentMarkdown } from './format';
import { settleDocument } from './library-store';
import type { DocSummary } from './types';

const EXPORT_FORMAT_LABELS: Record<string, string> = { md: 'el archivo de texto', docx: 'el archivo Word', pdf: 'el PDF' };
const MIME: Record<string, string> = {
  md: 'text/markdown',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};
const UTI: Record<string, string> = {
  md: 'net.daringfireball.markdown',
  docx: 'org.openxmlformats.wordprocessingml.document',
  pdf: 'com.adobe.pdf',
};

/** Con el Worker real hay enlaces firmados; en modo demo, solo .md generado aquí (como la web sin Discord). */
export const exportsAvailable = () => !isDemoMode();

async function shareFile(file: File, format: string | null) {
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(file.uri, {
    ...(format && MIME[format] ? { mimeType: MIME[format] } : {}),
    ...(format && UTI[format] ? { UTI: UTI[format] } : {}),
    dialogTitle: file.name,
  });
  return true;
}

/** Descarga un enlace firmado conservando el nombre del servidor (Content-Disposition). */
async function downloadSigned(url: string) {
  const folder = new Directory(Paths.cache, 'bardo', `export-${Date.now().toString(36)}`);
  folder.create({ intermediates: true, idempotent: true });
  return File.downloadFileAsync(url, folder, { idempotent: true });
}

async function openInBrowser(url: string) {
  await WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
}

export async function exportDocument(doc: DocSummary, format: Exclude<ExportFormat, 'original'>) {
  const label = EXPORT_FORMAT_LABELS[format] || 'el archivo';
  if (!exportsAvailable()) {
    if (format !== 'md') {
      toast('Para descargar en PDF o Word, abre Bardo en Discord.');
      return;
    }
    try {
      const file = await writeText('exports', `${documentFileStem(doc)}.md`, documentMarkdown(doc));
      if (!(await shareFile(file, 'md'))) toast('Archivo .md descargado');
    } catch {
      toast(`No pudimos preparar ${label}. Inténtalo de nuevo.`);
    }
    return;
  }
  toast(`Preparando ${label}…`);
  try {
    if (!(await settleDocument(doc.id))) throw new DocsError(UNSAVED_MESSAGE);
    const { url } = await exportLink(doc.id, format);
    let file: File | null = null;
    try {
      file = await downloadSigned(url);
    } catch {
      file = null;
    }
    if (file && (await shareFile(file, format))) return;
    toast('Abriendo la descarga en tu navegador…');
    await openInBrowser(url);
  } catch (error) {
    toast(error instanceof DocsError ? error.message : `No pudimos preparar ${label}. Inténtalo de nuevo.`);
  }
}

/** Archivo original de una importación (lo usa el lector ante una importación fallida). */
export async function downloadOriginal(id: string) {
  if (!exportsAvailable()) {
    toast('Para descargar el archivo original, abre Bardo en Discord.');
    return;
  }
  try {
    const { url } = await exportLink(id, 'original');
    const file = await downloadSigned(url).catch(() => null);
    if (file && (await shareFile(file, null))) return;
    toast('Abriendo el archivo original en tu navegador…');
    await openInBrowser(url);
  } catch (error) {
    toast(error instanceof DocsError && error.status !== 400
      ? error.message
      : 'No pudimos descargar el archivo original. Inténtalo de nuevo.');
  }
}
