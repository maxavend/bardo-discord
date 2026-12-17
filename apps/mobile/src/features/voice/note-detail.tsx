import { LoadingSkeleton } from '@/shell/boot-screen';
// NoteDetail de VoiceLibrary.jsx: título, fecha y fuente, «De «…» · inicio–fin»
// para extractos, acciones (Editar audio, Copiar para documento, menú «⋯») y
// el reproductor o el editor. Diálogos de cambiar nombre y eliminar.
// EQUIPO: voice.
import { ClipboardCopy, FilePlus, Scissors } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { toast } from '@/lib/toast';
import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, MenuIcon, Icon, IconButton, Input, Text } from '@/ui';
import { ExcerptEditor } from './excerpt-editor';
import { copyNoteReference, shareAudio } from './files';
import { displayDate, formatClock, type AudioFile, type VoiceNote } from './model';
import { NotePlayer } from './note-player';
import { PanelSize } from './panel-size';
import type { VoiceStorage } from './storage';
import { panelSlide } from './voice-motion';

export interface NoteDetailProps {
  note: VoiceNote;
  storage: VoiceStorage;
  onPick?: (note: VoiceNote) => void;
  onUpdate(note: VoiceNote): void;
  onRemove(id: string): void;
  onSaved(note: VoiceNote): void;
  /** El editor ocupa toda la pantalla (la biblioteca oculta encabezado y lista). */
  onEditingChange?(editing: boolean): void;
}

export function NoteDetail({ note, storage, onPick, onUpdate, onRemove, onSaved, onEditingChange }: NoteDetailProps) {
  const [audio, setAudio] = useState<AudioFile | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditingState] = useState(false);
  const [dialog, setDialog] = useState<'' | 'rename' | 'delete'>('');
  const [name, setName] = useState(note.name);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);

  const editingListener = useRef(onEditingChange);
  useEffect(() => {
    editingListener.current = onEditingChange;
  }, [onEditingChange]);
  const setEditing = (value: boolean) => {
    setEditingState(value);
    editingListener.current?.(value);
  };

  useEffect(() => {
    let live = true;
    storage.get(note.id).then(file => {
      if (!live) return;
      if (!file?.size) throw new Error();
      setAudio(file);
    }).catch(() => {
      if (live) setError('El audio no está disponible en este dispositivo.');
    });
    return () => {
      live = false;
    };
  }, [note.id, storage]);

  useEffect(() => () => editingListener.current?.(false), []);

  async function applyChange() {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    try {
      if (dialog === 'delete') {
        await storage.delete(note.id);
        onRemove(note.id);
        toast('Nota eliminada.');
      } else {
        const next = name.trim();
        if (!next || !(await storage.renamePersonal(note.id, next))) throw new Error();
        onUpdate({ ...note, name: next });
        toast('Nombre guardado.');
      }
      setDialog('');
    } catch {
      toast('No se pudo guardar el cambio. Vuelve a intentarlo.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  return (
    <Animated.View entering={panelSlide} accessibilityLabel="Detalle de la nota">
      <View className="mb-4 min-w-0 flex-row items-start gap-2">
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" heading weight="semibold" style={{ fontSize: 22, lineHeight: 27.5, letterSpacing: -0.55 }}>
            {note.name}
          </Text>
          <Text tone="muted" className="mt-1">
            {displayDate(note.createdAt)}{note.sourcesLabel ? ` · ${note.sourcesLabel}` : ''}
          </Text>
          {note.excerptOf ? (
            <Text variant="caption" tone="muted" className="mt-1">
              De «{note.excerptOf.name}» · {formatClock(note.excerptOf.startMs)}–{formatClock(note.excerptOf.endMs)}
            </Text>
          ) : null}
        </View>
        {audio && !editing ? (
          <View className="shrink-0 flex-row items-center gap-2">
            <IconButton label="Editar audio" variant="secondary" onPress={() => setEditing(true)}>
              <Icon as={Scissors} />
            </IconButton>
            {!onPick ? (
              <IconButton label="Copiar para documento" variant="secondary" onPress={() => void copyNoteReference(note.id)}>
                <Icon as={ClipboardCopy} />
              </IconButton>
            ) : null}
          </View>
        ) : null}
        <DropdownMenu
          accessibilityLabel="Opciones de la nota"
          trigger={<MenuIcon secondary />}
          items={[
            { label: 'Cambiar nombre', icon: 'pencil', onSelect: () => { setName(note.name); setDialog('rename'); } },
            {
              label: 'Descargar audio',
              icon: 'arrow.down.circle',
              disabled: !audio,
              onSelect: () => audio && void shareAudio(audio, note.name),
            },
            { type: 'separator' },
            { label: 'Eliminar nota', icon: 'trash', destructive: true, onSelect: () => setDialog('delete') },
          ]}
        />
      </View>
      <PanelSize clip={!editing}>
        {error ? (
          <Text accessibilityRole="alert" tone="destructive">{error}</Text>
        ) : !audio ? (
          <LoadingSkeleton variant="player" rows={2} />
        ) : editing ? (
          <ExcerptEditor note={note} audio={audio} storage={storage} onClose={() => setEditing(false)} onSaved={onSaved} />
        ) : (
          <>
            <NotePlayer note={note} audio={audio} />
            {onPick ? (
              <View className="border-t border-border pt-3.5">
                <Button size="sm" className="self-start" onPress={() => onPick(note)}>
                  <Icon as={FilePlus} />
                  Insertar en documento
                </Button>
              </View>
            ) : null}
          </>
        )}
      </PanelSize>
      <Dialog
        open={Boolean(dialog)}
        dismissible={!busy}
        accessibilityLabel={dialog === 'delete' ? '¿Eliminar esta nota?' : 'Cambiar nombre'}
        onOpenChange={open => {
          if (!open && !busy) setDialog('');
        }}
      >
        <DialogHeader>
          <DialogTitle>{dialog === 'delete' ? '¿Eliminar esta nota?' : 'Cambiar nombre'}</DialogTitle>
          {dialog === 'delete' ? (
            <DialogDescription>
              Se eliminará «{note.name}» de este dispositivo. Los documentos que la usan perderán acceso a este audio.
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {dialog === 'rename' ? (
          <Input
            accessibilityLabel="Nombre de la nota"
            value={name}
            maxLength={120}
            autoFocus
            editable={!busy}
            returnKeyType="done"
            onChangeText={setName}
            onSubmitEditing={() => {
              if (name.trim()) void applyChange();
            }}
          />
        ) : null}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onPress={() => setDialog('')}>Cancelar</Button>
          <Button
            variant={dialog === 'delete' ? 'destructive' : 'default'}
            haptic={dialog === 'delete'}
            disabled={busy || (dialog === 'rename' && !name.trim())}
            onPress={() => void applyChange()}
          >
            {dialog === 'delete' ? 'Eliminar nota' : 'Guardar nombre'}
          </Button>
        </DialogFooter>
      </Dialog>
    </Animated.View>
  );
}
