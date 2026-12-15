import { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Play,
  Pause,
  MoreVertical,
  FileAudio,
  Info,
  Download,
} from '@keyline-icons/react';
import { Pencil } from '@keyline-icons/react/shadcn';
import { DeleteIcon as TrashIcon } from '@/components/ui/animated-icons';
import {createRecordingStorage} from './recording-storage.js';
import { downloadPointAudio, getRecordingBlob } from './audio-exporter.js';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { formatMsToClock } from './session-assistant-engine.js';

export function PlannerAudioPlayer({ recording, onRename, onDelete, stacked = false }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [showTechModal, setShowTechModal] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [renameValue, setRenameValue] = useState(recording?.name || '');
  const audioRef = useRef(null);
  const [copying, setCopying] = useState(false);
  const accountId = window.__BARDO_USER__?.id || (import.meta.env.DEV && !window.__BARDO_PRODUCTION__ && 'local');

  async function saveToLibrary() {
    if (!accountId || copying) return;
    setCopying(true);
    try {
      const storage = createRecordingStorage(globalThis.indexedDB, `personal:${accountId}`);
      const id = `meeting-${recording.id}`;
      if (!await storage.getPersonalMetadata(id)) {
        const blob = await getRecordingBlob(recording);
        await storage.savePersonal({...recording, id, name: recording.name || recording.pointTitle || 'Audio de reunión',
          createdAt: recording.createdAt || Date.now(), mimeType: blob.type || recording.mimeType, blob});
      }
      toast('Disponible en Notas de voz.');
    } catch {
      toast('No pudimos copiar esta grabación a tus notas de voz.');
    } finally {
      setCopying(false);
    }
  }

  const durationMs = recording?.durationMs || 0;
  const currentFormatted = formatMsToClock(currentTimeMs);
  const totalFormatted = formatMsToClock(durationMs);
  const canPlay = Boolean(recording?.blobUrl);
  const isPending = recording?.status === 'pending';
  const hasPersistenceError = recording?.status === 'error';
  const progressPercent = durationMs > 0 ? (currentTimeMs / durationMs) * 100 : 0;
  const fileSizeKb = recording?.fileSize ? Math.round(recording.fileSize / 1024) : 0;
  const segmentsCount = recording?.segmentsCount || recording?.segments?.length || 1;

  useEffect(() => {
    setRenameValue(recording?.name || '');
  }, [recording?.name]);

  useEffect(() => {
    if (!recording?.blobUrl) {
      setIsPlaying(false);
      setCurrentTimeMs(0);
    }
  }, [recording?.blobUrl]);

  const togglePlay = () => {
    if (!audioRef.current || !canPlay) return;
    if (isPlaying) audioRef.current.pause();
    else audioRef.current.play().catch(() => setIsPlaying(false));
  };

  const handleSeek = (event) => {
    const percent = Number(event.target.value);
    const nextTimeMs = (percent / 100) * durationMs;
    setCurrentTimeMs(nextTimeMs);
    if (audioRef.current) audioRef.current.currentTime = nextTimeMs / 1000;
  };

  const handleConfirmRename = () => {
    const trimmed = renameValue.trim();
    if (trimmed && onRename) onRename(recording.id, trimmed);
    setShowRenameModal(false);
  };

  return (
    <div className="flex flex-col gap-2 p-3 rounded-xl bg-muted/40 border border-border/60 text-xs">
      {canPlay && (
        <audio
          ref={audioRef}
          src={recording.blobUrl}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={() => setCurrentTimeMs((audioRef.current?.currentTime || 0) * 1000)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTimeMs(0);
          }}
        />
      )}

      <div className={cn('flex flex-col justify-between gap-3', !stacked && 'sm:flex-row sm:items-center')}>
        <div className="flex flex-col min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={cn('text-xs font-semibold text-foreground', stacked ? 'wrap-anywhere' : 'truncate')}>
              {recording?.name || recording?.pointTitle || recording?.blockTitle || 'Grabación'}
            </span>
            {recording?.pointTitle && recording?.name !== recording.pointTitle && (
              <span className="text-[11px] text-muted-foreground truncate">· {recording.pointTitle}</span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-0.5 flex-wrap">
            <span>{totalFormatted}</span>
            {!stacked && <span>·</span>}
            <span>{recording?.sourcesLabel || 'Micrófono'}</span>
            {segmentsCount > 1 && <><span>·</span><span>{segmentsCount} segmentos</span></>}
            {isPending && <><span>·</span><span>Recuperando audio…</span></>}
            {hasPersistenceError && <><span>·</span><span className="text-destructive">Audio no guardado</span></>}
          </div>
        </div>

        <div className={cn('flex items-center gap-2.5 shrink-0 w-full', !stacked && 'sm:w-auto')}>
          <Button
            variant="secondary"
            size="icon-sm"
            disabled={!canPlay}
            aria-label={isPlaying ? 'Pausar audio' : 'Reproducir audio'}
            onClick={togglePlay}
            className="rounded-full"
          >
            {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5 ml-0.5" />}
          </Button>

          <div className={cn('flex min-w-0 items-center gap-2 flex-1', !stacked && 'sm:w-48')}>
            <input
              type="range"
              min="0"
              max="100"
              step="0.5"
              value={progressPercent}
              onChange={handleSeek}
              disabled={!canPlay}
              aria-label="Progreso de reproducción de audio"
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer disabled:cursor-not-allowed bg-border accent-primary"
            />
            <span className="text-[10px] font-mono text-muted-foreground tabular-nums shrink-0">{currentFormatted}</span>
          </div>

          {(onRename || onDelete) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon-xs" aria-label="Opciones de la grabación" className="text-muted-foreground hover:text-foreground">
                    <MoreVertical className="size-3.5" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem disabled={!canPlay} onClick={async () => {
                  try {
                    await downloadPointAudio(recording.name || recording.pointTitle || 'Grabación', recording);
                  } catch (error) {
                    toast(error?.message || 'No se pudo descargar el audio. Inténtalo de nuevo.');
                  }
                }}>
                  <Download className="size-4" />
                  <span>Descargar audio</span>
                </DropdownMenuItem>
                {accountId && <DropdownMenuItem disabled={!canPlay || copying} onClick={() => void saveToLibrary()}>
                  <FileAudio className="size-4" /><span>Guardar en Notas de voz</span>
                </DropdownMenuItem>}
                {onRename && (
                  <DropdownMenuItem onClick={() => setShowRenameModal(true)}>
                    <Pencil className="size-4 text-muted-foreground" />
                    <span>Renombrar</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => setShowTechModal(true)}>
                  <Info className="size-4 text-muted-foreground" />
                  <span>Detalles técnicos</span>
                </DropdownMenuItem>
                {onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setShowDeleteModal(true)}>
                      <TrashIcon className="size-4 text-destructive" />
                      <span>Eliminar grabación</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {hasPersistenceError && recording?.persistenceError && (
        <p className="text-[11px] text-destructive leading-relaxed">{recording.persistenceError}</p>
      )}

      {/* Modal de detalles técnicos */}
      <Dialog open={showTechModal} onOpenChange={setShowTechModal}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Info className="size-4 text-primary" />
              <DialogTitle>Detalles técnicos de la grabación</DialogTitle>
            </div>
          </DialogHeader>
          <div className="flex flex-col gap-2 divide-y divide-border/30 text-xs">
            <div className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">Formato</span><span className="font-mono text-foreground text-right">{recording?.mimeType || 'audio/webm'}</span></div>
            <div className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">Tamaño</span><span className="font-semibold text-foreground">{fileSizeKb} KB</span></div>
            <div className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">Segmentos</span><span className="font-semibold text-foreground">{segmentsCount}</span></div>
            <div className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">Guardado</span><span className="font-semibold text-foreground">{recording?.binaryStorage === 'indexeddb' ? 'En este dispositivo' : 'No guardado'}</span></div>
            <div className="flex justify-between gap-3 py-1.5"><span className="text-muted-foreground">Estado</span><span className="font-semibold text-foreground">{recording?.status || 'desconocido'}</span></div>
          </div>
          <DialogFooter>
            <Button variant="secondary" size="sm" onClick={() => setShowTechModal(false)}>Cerrar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmación antes de borrar: el audio no se puede recuperar */}
      <Dialog open={showDeleteModal} onOpenChange={setShowDeleteModal}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Eliminar esta grabación?</DialogTitle>
            <DialogDescription>
              Se eliminará «{recording?.name || 'Grabación'}» de este dispositivo. No se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setShowDeleteModal(false)}>Cancelar</Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setShowDeleteModal(false);
                onDelete?.(recording.id);
              }}
            >
              Eliminar grabación
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de renombrar grabación */}
      <Dialog open={showRenameModal} onOpenChange={setShowRenameModal}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Renombrar grabación</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            placeholder="Nombre de la grabación"
            aria-label="Nombre de la grabación"
            autoFocus
            className="w-full"
            onKeyDown={(event) => event.key === 'Enter' && handleConfirmRename()}
          />
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setShowRenameModal(false)}>Cancelar</Button>
            <Button variant="default" size="sm" onClick={handleConfirmRename}>Guardar nombre</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
