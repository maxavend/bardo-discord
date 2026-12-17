// Agenda de una reunión (PlannerAgendaView): línea de tiempo, bloques,
// descansos, temas, acuerdos y modo edición. EQUIPO: planner.
import { Check, CheckCircle2, Coffee, Handshake, Plus, Trash2 } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button, Card, FilterMenu, FieldTrigger, ToolbarMenu, Input, Textarea, Icon, IconButton, Text, cn, type MenuItem } from '@/ui';
import { useTokens } from '@/theme/theme';

import { usePlanner } from '../planner-context';
import { RECORDING_STATUS } from '../recorder';
import { findMemberByName, getAllDiscordEntities, looseMemberMatch, namesFromKeys, selectionKeys, splitPresenters } from '../people';
import {
  CUSTOM_DURATION_MAX_MINUTES,
  POINT_STATUS,
  SESSION_STATUS,
  formatMsToClock,
  getBlockPlannedMs,
  getElapsedActiveBlockMs,
  getElapsedActivePointMs,
  isBreakBlock,
  meetingClockAfter,
  parseCustomDurationMinutes,
} from '../shared';
import { PointAudio } from './audio-player';
import { MemberAvatar } from './member-avatar';
import { MorphShape, Pulse, WavyProgress, puntoAsienta, renglonTraza, viewEnter, type ProgressColor } from './motion';
import { PeoplePicker } from './people-picker';

export const BLOCK_DURATION_PRESETS = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120];
export const BREAK_DURATION_PRESETS = [5, 10, 15, 20, 25, 30, 45, 60];

/** Duración de un bloque/descanso: lista de valores y «Otra…» (1–480 min). */
function BlockDurationControl({ minutes, presets, onChange, label = 'Duración del bloque' }: { minutes: number; presets: number[]; onChange: (minutes: number) => void; label?: string }) {
  const [isCustom, setIsCustom] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const close = () => {
    setIsCustom(false);
    setInvalid(false);
  };
  const commit = () => {
    const parsed = parseCustomDurationMinutes(draft);
    if (parsed == null) {
      setInvalid(true);
      return;
    }
    onChange(parsed);
    close();
  };
  if (isCustom) {
    return (
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Input
          value={draft}
          onChangeText={value => {
            setDraft(value.replace(/[^0-9]/g, ''));
            setInvalid(false);
          }}
          autoFocus
          selectTextOnFocus
          keyboardType="number-pad"
          returnKeyType="done"
          onSubmitEditing={commit}
          onBlur={() => (parseCustomDurationMinutes(draft) != null ? commit() : close())}
          accessibilityLabel={`${label} en minutos (1 a ${CUSTOM_DURATION_MAX_MINUTES})`}
          invalid={invalid}
          className="w-20 px-2 text-center"
        />
        <Text variant="caption" tone="muted">min</Text>
        {invalid ? <Text accessibilityLiveRegion="assertive" tone="destructive" className="text-11">Usa entre 1 y {CUSTOM_DURATION_MAX_MINUTES} min</Text> : null}
      </View>
    );
  }
  const items: MenuItem[] = [
    { type: 'section', title: 'Duración', items: presets.map(value => ({ label: `${value} min${value === minutes ? ' ✓' : ''}`, onSelect: () => onChange(value) })) },
    { type: 'separator' },
    {
      label: 'Otra…',
      onSelect: () => {
        setDraft(String(minutes || ''));
        setIsCustom(true);
      },
    },
  ];
  return (
    <FilterMenu label={label + ': ' + minutes + ' min'} title={minutes + ' min'} width={104} items={items} />
  );
}

function PeopleLine({ names, members }: { names: string[]; members?: ReturnType<typeof getAllDiscordEntities>['members'] }) {
  return (
    <View className="flex-row items-center">
      {names.slice(0, 4).map((name, index) => (
        <MemberAvatar key={`${name}-${index}`} name={name} member={members ? looseMemberMatch(name, members) : findMemberByName(name)} stacked index={index} />
      ))}
    </View>
  );
}

function PeopleField({ label, names, placeholder, onPress }: { label: string; names: string[]; placeholder: string; onPress: () => void }) {
  const value = names.join(', ') || placeholder;
  return (
    <FieldTrigger label={label + ': ' + value} onPress={onPress}>
      {names.length > 0 && <PeopleLine names={names.slice(0, 2)} />}
      <Text className="shrink text-15" weight="medium" numberOfLines={2} tone={names.length ? 'default' : 'muted'}>{value}</Text>
    </FieldTrigger>
  );
}

type PickerTarget =
  | { kind: 'leader'; blockId: string }
  | { kind: 'participants'; blockId: string }
  | { kind: 'presenter'; blockId: string; pointId: string };

interface BlockContext {
  index: number;
  isLast: boolean;
  isLive: boolean;
  isCompleted: boolean;
  isSkipped: boolean;
  blockStart: string;
  blockEnd: string;
  blockColor: ProgressColor;
  progressPercent: number;
}

function Timeline({ block, ctx, isPaused }: { block: any; ctx: BlockContext; isPaused: boolean }) {
  const tokens = useTokens();
  return (
    <View className="w-13 items-center py-1" style={{ minHeight: 130 }}>
      <View className="items-center gap-0.5">
        <Text className={cn('text-11', ctx.isLive ? 'text-primary' : ctx.isCompleted ? 'text-foreground' : 'text-muted-foreground')} weight={ctx.isLive ? 'bold' : ctx.isCompleted ? 'semibold' : 'medium'}>
          {ctx.blockStart}
        </Text>
        <Text className={cn('text-2xs', ctx.isLive ? 'text-primary-70' : 'text-muted-foreground-70')}>{ctx.blockEnd}</Text>
        <Text className="text-2xs text-muted-foreground-55">{block.durationMinutes || 30} min</Text>
      </View>
      <View className="my-1 w-full flex-1 items-center">
        <View className="my-1 items-center justify-center">
          {ctx.isLive ? (
            <MorphShape size={18} color={ctx.blockColor} isPaused={isPaused} isActive />
          ) : ctx.isCompleted ? (
            <Animated.View entering={puntoAsienta} className="size-5 items-center justify-center rounded-full bg-success">
              <Icon as={Check} size={12} strokeWidth={2.5} color="successForeground" />
            </Animated.View>
          ) : (
            <View className="size-1.5 rounded-full bg-border" />
          )}
        </View>
        <View className="my-2 w-full flex-1 items-center" style={{ minHeight: 32 }}>
          {ctx.isLive ? (
            <WavyProgress value={ctx.progressPercent} color={ctx.blockColor} isPaused={isPaused} strokeWidth={4.5} wavelength={72} amplitude={3.5} />
          ) : ctx.isCompleted ? (
            <Animated.View entering={renglonTraza} style={{ width: 3, flex: 1, borderRadius: 2, backgroundColor: tokens.success, transformOrigin: 'top' }} />
          ) : (
            <View style={{ width: 3, flex: 1, borderRadius: 2 }} className="bg-border-50" />
          )}
        </View>
        {ctx.isLast ? <View className={cn('mb-2 size-2 rounded-full', ctx.isCompleted ? 'bg-success' : 'bg-border')} /> : null}
      </View>
    </View>
  );
}

function BreakRow({ block, ctx }: { block: any; ctx: BlockContext }) {
  const planner = usePlanner();
  const minutes = Number(block.durationMinutes) || 15;
  if (planner.isEditing) {
    return (
      <View className="gap-2 rounded-2xl border border-dashed border-border bg-muted-50 p-3">
        <View className="flex-row items-center gap-2">
          <Icon as={Coffee} size={16} strokeWidth={1.75} color="mutedForeground" />
          <Input className="flex-1"
            value={block.title}
            onChangeText={value => planner.handleUpdateBlock(block.id, { title: value })}
            placeholder="Descanso"
            accessibilityLabel="Nombre del descanso"
          />
        </View>
        <View className="min-h-11 flex-row flex-wrap items-center justify-between gap-2">
          <BlockDurationControl minutes={minutes} presets={BREAK_DURATION_PRESETS} label="Duración del descanso" onChange={value => planner.handleUpdateBlock(block.id, { durationMinutes: value })} />
          <ToolbarMenu label="Opciones del descanso" items={[
            { label: 'Mover descanso arriba', icon: 'arrow.up', disabled: ctx.index === 0, onSelect: () => planner.handleMoveBlock(block.id, -1) },
            { label: 'Mover descanso abajo', icon: 'arrow.down', disabled: ctx.isLast, onSelect: () => planner.handleMoveBlock(block.id, 1) },
            { label: 'Eliminar descanso', icon: 'trash', destructive: true, onSelect: () => planner.handleDeleteBlock(block.id) },
          ]} />
        </View>
      </View>
    );
  }
  return (
    <View className="my-0.5 flex-row items-center gap-2.5">
      <View className="w-13 items-center">
        <Text className={cn('text-11', ctx.isLive ? 'text-primary' : 'text-muted-foreground-70')} weight={ctx.isLive ? 'bold' : 'medium'}>{ctx.blockStart}</Text>
        <Text className="text-2xs text-muted-foreground-55">{minutes} min</Text>
      </View>
      <View className={cn(
        'min-w-0 flex-1 flex-row items-center justify-between gap-3 rounded-xl border px-3.5 py-2',
        ctx.isLive ? 'border-primary-28 bg-primary-4' : ctx.isCompleted ? 'border-border-50 bg-muted-50' : 'border-border-50 bg-muted-50',
      )}>
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <Pulse active={ctx.isLive}>
            <Icon as={Coffee} size={14} strokeWidth={1.75} color={ctx.isLive ? 'primary' : 'mutedForeground'} />
          </Pulse>
          <Text variant="caption" weight={ctx.isLive ? 'semibold' : 'medium'} tone={ctx.isLive ? 'primary' : 'muted'} numberOfLines={1} className="shrink">{block.title || 'Descanso'}</Text>
          <Text className={cn('text-2xs', ctx.isLive ? 'text-primary-70' : 'text-muted-foreground-55')}>({minutes} min)</Text>
        </View>
        {ctx.isLive ? (
          <Text weight="semibold" tone="primary" className="text-11">En curso</Text>
        ) : ctx.isCompleted ? (
          <View className="flex-row items-center gap-1">
            <Icon as={Check} size={12} color="punto" />
            <Text tone="muted" className="text-11">Terminado</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function TopicRow({ block, point, pointIndex, ctx, openPicker }: { block: any; point: any; pointIndex: number; ctx: BlockContext; openPicker: (target: PickerTarget) => void }) {
  const planner = usePlanner();
  const { sessionState, isEditing, nowTimestamp, recordingStatus, recordingElapsedMs } = planner;
  const status = sessionState?.status;
  const isSessionActive = status === SESSION_STATUS.RUNNING || status === SESSION_STATUS.PAUSED;
  const canToggle = isSessionActive && !isEditing;
  const storedStatus = sessionState?.pointStatuses?.[point.id] || point.status || POINT_STATUS.PENDING;
  const activePointId = sessionState?.liveActivePointId || sessionState?.activePointId;
  const isPointActive = ctx.isLive && point.id === activePointId && !isEditing;
  const isDone = storedStatus === POINT_STATUS.DONE;
  const isSkipped = storedStatus === POINT_STATUS.SKIPPED;
  const presenters = splitPresenters(point.presenter || '');
  const { members } = getAllDiscordEntities();
  const isRecordingActive = recordingStatus === RECORDING_STATUS.RECORDING || recordingStatus === RECORDING_STATUS.PAUSED;
  const isRecordingPaused = recordingStatus === RECORDING_STATUS.PAUSED;
  const recordings = (sessionState?.recordings || []).filter((recording: any) => recording.pointId === point.id || (recording.pointTitle && recording.pointTitle === point.title));
  const firstRecording = recordings[0] || null;
  const title = point.title || '(Tema sin título)';

  if (isEditing) {
    const count = (block.subpoints || []).length;
    return (
      <View className="gap-2 rounded-xl bg-muted-50 px-4 py-3">
        <View className="flex-row items-center gap-2">
          <Input className="flex-1"
            value={point.title}
            onChangeText={value => planner.handleUpdateSubpoint(block.id, point.id, { title: value })}
            placeholder="Título del tema…"
            accessibilityLabel="Título del tema"
          />
          <ToolbarMenu label={'Opciones del tema ' + title} items={[
            { label: 'Mover tema arriba', icon: 'arrow.up', disabled: pointIndex === 0, onSelect: () => planner.handleMoveSubpoint(block.id, point.id, -1) },
            { label: 'Mover tema abajo', icon: 'arrow.down', disabled: pointIndex === count - 1, onSelect: () => planner.handleMoveSubpoint(block.id, point.id, 1) },
            { label: 'Eliminar tema', icon: 'trash', destructive: true, onSelect: () => planner.handleDeleteSubpoint(block.id, point.id) },
          ]} />
        </View>
        <Textarea
          value={point.description || ''}
          onChangeText={value => planner.handleUpdateSubpoint(block.id, point.id, { description: value })}
          placeholder="Agrega una descripción o un detalle…"
          accessibilityLabel="Descripción del tema"
          scrollEnabled={false}
        />
        <PeopleField label="Responsable" names={presenters} placeholder="Elegir responsable" onPress={() => openPicker({ kind: 'presenter', blockId: block.id, pointId: point.id })} />
      </View>
    );
  }

  if (isPointActive) {
    const elapsedPointMs = getElapsedActivePointMs(sessionState, nowTimestamp);
    return (
      <View className="gap-2.5 rounded-2xl bg-primary-10 p-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <Text weight="bold" tone="primary" numberOfLines={2} className="shrink">{title}</Text>
          {isRecordingActive ? (
            <View accessibilityLabel={`Grabación ${isRecordingPaused ? 'en pausa' : 'en curso'}`} className="flex-row items-center gap-1.5">
              <Pulse active={!isRecordingPaused}>
                <View className="size-2 rounded-full bg-destructive" />
              </Pulse>
              <Text variant="caption" weight="semibold" tone="destructive">{isRecordingPaused ? 'En pausa' : 'En curso'}</Text>
              <Text variant="caption" tone="destructive" className="opacity-60">·</Text>
              <Text variant="caption" weight="semibold" tone="destructive" style={{ fontVariant: ['tabular-nums'] }}>{formatMsToClock(recordingElapsedMs || elapsedPointMs)}</Text>
            </View>
          ) : null}
        </View>
        {point.description ? <Text variant="caption" tone="muted" numberOfLines={2}>{point.description}</Text> : null}
        {presenters.length ? (
          <View className="flex-row items-center gap-1.5">
            <PeopleLine names={presenters} members={members} />
            <Text variant="caption" weight="medium" tone="primary" numberOfLines={1} className="shrink">{presenters.join(', ')}</Text>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View className={cn('gap-2 rounded-xl px-4 py-3', isDone || isSkipped ? 'bg-muted-50' : 'bg-muted-60')}>
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          {canToggle ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isDone }}
              accessibilityLabel={isDone ? `Marcar «${point.title || 'tema'}» como pendiente` : `Marcar «${point.title || 'tema'}» como tratado`}
              onPress={() => planner.handleToggleSubpointStatus(block.id, point.id, !isDone)}
              hitSlop={13}
            >
              {isDone ? (
                <Animated.View entering={puntoAsienta} className="size-4.5 items-center justify-center rounded-md border border-punto bg-punto">
                  <Icon as={Check} size={12} strokeWidth={3} color="primaryForeground" />
                </Animated.View>
              ) : (
                <View className="size-4.5 rounded-md border border-muted-foreground-55 bg-background" />
              )}
            </Pressable>
          ) : isDone ? (
            <Icon as={CheckCircle2} size={16} color="punto" accessibilityLabel="Tratado" />
          ) : null}
          <Text
            numberOfLines={2}
            weight={isDone ? 'medium' : isSkipped ? 'regular' : 'semibold'}
            tone={isSkipped ? 'muted' : 'default'}
            className="shrink"
          >
            {title}
          </Text>
          {isSkipped && !isDone ? <Text tone="muted" className="text-11">· saltado</Text> : null}
        </View>
        {point.description ? <Text variant="caption" tone="muted" numberOfLines={2} className="pl-6">{point.description}</Text> : null}
        {presenters.length ? (
          <View className={cn('flex-row items-center gap-1.5', isDone && 'pl-6')}>
            <PeopleLine names={presenters} members={members} />
            <Text variant="caption" tone="muted" numberOfLines={1} className="shrink">{presenters.join(', ')}</Text>
          </View>
        ) : null}
      </View>
      {isDone && firstRecording ? (
        <PointAudio recording={firstRecording} title={point.title || 'Tema'} />
      ) : isSkipped ? (
        <Text variant="caption" weight="medium" tone="muted">Saltado</Text>
      ) : null}
    </View>
  );
}

function Decisions({ block }: { block: any }) {
  const planner = usePlanner();
  const { members } = getAllDiscordEntities();
  if (!(block.decisions || []).length) return null;
  return (
    <View className="gap-1.5 border-t border-border-50 pt-2">
      {block.decisions.map((decision: any) => {
        const point = (block.subpoints || []).find((candidate: any) => candidate.id === decision.pointId);
        const rawOwner = String(decision.owner || '').trim().replace(/^@/, '');
        const ownerMember = rawOwner
          ? members.find(member => member.globalName.toLowerCase() === rawOwner.toLowerCase() ||
            member.tag.toLowerCase() === `@${rawOwner.toLowerCase()}` ||
            member.globalName.toLowerCase().includes(rawOwner.toLowerCase()) ||
            rawOwner.toLowerCase().includes(member.globalName.toLowerCase())) || null
          : null;
        const ownerName = ownerMember?.globalName || rawOwner;
        return (
          <View key={decision.id} className="flex-row flex-wrap items-start gap-2 rounded-xl border border-border-50 bg-muted-50 px-3.5 py-2.5">
            <View className="min-w-0 flex-1 flex-row items-start gap-2.5" style={{ flexBasis: 200 }}>
              <Icon as={Handshake} size={16} color="foreground" />
              <View className="min-w-0 flex-1">
                <Text variant="caption" weight="medium">{decision.content}</Text>
                {point ? <Text variant="caption" tone="muted" className="mt-0.5">{point.title}</Text> : null}
              </View>
            </View>
            <View className="ml-auto flex-row items-center gap-2">
              {ownerName ? (
                <View className="flex-row items-center gap-1.5">
                  <MemberAvatar name={ownerName} member={ownerMember} />
                  <Text variant="caption" weight="medium" tone="muted" numberOfLines={1}>{ownerName}</Text>
                </View>
              ) : null}
              {planner.isEditing ? (
                <IconButton label="Eliminar acuerdo" onPress={() => planner.handleDeleteDecision(block.id, decision.id)}>
                  <Icon as={Trash2} color="mutedForeground" />
                </IconButton>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function BlockCard({ block, ctx, openPicker }: { block: any; ctx: BlockContext; openPicker: (target: PickerTarget) => void }) {
  const planner = usePlanner();
  const { isEditing } = planner;
  const participants = splitPresenters(block.participants || '').map(name => name.replace(/^@/, ''));
  const { members } = getAllDiscordEntities();
  const leader = block.leader || '';
  const leaderMember = leader ? members.find(member => member.globalName.toLowerCase() === leader.toLowerCase() || member.tag.toLowerCase() === `@${leader.toLowerCase()}`) || null : null;

  const blockMenu: MenuItem[] = [
    {
      type: 'section',
      title: 'Bloque',
      items: [
        { label: 'Mover arriba', icon: 'chevron.up', disabled: ctx.index === 0, onSelect: () => planner.handleMoveBlock(block.id, -1) },
        { label: 'Mover abajo', icon: 'chevron.down', disabled: ctx.isLast, onSelect: () => planner.handleMoveBlock(block.id, 1) },
      ],
    },
    { type: 'separator' },
    { label: 'Eliminar bloque', icon: 'trash', destructive: true, onSelect: () => planner.handleDeleteBlock(block.id) },
  ];

  return (
    <Card className={cn(
      'gap-3 rounded-2xl p-4',
      ctx.isLive && !isEditing ? 'border-primary-70 bg-card' : ctx.isSkipped && !isEditing ? 'border-border-50 bg-muted-50 opacity-60' : 'border-border-60 bg-card',
    )}>
      <View className="gap-2">
        <View className={isEditing ? 'gap-2' : 'flex-row items-center justify-between gap-2'}>
          {isEditing ? (
            <Input
              value={block.title}
              onChangeText={value => planner.handleUpdateBlock(block.id, { title: value })}
              placeholder="Título del bloque"
              accessibilityLabel="Título del bloque"
            />
          ) : (
            <Text heading weight="semibold" variant="title" className="min-w-0 flex-1">{block.title}</Text>
          )}
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            {isEditing ? (
              <BlockDurationControl minutes={block.durationMinutes || 30} presets={BLOCK_DURATION_PRESETS} onChange={value => planner.handleUpdateBlock(block.id, { durationMinutes: value })} />
            ) : (
              <Text variant="caption" weight="medium" tone="muted">{block.durationMinutes || 30} min</Text>
            )}
            {isEditing ? (
              <ToolbarMenu label="Opciones del bloque" items={blockMenu} />
            ) : null}
          </View>
        </View>
        {isEditing ? (
          <Textarea
            value={block.introDesc || ''}
            onChangeText={value => planner.handleUpdateBlock(block.id, { introDesc: value })}
            placeholder="Agrega el contexto o la descripción del bloque…"
            accessibilityLabel="Descripción del bloque"
            scrollEnabled={false}
          />
        ) : block.introDesc ? (
          <Text variant="caption" tone="muted" numberOfLines={6}>{block.introDesc}</Text>
        ) : null}
        {isEditing || leader || participants.length ? (
          <View className={isEditing ? 'gap-2' : 'flex-row flex-wrap items-center gap-2 pt-0.5'}>
            {isEditing ? (
              <PeopleField label="Facilita" names={leader ? [leader] : []} placeholder="Elegir quién facilita" onPress={() => openPicker({ kind: 'leader', blockId: block.id })} />
            ) : leader ? (
              <View className="flex-row items-center gap-1.5">
                <Text variant="caption" tone="muted">Facilita</Text>
                <MemberAvatar name={leader} member={leaderMember} />
                <Text variant="caption" weight="semibold">{leader}</Text>
              </View>
            ) : null}
            {!isEditing && leader && participants.length > 0 ? <Text variant="caption" className="text-muted-foreground-32">·</Text> : null}
            {isEditing ? (
              <PeopleField label="Participan" names={participants} placeholder="Elegir participantes" onPress={() => openPicker({ kind: 'participants', blockId: block.id })} />
            ) : participants.length ? (
              <View className="flex-row flex-wrap items-center gap-1.5">
                <Text variant="caption" tone="muted">Participan</Text>
                <PeopleLine names={participants} members={members} />
                <Text variant="caption" weight="medium">{participants.join(', ')}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {(block.subpoints || []).length > 0 || isEditing ? (
        <View className="gap-2 pt-1">
          {(block.subpoints || []).map((point: any, pointIndex: number) => (
            <TopicRow key={point.id} block={block} point={point} pointIndex={pointIndex} ctx={ctx} openPicker={openPicker} />
          ))}
          {isEditing ? (
            <Button variant="ghost" size="xs" className="self-start" onPress={() => planner.handleAddSubpoint(block.id)}><Icon as={Plus} />Agregar tema</Button>
          ) : null}
        </View>
      ) : null}

      <Decisions block={block} />

      {!isEditing ? (
        <View className="mt-1 flex-row items-center border-t border-border-50 pt-2.5">
          <Button variant="ghost" size="xs" className="self-start" onPress={() => planner.handleOpenDecisionCapture(block.id)}><Icon as={Plus} />Nuevo acuerdo</Button>
        </View>
      ) : null}
    </Card>
  );
}

export function PlannerAgendaView({ dockSlot }: { dockSlot?: ReactNode }) {
  const planner = usePlanner();
  const { plannerState: state, sessionState, isEditing, nowTimestamp } = planner;
  const blocks: any[] = state?.blocks || [];
  const status = sessionState?.status || SESSION_STATUS.IDLE;
  const isPaused = status === SESSION_STATUS.PAUSED;
  const isSessionActive = status === SESSION_STATUS.RUNNING || isPaused;
  const activeBlockId = sessionState?.liveActiveBlockId || sessionState?.activeBlockId || (isSessionActive ? blocks[0]?.id : null);
  const blockStatuses = sessionState?.blockStatuses || {};
  const [picker, setPicker] = useState<PickerTarget | null>(null);

  const pickerBlock = picker ? blocks.find(block => block.id === picker.blockId) : null;
  const pickerPoint = picker?.kind === 'presenter' ? (pickerBlock?.subpoints || []).find((point: any) => point.id === picker.pointId) : null;
  const pickerNames = !pickerBlock ? [] : picker?.kind === 'leader'
    ? (pickerBlock.leader ? [pickerBlock.leader] : [])
    : picker?.kind === 'participants'
      ? splitPresenters(pickerBlock.participants || '').map(name => name.replace(/^@/, ''))
      : splitPresenters(pickerPoint?.presenter || '').map(name => name.replace(/^@/, ''));

  const offsets = [0];
  for (const block of blocks) offsets.push(offsets[offsets.length - 1] + (Number(block.durationMinutes) || 15));
  const activeBlockIndex = isSessionActive ? blocks.findIndex(block => block.id === activeBlockId) : -1;

  return (
    <Animated.View entering={viewEnter} className="gap-4 pb-28 pt-2">
      {dockSlot}
      {blocks.length === 0 ? (
        <Card className="items-center gap-2 rounded-2xl border-border p-8">
          <Text weight="semibold" className="text-center">Esta reunión todavía no tiene bloques</Text>
          <Text variant="caption" tone="muted" className="text-center">Agrega al menos un bloque para poder iniciarla.</Text>
          <Button size="sm" className="mt-2" onPress={() => (isEditing ? planner.handleAddBlock() : planner.handleAddFirstBlock())}>
            <Icon as={Plus} />
            Agregar bloque
          </Button>
        </Card>
      ) : (
        <View className="gap-3">
          {blocks.map((block, index) => {
            const blockStart = meetingClockAfter(state, offsets[index]);
            const blockEnd = meetingClockAfter(state, offsets[index + 1]);
            const isLive = isSessionActive && block.id === activeBlockId;
            const completedBlockIds: string[] = sessionState?.completedBlockIds || [];
            const allTopicsDone = (block.subpoints || []).length > 0 && (block.subpoints || []).every((point: any) =>
              sessionState?.pointStatuses?.[point.id] === POINT_STATUS.DONE || sessionState?.pointStatuses?.[point.id] === POINT_STATUS.SKIPPED);
            const isCompleted = !isLive && (completedBlockIds.includes(block.id) || allTopicsDone || (activeBlockIndex >= 0 && index < activeBlockIndex));
            const elapsed = isLive ? getElapsedActiveBlockMs(sessionState, nowTimestamp) : 0;
            const planned = getBlockPlannedMs(block, sessionState);
            const isOvertime = isLive && elapsed > planned;
            const isWarning = isLive && !isOvertime && planned - elapsed <= 5 * 60 * 1000;
            const ctx: BlockContext = {
              index,
              isLast: index === blocks.length - 1,
              isLive,
              isCompleted,
              isSkipped: blockStatuses[block.id] === 'skipped',
              blockStart,
              blockEnd,
              blockColor: isPaused ? 'warning' : isOvertime ? 'danger' : isWarning ? 'warning' : 'accent',
              progressPercent: planned > 0 ? Math.min(100, (elapsed / planned) * 100) : 0,
            };
            if (isBreakBlock(block)) return <BreakRow key={block.id} block={block} ctx={ctx} />;
            if (isEditing) return <BlockCard key={block.id} block={block} ctx={ctx} openPicker={setPicker} />;
            return (
              <View key={block.id} className="flex-row items-stretch gap-2.5">
                <Timeline block={block} ctx={ctx} isPaused={isPaused} />
                <View className="min-w-0 flex-1">
                  <BlockCard block={block} ctx={ctx} openPicker={setPicker} />
                </View>
              </View>
            );
          })}
          {isEditing ? (
            <View className="mt-3 gap-2.5">
              <Button variant="outline" onPress={planner.handleAddBlock}><Icon as={Plus} />Agregar bloque</Button>
              <Button variant="outline" onPress={planner.handleAddBreak}><Icon as={Coffee} />Agregar descanso</Button>
            </View>
          ) : null}
        </View>
      )}

      <PeoplePicker
        open={Boolean(picker && pickerBlock && (picker.kind !== 'presenter' || pickerPoint))}
        onOpenChange={open => !open && setPicker(null)}
        title={picker?.kind === 'leader' ? 'Facilita' : picker?.kind === 'participants' ? 'Participan' : 'Responsable'}
        singleSelect={picker?.kind === 'leader'}
        hideRoles={picker?.kind === 'leader'}
        placeholder={picker?.kind === 'leader' ? 'Buscar persona…' : undefined}
        selectedKeys={picker?.kind === 'leader' ? new Set(pickerNames) : selectionKeys(pickerNames)}
        clearLabel="Quitar a quien facilita"
        onClear={picker?.kind === 'leader' && pickerNames.length ? () => picker && planner.handleUpdateBlock(picker.blockId, { leader: '' }) : undefined}
        onSelectionChange={keys => {
          if (!picker) return;
          if (picker.kind === 'leader') {
            planner.handleUpdateBlock(picker.blockId, { leader: keys[0] ? keys[0].replace(/^@/, '') : '' });
            return;
          }
          const names = namesFromKeys(keys).join(', ');
          if (picker.kind === 'participants') planner.handleUpdateBlock(picker.blockId, { participants: names });
          else planner.handleUpdateSubpoint(picker.blockId, picker.pointId, { presenter: names });
        }}
      />
    </Animated.View>
  );
}
