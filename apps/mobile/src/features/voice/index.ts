// API pública de Notas de voz para el resto de la app. EQUIPO: voice.
//
// - Shell: montar <VoiceRecorderHost /> una vez en la raíz del canal para que
//   el dock y los diálogos del grabador sigan visibles en cualquier pestaña.
// - Editor: recordVoiceNote(onSaved) / pickVoiceNote(onPick) devuelven
//   { id, name, durationMs }; insertar voiceNoteNode(id, name) y dibujar el
//   nodo `voice_note` con <VoiceNoteBlock noteId name />.
export { VoiceRecorderHost, type VoiceRecorderHostProps } from './recorder-host';
export { VoiceNoteBlock, type VoiceNoteBlockProps } from './voice-note-block';
export { VoiceScreen } from './voice-screen';
export {
  recordVoiceNote,
  pickVoiceNote,
  openSoundSettings,
  setVoiceUser,
  isRecorderBusy,
  useVoiceSession,
  type PickedVoiceNote,
} from './voice-session';
export {
  isVoiceNoteId,
  voiceNoteName,
  voiceNoteIdFromClipboard,
  voiceNoteNode,
  parseVoiceNoteMarkdown,
  voiceNoteToMarkdown,
} from '@bardo/shared/voice/document-voice-reference.js';
