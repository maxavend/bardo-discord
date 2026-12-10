import {audioBufferToWav} from '../planner/audio-exporter.js';

/** Encode just the selected samples. subarray views avoid a second full PCM copy. */
export function createAudioExcerpt(buffer, startSec, endSec) {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec > buffer.duration) {
    throw new RangeError('La selección queda fuera de la nota.');
  }
  const start = Math.round(startSec * buffer.sampleRate);
  const end = Math.min(buffer.length, Math.round(endSec * buffer.sampleRate));
  if (end <= start) throw new RangeError('El fin debe ser posterior al inicio.');
  const blob = audioBufferToWav({
    length: end - start,
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    getChannelData: channel => buffer.getChannelData(channel).subarray(start, end),
  });
  return {blob, durationMs: (end - start) * 1000 / buffer.sampleRate};
}

/** Sample bounded windows across all channels for a small waveform overview. */
export function waveformPeaks(buffer, bars = 96) {
  const peaks = Array(bars).fill(0);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < bars; i++) {
      const start = Math.floor(i * data.length / bars);
      const end = Math.floor((i + 1) * data.length / bars);
      const step = Math.max(1, Math.floor((end - start) / 256));
      for (let sample = start; sample < end; sample += step) {
        peaks[i] = Math.max(peaks[i], Math.abs(data[sample]));
      }
    }
  }
  const max = Math.max(0.001, ...peaks);
  return peaks.map(peak => peak / max);
}
