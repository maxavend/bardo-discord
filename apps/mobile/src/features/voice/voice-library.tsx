// VoiceLibrary.jsx: encabezado, búsqueda sin tildes, lista de notas y detalle.
// En iPhone (< 42rem) se ve la lista o el detalle, con el mismo cambio de la web
// (detalle entra desde 8 pt a la derecha, la lista desde 6 pt a la izquierda);
// en iPad, dos columnas. Con `onPick` es el selector «Insertar nota de voz».
// EQUIPO: voice.
import { useLaunchReady } from '@/shell/launch-ready';
import { ArrowLeft, AudioLines, Mic, Scissors, Upload } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { AccessibilityInfo, findNodeHandle, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import Animated from 'react-native-reanimated';

import { ModuleTitle } from '@/shell';
import { LoadingSkeleton } from '@/shell/boot-screen';
import { toast } from '@/lib/toast';
import { useTokens } from '@/theme/theme';
import {
  Button, Empty, EmptyDescription, EmptyHeader, EmptyTitle, LibraryFilters, LibraryPanel, Icon, SearchField,
  ListItem, listDate, RenglonVacio, Text, ToolbarButton,
} from '@/ui';
import { importAudio, pickAudioFile } from './files';
import { displayDate, filterNotes, formatClock, libraryContext, newest, type VoiceNote } from './model';
import { NoteDetail } from './note-detail';
import type { VoiceStorage } from './storage';
import { detailPaneEnter, listPaneEnter } from './voice-motion';

/** 42rem: a partir de aquí lista y detalle van lado a lado. */
const TWO_COLUMNS = 672;

export interface VoiceLibraryProps {
  storage: VoiceStorage;
  revision: number;
  hideHeading?: boolean;
  onRecord?: () => void;
  onPick?: (note: VoiceNote) => void;
  onSoundSettings?: () => void;
  /** Avisa cuando el editor ocupa toda la vista. */
  onEditingChange?: (editing: boolean) => void;
}

export function VoiceLibrary({ storage, revision, hideHeading, onRecord, onPick, onSoundSettings, onEditingChange }: VoiceLibraryProps) {
  const tokens = useTokens();
  const [notes, setNotes] = useState<VoiceNote[] | null>(null);
  const [problem, setProblem] = useState('');
  const [retry, setRetry] = useState(0);
  const [id, setId] = useState('');
  const [query, setQuery] = useState('');
  const [mobileDetail, setMobileDetail] = useState(false);
  const [detailSession, setDetailSession] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(0);
  const importJob = useRef<AbortController | null>(null);
  const back = useRef<ComponentRef<typeof View>>(null);
  const selectedRow = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    return () => {
      importJob.current?.abort();
      importJob.current = null;
    };
  }, [storage]);

  useEffect(() => {
    let live = true;
    storage.listPersonal().then(list => {
      if (!live) return;
      setNotes([...list].sort(newest));
      setProblem('');
    }).catch(() => {
      if (live) setProblem('No pudimos leer tus notas en este dispositivo.');
    });
    return () => {
      live = false;
    };
  }, [storage, revision, retry]);

  const matches = filterNotes(notes || [], query);
  const selected = matches.find(note => note.id === id) || matches[0];
  const hasNotes = Boolean(notes?.length);
  useLaunchReady(!onPick && (notes !== null || Boolean(problem)));
  const wide = width >= TWO_COLUMNS;
  const { fontScale } = useWindowDimensions();
  const stacked = !hideHeading && width > 0 && width < 160 + 184 * fontScale;
  const showDetail = wide || (mobileDetail && Boolean(selected));

  function focus(ref: RefObject<ComponentRef<typeof View> | null>) {
    requestAnimationFrame(() => {
      const node = ref.current ? findNodeHandle(ref.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    });
  }

  function showNote(nextId: string) {
    setId(nextId);
    setMobileDetail(true);
    if (!wide) focus(back);
  }

  function returnToList() {
    // Desmonta el reproductor y la escucha del editor al volver.
    setDetailSession(value => value + 1);
    setMobileDetail(false);
    focus(selectedRow);
  }

  function changeEditing(next: boolean) {
    setEditing(next);
    onEditingChange?.(next);
  }

  async function importFile() {
    if (importJob.current) return;
    const file = await pickAudioFile().catch(() => null);
    if (!file) return;
    const job = new AbortController();
    importJob.current = job;
    setImporting(true);
    setImportError('');
    try {
      const note = await importAudio(file, storage, job.signal);
      if (job.signal.aborted) return;
      setQuery('');
      setNotes(list => [note, ...(list || [])].sort(newest));
      showNote(note.id);
    } catch (error) {
      if (!job.signal.aborted) setImportError(error instanceof Error && error.message ? error.message : 'No se pudo importar el audio.');
    } finally {
      if (importJob.current === job) {
        importJob.current = null;
        setImporting(false);
      }
    }
  }

  const actions = !onPick ? (
    <View className="w-full flex-row flex-wrap gap-2" style={{ maxWidth: 420 }}>
      {onRecord ? (
        <Button size="sm" haptic className="min-w-36 flex-1" onPress={onRecord}>
          <Icon as={Mic} />
          Grabar nota
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        className="min-w-36 flex-1"
        disabled={importing || notes === null || Boolean(problem)}
        onPress={() => void importFile()}
      >
        <Icon as={Upload} />
        {importing ? 'Importando…' : 'Importar audio'}
      </Button>
    </View>
  ) : null;

  const detail = selected ? (
    <NoteDetail
      key={`${selected.id}:${detailSession}`}
      note={selected}
      storage={storage}
      onPick={onPick}
      onEditingChange={changeEditing}
      onUpdate={updated => {
        setQuery('');
        setId(updated.id);
        setNotes(list => (list || []).map(item => (item.id === updated.id ? updated : item)));
      }}
      onRemove={removed => {
        setNotes(list => (list || []).filter(item => item.id !== removed));
        setId('');
        returnToList();
      }}
      onSaved={clip => {
        setNotes(list => [clip, ...(list || [])].sort(newest));
        setQuery('');
        showNote(clip.id);
        toast(clip.excerptOf ? 'Extracto guardado como una nueva nota.' : 'Copia editada guardada.');
      }}
    />
  ) : null;

  return (
    <View
      accessibilityLabel={onPick ? 'Elegir una nota de voz' : 'Biblioteca de notas de voz'}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      {!onPick && !editing ? (
        <View className="mb-4 gap-3">
          <View className={stacked ? 'gap-3' : 'flex-row items-center gap-2'}>
            <View className={stacked ? 'gap-1' : 'min-w-0 flex-1 gap-1'}>
              {!hideHeading ? <ModuleTitle variant="display">Notas de voz</ModuleTitle> : null}
              {notes ? <Text variant="small" tone="muted">{libraryContext(notes.length)}</Text> : null}
            </View>
            <View className="flex-row items-center gap-2">
              {onSoundSettings ? <ToolbarButton label="Ajustes de sonido" icon="slider.horizontal.3" secondary onPress={onSoundSettings} /> : null}
              {hasNotes ? <ToolbarButton label={importing ? 'Importando…' : 'Importar audio'} icon="square.and.arrow.down" secondary busy={importing} onPress={() => void importFile()} /> : null}
              {hasNotes && onRecord ? <ToolbarButton label="Grabar nota" icon="mic.fill" onPress={onRecord} /> : null}
            </View>
          </View>
        </View>
      ) : null}

      {importError ? <Text accessibilityRole="alert" tone="destructive" className="mb-4">{importError}</Text> : null}

      {problem ? (
        <View accessibilityRole="alert" className="items-start gap-3">
          <Text>{problem}</Text>
          <Button size="sm" variant="secondary" onPress={() => setRetry(retry + 1)}>Reintentar</Button>
        </View>
      ) : notes === null ? (
        <LoadingSkeleton variant="voice" rows={3} />
      ) : !hasNotes ? (
        <Empty className="border-0 px-3" style={{ minHeight: 300 }}>
          <RenglonVacio width={96} color={tokens.primary} />
          <EmptyHeader>
            <EmptyTitle>{onPick ? 'Aún no hay notas de voz' : 'Tu primera nota de voz'}</EmptyTitle>
            <EmptyDescription>
              {onRecord
                ? 'Graba una idea o importa un audio. Después puedes recortarlo y llevar un extracto a tus documentos.'
                : 'Las notas que guardes en este dispositivo aparecerán aquí.'}
            </EmptyDescription>
          </EmptyHeader>
          {actions}
        </Empty>
      ) : (
        <View className={wide && !editing ? 'flex-row items-start gap-6' : undefined}>
          {(wide || !showDetail) && !editing ? (
            <Animated.View key={`list-${detailSession}`} entering={wide ? undefined : listPaneEnter} style={wide ? { flex: 0.9, minWidth: 216 } : undefined}>
              <LibraryFilters>
                <SearchField
                    accessibilityLabel="Buscar notas de voz"
                    placeholder="Buscar notas de voz…"
                    value={query}
                    onChangeText={setQuery}
                />
              </LibraryFilters>
              <LibraryPanel>
                {matches.length ? (
                  <View accessibilityLabel="Notas guardadas">
                    {matches.map((note, index) => {
                      const current = note.id === selected?.id;
                      const last = index === matches.length - 1;
                      return (
                        <View key={note.id} ref={current ? selectedRow : undefined}>
                          <ListItem title={note.name} icon={note.excerptOf ? Scissors : AudioLines}
                            detail={formatClock(note.durationMs)} end={listDate(note.createdAt)}
                            label={`${note.name}. ${displayDate(note.createdAt)}. ${formatClock(note.durationMs)}`}
                            selected={wide && current} last={last} onPress={() => showNote(note.id)} />
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text accessibilityLiveRegion="polite" tone="muted" className="p-4">No se encontraron notas con ese nombre.</Text>
                )}
              </LibraryPanel>
            </Animated.View>
          ) : null}
          {selected && showDetail ? (
            <Animated.View
              key={`detail-${selected.id}-${detailSession}`}
              entering={wide ? undefined : detailPaneEnter}
              style={wide && !editing ? { flex: 1.9, minHeight: 304 } : undefined}
            >
              {!wide && !editing ? (
                <View ref={back} collapsable={false} className="self-start" style={{ marginLeft: -8, marginBottom: 14 }}>
                  <Button variant="ghost" size="sm" onPress={returnToList}>
                    <Icon as={ArrowLeft} />
                    Volver a las notas
                  </Button>
                </View>
              ) : null}
              {/* Cambiar solo el estilo conserva el editor y el audio al entrar y salir. */}
              <LibraryPanel plain={editing}>{detail}</LibraryPanel>
            </Animated.View>
          ) : null}
        </View>
      )}
    </View>
  );
}
