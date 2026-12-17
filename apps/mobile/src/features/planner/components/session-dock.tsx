// Controles de la reunión en curso (SessionDock): reloj del bloque, tema
// activo, grabación, pausa, acción principal adaptable y menú de acciones.
// EQUIPO: planner.
import { ChevronRight, Flag, Mic, Pause, Play, Square, X } from 'lucide-react-native';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button, DropdownMenu, MenuIcon, Icon, IconButton, Text, cn, type MenuItem } from '@/ui';
import { useTokens } from '@/theme/theme';

import { usePlanner } from '../planner-context';
import { RECORDING_STATUS } from '../recorder';
import {
  SESSION_STATUS,
  formatMsToClock,
  getAssistantContextDetails,
  getElapsedSessionMs,
  getLiveBlockClock,
  getPlannedSchedule,
  wasMeetingLeftOpen,
} from '../shared';
import { MorphShape, dockEnter } from './motion';

export function SessionDock() {
  const planner = usePlanner();
  const tokens = useTokens();
  const { plannerState, sessionState, nowTimestamp: now, recordingStatus, recordingElapsedMs, recordingContext, isTransitioning } = planner;
  if (!sessionState || ![SESSION_STATUS.RUNNING, SESSION_STATUS.PAUSED].includes(sessionState.status)) return null;

  const details = getAssistantContextDetails(plannerState, sessionState, now);
  const clock = getLiveBlockClock(plannerState, sessionState, now);
  const leftOpen = wasMeetingLeftOpen(Math.round(getElapsedSessionMs(sessionState, now) / 60000), getPlannedSchedule(plannerState || {}).plannedMinutes);
  const openSince = leftOpen && sessionState.sessionStartedAt
    ? new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' }).format(new Date(sessionState.sessionStartedAt)).replace(/\./g, '')
    : null;
  const activeBlock = details.activeBlock;
  const activePoint = details.activePoint;
  const primary = details.nextAction;
  const isRecording = recordingStatus === RECORDING_STATUS.RECORDING;
  const isRecPaused = recordingStatus === RECORDING_STATUS.PAUSED;
  const isBusy = isTransitioning || recordingStatus === RECORDING_STATUS.FINALIZING;
  const isPaused = details.isPaused;
  const isUnlimited = clock.mode === 'unlimited';
  const warn = !leftOpen && (clock.mode === 'overtime' || clock.isWarning);
  const clockClass = leftOpen ? 'bg-muted' : warn ? '' : 'bg-primary-14';
  const clockText = leftOpen ? 'text-muted-foreground' : clock.mode === 'overtime' || clock.isWarning ? 'text-warning' : 'text-foreground';

  const menu: MenuItem[] = [
    {
      type: 'section',
      items: [
        { label: 'Saltar tema', icon: 'forward.end', disabled: isBusy || !activePoint, onSelect: () => void planner.handleSkipPoint() },
        { label: 'Saltar bloque', icon: 'forward', disabled: isBusy || !activeBlock, onSelect: () => void planner.handleSkipBlock() },
        { label: 'Sumar 5 min al bloque', icon: 'timer', disabled: !activeBlock, onSelect: () => activeBlock && planner.handleExtendBlock(activeBlock.id, 5) },
        { label: 'Quitar límite de tiempo', icon: 'infinity', disabled: !activeBlock || isUnlimited, onSelect: () => activeBlock && planner.handleSetUnlimited(activeBlock.id) },
        { label: 'Anotar acuerdo', icon: 'hand.raised', onSelect: () => planner.handleOpenDecisionCapture() },
      ],
    },
    { type: 'separator' },
    { label: 'Terminar reunión', icon: 'flag', destructive: true, disabled: isBusy, onSelect: () => planner.handleRequestFinish() },
  ];

  return (
    <Animated.View entering={dockEnter} accessibilityLabel="Controles de la reunión en curso" className="mb-3 gap-2">
      <View className="gap-2 rounded-3xl border border-border bg-card p-2.5">
        <View className="flex-row items-center gap-2.5">
          <View
            accessibilityLabel={leftOpen ? 'Reunión abierta hace días' : clock.mode === 'overtime' ? `El bloque se pasó ${formatMsToClock(clock.ms)} de su tiempo` : clock.label}
            className={cn('h-6 flex-row items-center gap-1 rounded-full px-2.5', clockClass)}
            style={warn ? { backgroundColor: `${tokens.warning}26` } : undefined}
          >
            {isPaused ? <Icon as={Pause} size={10} fill="currentColor" color={leftOpen ? 'mutedForeground' : 'foreground'} /> : null}
            <Text weight="semibold" className={cn('text-11', clockText)} style={{ fontVariant: ['tabular-nums'] }}>{leftOpen ? 'Abierta' : clock.label}</Text>
          </View>
          <Text weight="semibold" numberOfLines={1} className="min-w-0 flex-1">
            {isPaused ? 'En pausa · ' : ''}{activePoint?.title || activeBlock?.title || 'Reunión en curso'}
          </Text>
          <DropdownMenu
            accessibilityLabel="Más acciones de la reunión"
            trigger={<MenuIcon />}
            items={menu}
          />
        </View>

        <View className="flex-row gap-2">
          {isRecording || isRecPaused ? (
            <View
              accessibilityLabel={recordingContext?.recordingName ? `Grabando: ${recordingContext.recordingName}` : undefined}
              className="h-11 min-w-0 flex-1 flex-row items-center justify-between gap-1.5 rounded-full border border-destructive-20 bg-destructive-10 pl-3 pr-1"
            >
              <View className="flex-row items-center gap-1.5">
                <MorphShape size={11} color="danger" isPaused={isRecPaused} />
                <Text weight="semibold" tone="destructive" variant="caption" accessibilityLabel={`${isRecPaused ? 'Grabación en pausa' : 'Grabando'} ${formatMsToClock(recordingElapsedMs)}`} style={{ fontVariant: ['tabular-nums'] }}>
                  {formatMsToClock(recordingElapsedMs)}
                </Text>
              </View>
              <View className="flex-row items-center">
                <IconButton
                  label={isRecording ? 'Pausar grabación' : 'Reanudar grabación'}
                  disabled={isBusy}
                  onPress={isRecording ? planner.handlePauseRecording : planner.handleResumeRecording}
                >
                  <Icon as={isRecording ? Pause : Play} color="destructive" fill="currentColor" />
                </IconButton>
                <IconButton label="Detener y guardar grabación" disabled={isBusy} onPress={() => void planner.handleFinalizeRecording()}>
                  <Icon as={Square} color="destructive" fill="currentColor" />
                </IconButton>
              </View>
            </View>
          ) : (
            <Button
              variant="secondary"
              className="flex-1"
              disabled={isBusy || !activeBlock || recordingStatus === RECORDING_STATUS.STARTING}
              accessibilityLabel="Grabar el audio de este tema"
              onPress={() => planner.setChoosingRecordingSources(true)}
            >
              <Icon as={Mic} color="destructive" />
              Grabar
            </Button>
          )}
          <Button
            variant="secondary"
            className="flex-1"
            disabled={isBusy}
            accessibilityLabel={isPaused ? 'Reanudar reunión' : 'Pausar reunión'}
            onPress={isPaused ? planner.handleResumeSession : planner.handlePauseSession}
          >
            <Icon as={isPaused ? Play : Pause} fill="currentColor" />
            {isPaused ? 'Reanudar' : 'Pausar'}
          </Button>
        </View>

        {!isPaused && !leftOpen ? (
          <Button haptic disabled={isBusy} accessibilityLabel={primary.label} onPress={planner.handleLivePrimary}>
            {primary.key === 'finish' ? <Icon as={Flag} /> : null}
            {primary.label}
            {primary.key !== 'finish' ? <Icon as={ChevronRight} /> : null}
          </Button>
        ) : null}
      </View>

      {leftOpen ? (
        <View accessibilityLiveRegion="polite" className="flex-row items-center justify-between gap-2 rounded-2xl border bg-card px-3 py-2" style={{ borderColor: `${tokens.warning}4D` }}>
          <Text variant="caption" className="min-w-0 flex-1">
            Esta reunión sigue abierta{openSince ? ` desde el ${openSince}` : ''}. Si ya terminó, ciérrala para guardar su resumen.
          </Text>
          <Button size="xs" disabled={isBusy} onPress={() => planner.handleRequestFinish()}>Terminar reunión</Button>
        </View>
      ) : null}

      {!leftOpen && details.showInitialRecordingPrompt && !isRecording && !isRecPaused ? (
        <View className="flex-row items-center gap-2 rounded-2xl border border-border bg-card py-1.5 pl-3 pr-1.5">
          <Icon as={Mic} size={17} color="destructive" />
          <Text variant="caption" tone="muted" className="min-w-0 flex-1 py-1">Elige qué audio incluir antes de grabar la reunión.</Text>
          <IconButton label="Ahora no" onPress={planner.handleDismissRecordingPrompt}><Icon as={X} /></IconButton>
        </View>
      ) : null}
    </Animated.View>
  );
}
