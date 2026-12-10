export function isVoiceNoteId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function voiceNoteName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Nota de voz';
}

export function voiceNoteIdFromClipboard(value) {
  const text = String(value || '').trim();
  if (!text.startsWith('bardo-voice:')) return null;
  const id = text.slice('bardo-voice:'.length);
  return isVoiceNoteId(id) ? id : null;
}

export function voiceNoteNode(id, name) {
  return {type: 'voice_note', noteId: id, noteName: voiceNoteName(name), children: [{text: ''}]};
}

// Only a stand-alone Markdown link becomes an audio block. Backslash escapes
// preserve brackets and backslashes in real note names across document sync.
export function parseVoiceNoteMarkdown(line) {
  if (line.length > 400 || !line.startsWith('[')) return null;
  const match = /^\[((?:\\.|[^\]\\])*)\]\(bardo-voice:([A-Za-z0-9_-]{1,128})\)$/.exec(line);
  return match ? {id: match[2], name: voiceNoteName(match[1].replace(/\\([\\[\]])/g, '$1'))} : null;
}

export function voiceNoteToMarkdown(id, name) {
  const escaped = voiceNoteName(name).replace(/[\\[\]]/g, '\\$&');
  return `[${escaped}](bardo-voice:${id})`;
}
