// Diálogos y avisos de Reuniones: nuevo acuerdo, terminar reunión, guardar
// grabación, fuente de audio, archivar/eliminar, deshacer, aviso de reunión
// próxima, estado de guardado y botón flotante. EQUIPO: planner.
import { Check, Clock, FileText, Flag, Mic, Play, X } from 'lucide-react-native';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  AlertDialog,
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldTrigger,
  Icon,
  IconButton,
  Input,
  Text,
  Textarea,
} from '@/ui';
import { useTokens } from '@/theme/theme';

import { usePlanner } from '../planner-context';
import { MICROPHONE_DENIED, type RecordingEntity } from '../recorder';
import { type PlannerMember } from '../people';
import {
  MEETING_COPY,
  SESSION_STATUS,
  displayMeetingTime,
  formatMsToClock,
  formatSpokenDuration,
  getElapsedSessionMs,
  getPlannedSchedule,
  getPointCounts,
  minutesUntilMeeting,
  upcomingStartLabel,
  wasMeetingLeftOpen,
} from '../shared';
import { MemberAvatar } from './member-avatar';
import { bannerEnter, floatingEnter } from './motion';
import { PeoplePicker } from './people-picker';

/** Pendientes al terminar: el tema activo cuenta si se termina desde el menú o saltando el bloque. */
export function pendingTopicsOnFinish(plannerState: any, sessionState: any, mode = 'finish') {
  const counts = getPointCounts(plannerState, sessionState);
  const activeCountsAsPending = (mode === 'finish' || mode === 'skip-block') && sessionState?.liveActivePointId ? 1 : 0;
  return Math.max(0, counts.pending + activeCountsAsPending);
}

export function CaptureDialog() {
  const planner = usePlanner();
  const { captureModal, plannerState } = planner;
  const [content, setContent] = useState('');
  const [owner, setOwner] = useState('');
  const [ownerMember, setOwnerMember] = useState<PlannerMember | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const blocks: any[] = plannerState?.blocks || [];
  const target = blocks.find(block => block.id === captureModal.blockId) || blocks[0];

  const close = () => {
    planner.setCaptureModal({ isOpen: false, blockId: null });
    setContent('');
    setOwner('');
    setOwnerMember(null);
    setPickerOpen(false);
  };
  const submit = () => {
    if (!content.trim()) return;
    const cleanOwner = owner.trim() ? owner.trim().replace(/^@/, '') : null;
    planner.handleCaptureSubmit({
      blockId: target?.id || captureModal.blockId,
      content: content.trim(),
      owner: cleanOwner,
      ownerId: cleanOwner && /^\d+$/.test(String(ownerMember?.id || '')) ? String(ownerMember?.id) : null,
    });
    close();
  };

  return (
    <Dialog open={captureModal.isOpen} onOpenChange={open => !open && close()} accessibilityLabel="Nuevo acuerdo">
      <DialogHeader>
        <DialogTitle>Nuevo acuerdo</DialogTitle>
      </DialogHeader>
      <View className="gap-4">
        <Textarea
          value={content}
          onChangeText={setContent}
          placeholder={target?.title ? `Escribe el acuerdo al que llegaron en «${target.title}»…` : 'Escribe el acuerdo al que llegaron…'}
          accessibilityLabel="Acuerdo"
          autoFocus
          numberOfLines={4}
        />
        <View className="gap-1.5">
          <Text variant="caption" weight="medium" tone="muted">Responsable (opcional)</Text>
          <FieldTrigger
            label={`Responsable: ${owner || 'Elegir responsable'}`}
            onPress={() => setPickerOpen(true)}
          >
            {owner ? <MemberAvatar name={owner} member={ownerMember} /> : null}
            <Text weight="medium" tone={owner ? 'default' : 'muted'} numberOfLines={1} className="flex-1 text-15">{owner || 'Elegir responsable'}</Text>
          </FieldTrigger>
        </View>
      </View>
      <DialogFooter>
        <Button variant="outline" size="lg" onPress={close}>Cancelar</Button>
        <Button size="lg" disabled={!content.trim()} onPress={submit}>Guardar acuerdo</Button>
      </DialogFooter>
      <PeoplePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        title="Responsable"
        singleSelect
        hideRoles
        placeholder="Elegir responsable"
        clearLabel="Quitar responsable"
        selectedKeys={owner ? new Set([`@${owner}`]) : new Set()}
        onClear={owner ? () => {
          setOwner('');
          setOwnerMember(null);
        } : undefined}
        onPickMember={setOwnerMember}
        onSelectionChange={keys => setOwner(keys[0] ? keys[0].replace(/^@/, '') : '')}
      />
    </Dialog>
  );
}

export function FinishMeetingDialog() {
  const planner = usePlanner();
  const { interruptModal, plannerState, sessionState, nowTimestamp, hasActiveRecording, recordingContext } = planner;
  const elapsedMinutes = Math.round(getElapsedSessionMs(sessionState, nowTimestamp) / 60000);
  const leftOpen = wasMeetingLeftOpen(elapsedMinutes, getPlannedSchedule(plannerState).plannedMinutes);
  const recordingsCount = (sessionState.recordings || []).length;
  const decisionsCount = (sessionState.decisions || []).length;
  const pending = interruptModal.isOpen ? pendingTopicsOnFinish(plannerState, sessionState, interruptModal.mode) : 0;
  const bold = (text: string) => <Text weight="semibold">{text}</Text>;

  return (
    <Dialog open={interruptModal.isOpen} onOpenChange={open => !open && planner.setInterruptModal({ isOpen: false })} accessibilityLabel="¿Terminar la reunión?">
      <DialogHeader>
        <View className="flex-row items-center gap-2">
          <View className="size-8 items-center justify-center rounded-full bg-primary-10">
            <Icon as={Flag} size={16} color="primary" />
          </View>
          <DialogTitle>¿Terminar la reunión?</DialogTitle>
        </View>
        <DialogDescription className="pt-2">
          {leftOpen
            ? <>La reunión quedó abierta {formatSpokenDuration(elapsedMinutes)}, así que el resumen no mostrará ese tiempo. Se guardarán</>
            : <>Se guardarán {bold(formatSpokenDuration(elapsedMinutes))} de reunión y</>}{' '}
          {recordingsCount > 0 ? <>{bold(`${recordingsCount} ${recordingsCount === 1 ? 'grabación' : 'grabaciones'}`)} y{' '}</> : null}
          {bold(`${decisionsCount} ${decisionsCount === 1 ? 'acuerdo' : 'acuerdos'}`)}.
          {hasActiveRecording ? <> La grabación en curso de {bold(`«${recordingContext?.recordingName || 'este tema'}»`)} se detendrá y se guardará.</> : null}
          {pending > 0 ? <> Quedan {bold(`${pending} ${pending === 1 ? 'tema' : 'temas'}`)} sin tratar.</> : null}
          {' '}Podrás reabrirla desde el resumen.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="ghost" size="sm" onPress={() => planner.setInterruptModal({ isOpen: false })}>Seguir en la reunión</Button>
        <Button size="sm" haptic onPress={() => void planner.handleConfirmFinish()}>Terminar reunión</Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Cerrar la ventana guarda igual: el audio nunca se descarta por accidente. */
export function RecordingSaveDialog() {
  const planner = usePlanner();
  const entity: RecordingEntity | null = planner.saveRecordingModal.recordingEntity;
  const [name, setName] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [previous, setPrevious] = useState<RecordingEntity | null>(null);
  if (entity !== previous) {
    setPrevious(entity);
    if (entity) setName(entity.name || entity.pointTitle || entity.blockTitle || 'Grabación');
    setConfirmDiscard(false);
  }

  if (!entity) return null;
  const parentContext = entity.pointTitle && entity.blockTitle && entity.pointTitle !== entity.blockTitle ? entity.blockTitle : null;
  const save = () => void planner.handleSaveRecordingConfirmed({ ...entity, name: name.trim() || entity.name || 'Grabación' });

  return (
    <Dialog open={planner.saveRecordingModal.isOpen} onOpenChange={open => !open && save()} accessibilityLabel="Grabación terminada">
      <DialogHeader>
        <View className="flex-row items-center gap-2">
          <View className="size-8 items-center justify-center rounded-full bg-primary-10">
            <Icon as={Mic} size={16} color="primary" />
          </View>
          <DialogTitle>Grabación terminada</DialogTitle>
        </View>
        <DialogDescription>Si cierras esta ventana, se guardará igual.</DialogDescription>
      </DialogHeader>
      <View className="gap-4 py-1">
        <View className="gap-1.5">
          <Text variant="label">Nombre de la grabación</Text>
          <Input value={name} onChangeText={setName} placeholder="Nombre de la grabación" accessibilityLabel="Nombre de la grabación" autoFocus returnKeyType="done" onSubmitEditing={save} />
        </View>
        <View className="flex-row items-center justify-between gap-2 rounded-xl border border-border bg-muted-50 p-3">
          <View className="min-w-0 flex-1">
            {parentContext ? <Text tone="muted" numberOfLines={1} className="text-11">{parentContext}</Text> : null}
            <Text variant="caption" weight="semibold" numberOfLines={1}>{entity.sourcesLabel || 'Micrófono'}</Text>
          </View>
          <View className="flex-row items-center gap-1.5">
            <Icon as={Clock} size={14} color="primary" />
            <Text variant="caption" weight="semibold" tone="primary">{formatMsToClock(entity.durationMs || 0)}</Text>
          </View>
        </View>
      </View>
      <DialogFooter className="justify-between">
        <Button variant="destructive" size="sm" onPress={() => (confirmDiscard ? planner.handleDiscardRecording() : setConfirmDiscard(true))}>
          {confirmDiscard ? 'Descartar sin guardar' : 'Descartar'}
        </Button>
        <Button size="sm" onPress={save}>Guardar grabación</Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Antes de grabar: fuente de audio (en iPhone, solo el micrófono). «Preparar
 * audio» pide el permiso; «Empezar a grabar» inicia la grabación.
 */
export function AudioSourcesDialog() {
  const planner = usePlanner();
  const open = planner.choosingRecordingSources;
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setPending(false);
    setReady(false);
    setProblem(null);
  }

  const prepare = async () => {
    setPending(true);
    setProblem(null);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error(MICROPHONE_DENIED);
      setReady(true);
    } catch (error: any) {
      setProblem(error?.message || MICROPHONE_DENIED);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => !next && planner.setChoosingRecordingSources(false)} accessibilityLabel="Grabar la reunión">
      <DialogHeader>
        <DialogTitle>Grabar la reunión</DialogTitle>
        <DialogDescription>El audio quedará en el resumen de esta reunión, en este dispositivo.</DialogDescription>
      </DialogHeader>
      <View className="gap-2">
        <Text weight="medium">Fuente de audio</Text>
        <View accessibilityRole="radiogroup" className="min-h-12 flex-row items-center gap-3 rounded-lg bg-muted px-3 py-2">
          <Icon as={Mic} size={16} color="mutedForeground" />
          <Text className="flex-1">Micrófono</Text>
          <View accessibilityRole="radio" accessibilityState={{ checked: true }} accessibilityLabel="Micrófono" className="size-4 items-center justify-center rounded-full border-2 border-primary">
            <View className="size-2 rounded-full bg-primary" />
          </View>
        </View>
      </View>
      {problem ? <Text accessibilityLiveRegion="assertive" tone="destructive">{problem}</Text> : null}
      <DialogFooter>
        <Button variant="outline" onPress={() => planner.setChoosingRecordingSources(false)}>Cancelar</Button>
        {ready
          ? <Button onPress={() => void planner.handleStartRecording()}>Empezar a grabar</Button>
          : <Button disabled={pending} onPress={() => void prepare()}>{pending ? 'Preparando audio…' : 'Preparar audio'}</Button>}
      </DialogFooter>
    </Dialog>
  );
}

export function DeleteSessionDialog() {
  const planner = usePlanner();
  const { deleteSessionModal } = planner;
  const permanent = deleteSessionModal.action === 'permanent-delete';
  const title = deleteSessionModal.session?.title || 'Esta reunión';
  return (
    <AlertDialog
      open={deleteSessionModal.isOpen}
      onOpenChange={open => !open && planner.closeDeleteModal()}
      title={permanent ? '¿Eliminar esta reunión?' : '¿Archivar esta reunión?'}
      description={permanent
        ? `«${title}» se eliminará para todo el canal, con su agenda y sus acuerdos. No se puede deshacer.`
        : `«${title}» pasará a «Archivadas», donde podrás restaurarla.`}
      confirmLabel={permanent ? 'Sí, eliminar' : 'Sí, archivar'}
      confirmVariant={permanent ? 'destructive' : 'default'}
      onConfirm={() => void planner.handleConfirmDeleteSession()}
    />
  );
}

/** «Bloque eliminado · Deshacer», encima del botón flotante. */
export function UndoBar({ bottom }: { bottom: number }) {
  const planner = usePlanner();
  const { undoToast } = planner;
  if (!undoToast) return null;
  return (
    <Animated.View
      key={undoToast.id}
      entering={floatingEnter}
      accessibilityLiveRegion="polite"
      style={{ position: 'absolute', left: 16, right: 16, bottom }}
      className="flex-row items-center gap-2 rounded-xl border border-border bg-popover py-1.5 pl-4 pr-1.5"
    >
      <Text numberOfLines={1} className="min-w-0 flex-1">{undoToast.message}</Text>
      <Button variant="ghost" size="sm" textClassName="font-sans-semibold text-primary" onPress={() => planner.handleUndo(undoToast.id)}>Deshacer</Button>
      <IconButton label="Cerrar aviso" onPress={() => planner.handleDismissUndo(undoToast.id)}>
        <Icon as={X} color="mutedForeground" />
      </IconButton>
    </Animated.View>
  );
}

export function UpcomingBanner() {
  const planner = usePlanner();
  const { plannerState, nowTimestamp } = planner;
  const firstBlock = (plannerState?.blocks || [])[0];
  return (
    <Animated.View entering={bannerEnter} className="mb-2 flex-row items-center justify-between gap-3 rounded-xl border border-primary-22 bg-primary-10 p-3">
      <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
        <Icon as={Clock} size={16} color="primary" />
        <View className="min-w-0 flex-1">
          <Text variant="caption" weight="semibold">{plannerState.title || 'La reunión programada'}</Text>
          <Text variant="caption" tone="muted">{upcomingStartLabel(minutesUntilMeeting(plannerState, nowTimestamp))} · {displayMeetingTime(plannerState)}</Text>
          {firstBlock ? <Text variant="caption" tone="muted">Primer bloque: <Text variant="caption" weight="semibold">{firstBlock.title}</Text> ({firstBlock.durationMinutes} min)</Text> : null}
        </View>
      </View>
      <View className="flex-row items-center gap-1.5">
        <Button size="xs" disabled={!firstBlock} accessibilityLabel={firstBlock ? MEETING_COPY.startMeeting : MEETING_COPY.needsBlock} onPress={planner.handleStartSession}>
          <Icon as={Play} />
          {MEETING_COPY.startMeeting}
        </Button>
        <IconButton label="Cerrar aviso" onPress={() => planner.setDismissedUpcomingBanner(true)}>
          <Icon as={X} color="mutedForeground" />
        </IconButton>
      </View>
    </Animated.View>
  );
}

/** Aviso fijo cuando no se pudo guardar o no hay conexión. */
export function SyncPill() {
  const { syncStatus } = usePlanner();
  const tokens = useTokens();
  if (!syncStatus || (syncStatus.state !== 'error' && syncStatus.state !== 'offline')) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      className="mb-2 self-center rounded-full border px-3 py-1"
      style={{ borderColor: `${tokens.destructive}4D`, backgroundColor: `${tokens.destructive}1A` }}
    >
      <Text variant="caption" weight="medium" tone="destructive">
        {syncStatus.state === 'offline' ? 'Sin conexión. Los cambios se guardarán cuando vuelvas a conectarte.' : (syncStatus.message || 'No se pudo guardar la reunión.')}
      </Text>
    </View>
  );
}

/** Botón flotante: nunca deja un estado sin una salida visible («Listo» al editar aunque esté en vivo). */
export function PlannerFab({ bottom }: { bottom: number }) {
  const planner = usePlanner();
  const { plannerState, sessionState, isEditing, isLive } = planner;
  if (isLive && !isEditing) return null;
  const hasBlocks = (plannerState.blocks || []).length > 0;
  let label = hasBlocks ? 'Iniciar reunión' : 'Agrega al menos un bloque';
  let icon = Play;
  let action: () => void = planner.handleStartSession;
  let disabled = !hasBlocks;
  if (isEditing) {
    label = 'Listo';
    icon = Check;
    action = () => void planner.handleToggleEditMode();
    disabled = false;
  } else if (sessionState.status === SESSION_STATUS.INTERRUPTED) {
    label = 'Reanudar';
    action = planner.handleResumeSession;
    disabled = false;
  } else if (sessionState.status === SESSION_STATUS.COMPLETED) {
    label = 'Ver resumen';
    icon = FileText;
    action = () => planner.handleTabChange('recap');
    disabled = false;
  }
  return (
    <Animated.View entering={floatingEnter} className="border-t border-border-50 bg-background px-4 pt-3"
      style={{ paddingBottom: bottom + 8 }}>
      <Button
        haptic
        size="lg"
        disabled={disabled}
        accessibilityHint={disabled ? 'Agrega al menos un bloque para poder iniciar la reunión' : undefined}
        onPress={action}
      >
        <Icon as={icon} />
        {label}
      </Button>
    </Animated.View>
  );
}
