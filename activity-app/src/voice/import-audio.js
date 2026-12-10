import {audioBufferToWav} from '../planner/audio-exporter.js';

const audioTypes = {
  wav: 'audio/wav', wave: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus',
  flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', webm: 'audio/webm',
  wma: 'audio/x-ms-wma',
};

const audioAliases = {
  'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav', 'audio/x-wav': 'audio/wav',
  'audio/x-flac': 'audio/flac', 'audio/x-m4a': 'audio/mp4', 'audio/x-aiff': 'audio/aiff',
  'audio/mp3': 'audio/mpeg',
};

export const audioFileAccept = ['audio/*', ...Object.keys(audioTypes).map(extension => `.${extension}`)].join(',');

export async function importAudioFile(file, signal) {
  const extension = file.name.split('.').pop().toLowerCase();
  const type = file.type.toLowerCase().split(';')[0];
  const guessedType = Object.hasOwn(audioTypes, extension) ? audioTypes[extension] : null;
  // Some systems classify audio-only WebM as video. Extract its sound track.
  const convert = type === 'video/webm' && extension === 'webm';
  if (!type.startsWith('audio/') && !convert && !(guessedType && (!type || type === 'application/octet-stream'))) {
    throw Error('Elige un archivo de audio, por ejemplo WAV, MP3 o M4A.');
  }
  if (!file.size) throw Error('Este archivo está vacío.');
  signal.throwIfAborted();
  const Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Context) throw Error('Este navegador no permite comprobar e importar archivos de audio.');
  const decoder = new Context(1, 1, 44100);
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  let buffer;
  try {
    buffer = await decoder.decodeAudioData(bytes);
  } catch {
    throw Error('No se pudo leer el audio. Prueba con una versión WAV, MP3 o M4A del archivo.');
  }
  signal.throwIfAborted();
  if (!Number.isFinite(buffer.duration) || buffer.duration <= 0) throw Error('El archivo no contiene sonido reproducible.');
  // Preserve supported source formats. For a less common decodable type,
  // normalize to WAV so the stored MIME and download extension are reliable.
  const declared = audioAliases[type] || Object.values(audioTypes).find(value => value === type);
  const mime = type.startsWith('audio/') ? declared : guessedType;
  const blob = convert || !mime ? audioBufferToWav(buffer) : file.slice(0, file.size, mime);
  return {
    id: `rec-${crypto.randomUUID()}`, name: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || 'Audio importado',
    durationMs: Math.round(buffer.duration * 1000), sourcesLabel: 'Archivo importado',
    createdAt: Date.now(), mimeType: blob.type, fileSize: blob.size, blob,
  };
}
