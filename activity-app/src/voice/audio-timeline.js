export function timelineRange(buffer, start, end) {
  const frame = seconds => Math.max(0, Math.min(buffer.length, Math.round(seconds * buffer.sampleRate)));
  return [frame(start), frame(end)];
}

// Keep the small pauses that carry the rhythm of speech, and leave room
// around words on both sides of a longer pause.
export function speechRanges(buffer) {
  const stride = Math.max(1, Math.round(buffer.sampleRate * 0.02));
  const minimum = buffer.sampleRate * 0.55;
  const padding = Math.round(buffer.sampleRate * 0.1);
  const threshold = 10 ** (-42 / 20);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, channel) => buffer.getChannelData(channel));
  const kept = [];
  let quietStart = null;
  let from = 0;

  function skipQuiet(end) {
    if (quietStart === null || end - quietStart < minimum) return;
    const before = quietStart === 0 ? 0 : quietStart + padding;
    if (before > from) kept.push([from, before]);
    from = end === buffer.length ? end : end - padding;
  }

  for (let offset = 0; offset < buffer.length; offset += stride) {
    const end = Math.min(buffer.length, offset + stride);
    const quiet = channels.every(samples => {
      for (let i = offset; i < end; i++) {
        if (Math.abs(samples[i]) >= threshold) return false;
      }
      return true;
    });
    if (quiet) quietStart ??= offset;
    else {
      skipQuiet(offset);
      quietStart = null;
    }
  }
  skipQuiet(buffer.length);
  if (from < buffer.length) kept.push([from, buffer.length]);
  return kept;
}

export function joinAudio(context, original, pieces) {
  const playable = pieces.filter(({start, end}) => end > start);
  const frames = playable.reduce((sum, {start, end}) => sum + end - start, 0);
  if (!frames) throw new RangeError('Deja al menos una parte de la nota.');
  const buffer = context.createBuffer(original.numberOfChannels, frames, original.sampleRate);
  const fade = Math.ceil(original.sampleRate * 0.002);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const target = buffer.getChannelData(channel);
    let offset = 0;
    playable.forEach(({source, start, end}, index) => {
      const samples = source.getChannelData(Math.min(channel, source.numberOfChannels - 1));
      target.set(samples.subarray(start, end), offset);
      const length = end - start;
      const edge = Math.min(fade, Math.floor(length / 2));
      for (let i = 0; i < edge; i++) {
        const gain = i / edge;
        if (index > 0) target[offset + i] *= gain;
        if (index < playable.length - 1) target[offset + length - 1 - i] *= gain;
      }
      offset += length;
    });
  }
  return buffer;
}

export function replaceAudioRange(context, original, start, end, replacement) {
  const pieces = [{source: original, start: 0, end: start}];
  if (replacement) pieces.push({source: replacement, start: 0, end: replacement.length});
  pieces.push({source: original, start: end, end: original.length});
  return joinAudio(context, original, pieces);
}
