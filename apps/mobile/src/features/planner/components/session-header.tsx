// Cabecera de una reunión (PlannerSessionHeader): título y objetivo, acciones
// (copiar anuncio, editar, menú «Reunión»), modo edición con fecha/hora/
// término/zona/facilitan/participan, y modo lectura. En iPhone la acción
// principal (Iniciar/Listo/Reanudar/Ver resumen) es el botón flotante, como en
// la web en pantallas chicas. EQUIPO: planner.
import { Calendar as CalendarIcon, Copy, Pencil } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Calendar, FieldTrigger, Icon, IconButton, DropdownMenu, MenuIcon, SearchField, TitleInput, Textarea, Select, SheetDialog, SheetScrollView, Text, TimePicker, cn, toast, type MenuItem } from '@/ui';
import { SUGGESTED_TIME_ZONES, describeTimeZone, deviceTimeZone, listTimeZones } from '@/shell';

import { usePlanner } from '../planner-context';
import { getAllDiscordEntities, parseMentions, splitPeople } from '../people';
import {
  MEETING_COPY,
  SESSION_STATUS,
  displayMeetingTime,
  durationUntil,
  formatMeetingDuration,
  getPlannedSchedule,
  resolveMeetingTime,
} from '../shared';
import { MemberAvatar } from './member-avatar';
import { MultiPersonPicker, PlannerMemberPicker } from '@/shell/people';
import { normalizeSearchText } from '../history';

export function formatTimeDisplay(time = '10:00') {
  const [h = 10, m = 0] = String(time).split(':').map(Number);
  const period = h >= 12 ? 'p.m.' : 'a.m.';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hour12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatHeaderDate(isoDate?: string) {
  if (!isoDate) return 'Fecha por definir';
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Intl.DateTimeFormat('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d));
  } catch {
    return isoDate;
  }
}

export function isoToDate(iso?: string) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 12) : new Date();
}

export function dateToIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function timeToDate(time?: string) {
  const [h = 10, m = 0] = String(time || '10:00').split(':').map(Number);
  const value = new Date();
  value.setHours(h, m, 0, 0);
  return value;
}

export function dateToTime(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function TimeZoneSheet({ open, onOpenChange, value, at, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; value?: string; at?: Date; onPick: (zone: string) => void }) {
  const [search, setSearch] = useState('');
  const zones = useMemo(() => listTimeZones(), []);
  const suggested = useMemo(
    () => [...new Set([value, deviceTimeZone(), ...SUGGESTED_TIME_ZONES].filter((zone): zone is string => Boolean(zone) && zones.includes(zone as string)))],
    [zones, value],
  );
  const query = normalizeSearchText(search);
  const filter = (zone: string) => !query || normalizeSearchText(`${zone} ${describeTimeZone(zone, at)}`).includes(query);
  const sections = [
    { heading: 'Sugeridas', zones: suggested.filter(filter) },
    { heading: 'Todas', zones: zones.filter(zone => !suggested.includes(zone)).filter(filter) },
  ];
  const close = () => {
    setSearch('');
    onOpenChange(false);
  };
  return (
    <SheetDialog open={open} onOpenChange={next => (next ? onOpenChange(true) : close())} title="Zona de la reunión">
      <View className="px-5 pb-2">
        <SearchField value={search} onChangeText={setSearch} placeholder="Buscar ciudad o región…" accessibilityLabel="Buscar ciudad o región…" />
      </View>
      <SheetScrollView freezeHeight={Boolean(search)} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 20 }}>
        {sections.every(section => !section.zones.length) ? <Text tone="muted" className="px-3 py-6 text-center">No encontramos esa zona horaria.</Text> : null}
        {sections.map(section => (section.zones.length ? (
          <View key={section.heading} className="mt-2">
            <Text variant="caption" weight="medium" tone="muted" className="px-3 pb-1">{section.heading}</Text>
            {section.zones.map(zone => (
              <Pressable
                key={zone}
                accessibilityRole="button"
                accessibilityState={{ selected: zone === value }}
                onPress={() => {
                  onPick(zone);
                  close();
                }}
                className={cn('min-h-11 justify-center rounded-xl px-3 py-2 active:bg-muted', zone === value && 'bg-muted-50')}
              >
                <Text numberOfLines={1}>{describeTimeZone(zone, at)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null))}
      </SheetScrollView>
    </SheetDialog>
  );
}

/** Botón que abre un selector de personas (Facilitan / Participan). */
function PeopleTrigger({ names, placeholder, label, onPress, roles }: { names: string[]; placeholder: string; label: string; onPress: () => void; roles?: Set<string> }) {
  return (
    <FieldTrigger
      label={`${label}: ${names.length ? names.map(name => name.replace(/^[@#]/, '')).join(', ') : placeholder}`}
      onPress={onPress}
    >
      {names.length ? (
        <>
          <View className="flex-row items-center">
            {names.slice(0, 3).map((name, index) => (
              <MemberAvatar key={name} name={name.replace(/^[@#]/, '')} role={roles?.has(name.toLowerCase())} stacked index={index} />
            ))}
          </View>
          <Text className="min-w-0 flex-1 text-15" weight="medium" numberOfLines={2}>{names.slice(0, 3).map(name => name.replace(/^[@#]/, '')).join(', ')}</Text>
          {names.length > 3 ? <Text variant="caption" tone="muted">+{names.length - 3}</Text> : null}
        </>
      ) : (
        <Text tone="muted" className="flex-1 text-15">{placeholder}</Text>
      )}
    </FieldTrigger>
  );
}

function FieldLabel({ children }: { children: string }) {
  return <Text variant="caption" weight="medium" tone="muted" className="mb-1">{children}</Text>;
}

export function PlannerSessionHeader() {
  const planner = usePlanner();
  const { plannerState: state, sessionState, isEditing } = planner;
  const { title = 'Reunión sin título', description = '', date = '', startTime = '17:45', blocks = [], host = '', mentions = '' } = state || {};
  const status = sessionState?.status || SESSION_STATUS.IDLE;
  const schedule = getPlannedSchedule(state || {}, sessionState);
  const timeZone: string | undefined = state?.timeZone;
  const repeated = useMemo(
    () => (isEditing && timeZone ? resolveMeetingTime(date, startTime, timeZone).instants || [] : []),
    [date, isEditing, startTime, timeZone],
  );
  const isRunning = status === SESSION_STATUS.RUNNING;
  const isPaused = status === SESSION_STATUS.PAUSED;
  const isInterrupted = status === SESSION_STATUS.INTERRUPTED;
  const isCompleted = status === SESSION_STATUS.COMPLETED;
  const isIdleView = !isEditing && !isRunning && !isPaused && !isCompleted && !isInterrupted;
  const estimatedEnd = isRunning || isPaused ? schedule.estimatedEnd : schedule.plannedEnd;
  const hosts = splitPeople(host);
  const participants = parseMentions(mentions);
  const hasBlocks = (blocks || []).length > 0;
  const [picker, setPicker] = useState<null | 'zone'>(null);
  const { roles } = getAllDiscordEntities();
  const roleTags = new Set(roles.map(role => role.tag.toLowerCase()));
  const update = planner.handleUpdateHeaderField;

  const menu: MenuItem[] = [
    {
      type: 'section',
      title: 'Reunión',
      items: [
        ...(isInterrupted ? [{ label: 'Ver resumen', icon: 'doc.text' as const, onSelect: () => planner.handleTabChange('recap') }] : []),
        ...(!isIdleView && !isEditing && !isRunning && !isPaused ? [{ label: 'Editar reunión', icon: 'pencil' as const, onSelect: () => void planner.handleToggleEditMode() }] : []),
        ...(!isIdleView ? [{ label: 'Copiar anuncio', icon: 'doc.on.doc' as const, onSelect: () => void planner.handleCopyAnnouncement() }] : []),
        { label: 'Compartir agenda en el canal', icon: 'paperplane', onSelect: () => void planner.handleShareMeeting() },
        { label: 'Compartir enlace', icon: 'link', onSelect: () => void planner.handleShareMeetingLink() },
        { label: 'Guardar agenda en Documentos', icon: 'doc.text', onSelect: () => void planner.handleSaveMeetingDoc('agenda') },
      ],
    },
    { type: 'separator' },
    {
      type: 'section',
      items: [
        { label: 'Nueva reunión', icon: 'plus', onSelect: () => void planner.handleCleanSession() },
        { label: 'Archivar reunión', icon: 'archivebox', onSelect: () => planner.handleDeleteSessionPrompt(state, 'archive') },
      ],
    },
  ];

  return (
    <View accessibilityRole="header" className="gap-3 pb-2">
      <View className="flex-row items-start gap-2">
        <View className="min-w-0 flex-1 gap-2">
          {isEditing ? (
            <>
              <TitleInput
                value={title}
                onChangeText={value => update('title', value)}
                placeholder="Nombre de la reunión"
                accessibilityLabel="Nombre de la reunión"
              />
              <Textarea
                value={description}
                onChangeText={value => update('description', value)}
                placeholder="Agrega el objetivo o el contexto de la reunión…"
                accessibilityLabel="Objetivo de la reunión"
              />
            </>
          ) : (
            <>
              <Text heading weight="bold" style={{ fontSize: 22, lineHeight: 28 }}>{title}</Text>
              {description ? <Text tone="muted">{description}</Text> : null}
            </>
          )}
        </View>
        <View className="flex-row items-center">
          {isIdleView ? (
            <>
              <IconButton label="Copiar anuncio" onPress={() => void planner.handleCopyAnnouncement()}><Icon as={Copy} /></IconButton>
              <IconButton label="Editar reunión" onPress={() => void planner.handleToggleEditMode()}><Icon as={Pencil} /></IconButton>
            </>
          ) : null}
          <DropdownMenu
            accessibilityLabel="Más opciones de la reunión"
            trigger={<MenuIcon />}
            items={menu}
          />
        </View>
      </View>

      {isEditing ? (
        <View className="gap-3">
          <View className="flex-row flex-wrap gap-x-4 gap-y-3">
            <View>
              <FieldLabel>Fecha</FieldLabel>
              <Calendar variant="compact" title="Fecha" value={isoToDate(date)} onChange={value => update('date', dateToIso(value))} />
            </View>
            <View>
              <FieldLabel>Hora de inicio</FieldLabel>
              <TimePicker title="Hora de inicio" value={timeToDate(startTime || '10:00')} onChange={value => update('startTime', dateToTime(value))} />
            </View>
            <View>
              <FieldLabel>Término</FieldLabel>
              <TimePicker
                title="Término"
                value={timeToDate(schedule.plannedEnd)}
                onChange={value => {
                  const minutes = durationUntil(startTime, dateToTime(value), state);
                  if (minutes == null) {
                    toast('El término debe ser después de la hora de inicio. Revisa si elegiste a.m. o p.m.');
                    return;
                  }
                  update('targetDuration', minutes);
                }}
              />
            </View>
            <View>
              <FieldLabel>Duración</FieldLabel>
              <View className="h-11 justify-center">
                <Text weight="medium">{formatMeetingDuration(schedule.plannedMinutes)}</Text>
              </View>
            </View>
          </View>

          <View className="gap-1">
            <FieldLabel>Zona de la reunión</FieldLabel>
            <FieldTrigger
              label={`Zona de la reunión: ${timeZone ? describeTimeZone(timeZone, state?.scheduledAt ? new Date(state.scheduledAt) : undefined) : 'Confirmar zona…'}`}
              onPress={() => setPicker('zone')}
            >
              <Text className="shrink text-15" weight="medium" tone={timeZone ? 'default' : 'muted'} numberOfLines={2}>
                {timeZone ? describeTimeZone(timeZone, state?.scheduledAt ? new Date(state.scheduledAt) : undefined) : 'Confirmar zona…'}
              </Text>
            </FieldTrigger>
            {timeZone ? <Text variant="caption" tone="muted">{displayMeetingTime(state)}</Text> : null}
            {repeated.length > 1 ? (
              <View className="gap-1">
                <Text variant="caption" tone="muted">Esta hora se repite.</Text>
                <Select
                  variant="segmented"
                  accessibilityLabel="Esta hora se repite."
                  value={state.scheduledAt}
                  onValueChange={value => update('scheduledAt', value)}
                  options={repeated.map((instant, index) => ({
                    value: instant,
                    label: `${index === 0 ? 'Primera' : 'Segunda'} · ${describeTimeZone(timeZone as string, new Date(instant))}`,
                  }))}
                />
              </View>
            ) : null}
          </View>

          {schedule.targetMinutes > 0 && (schedule.freeMinutes > 0 || schedule.overMinutes > 0) ? (
            <Text accessibilityLiveRegion="polite" variant="caption" tone={schedule.overMinutes > 0 ? 'inherit' : 'muted'} className={schedule.overMinutes > 0 ? 'text-warning' : undefined}>
              {schedule.overMinutes > 0
                ? `Los bloques se pasan ${formatMeetingDuration(schedule.overMinutes)} de lo reservado: la reunión terminaría a las ${formatTimeDisplay(schedule.plannedEnd)}.`
                : `Bloques: ${formatMeetingDuration(schedule.blocksMinutes)} de ${formatMeetingDuration(schedule.targetMinutes)} · quedan ${formatMeetingDuration(schedule.freeMinutes)} libres`}
            </Text>
          ) : null}

          <View>
            <FieldLabel>Facilitan</FieldLabel>
            <MultiPersonPicker
              title="Facilitan"
              value={host}
              onChange={value => update('host', value)}
              renderTrigger={({ onPress }) => <PeopleTrigger names={hosts} placeholder="Elegir personas" label="Facilitan" onPress={onPress} />}
            />
          </View>
          <View>
            <FieldLabel>Participan</FieldLabel>
            <PlannerMemberPicker title="Participan" placeholder="Buscar personas o roles" value={mentions} onChange={value => update('mentions', value)} />
          </View>
        </View>
      ) : (
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1.5">
          <View className="flex-row items-center gap-1">
            <Icon as={CalendarIcon} size={14} color="mutedForeground" />
            <Text variant="small" weight="medium">{formatHeaderDate(date)}</Text>
          </View>
          <Text variant="small" tone="muted">{displayMeetingTime(state, { endTime: estimatedEnd })} · {formatMeetingDuration(schedule.plannedMinutes)}</Text>
          {hosts.length > 0 ? (
            <View className="flex-row items-center gap-1.5">
              <Text variant="small" tone="muted">{hosts.length > 1 ? 'Facilitan:' : 'Facilita:'}</Text>
              <View className="flex-row items-center">
                {hosts.slice(0, 3).map((name, index) => <MemberAvatar key={name} name={name} stacked index={index} />)}
              </View>
              <Text variant="small" weight="medium" numberOfLines={1}>{hosts.join(', ')}</Text>
            </View>
          ) : null}
          {participants.length > 0 ? (
            <View className="flex-row items-center gap-1">
              <View className="flex-row items-center">
                {participants.slice(0, 5).map((tag, index) => (
                  <MemberAvatar key={`${tag}-${index}`} name={tag.replace(/^[@#]/, '')} role={roleTags.has(tag.toLowerCase())} stacked index={index} />
                ))}
              </View>
              {participants.length > 5 ? <Text variant="caption" tone="muted">+{participants.length - 5}</Text> : null}
            </View>
          ) : null}
        </View>
      )}

      {!isEditing && !hasBlocks && isIdleView ? (
        <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">{MEETING_COPY.needsBlock} para poder iniciar la reunión.</Text>
      ) : null}

      <TimeZoneSheet
        open={picker === 'zone'}
        onOpenChange={open => setPicker(open ? 'zone' : null)}
        value={timeZone}
        at={state?.scheduledAt ? new Date(state.scheduledAt) : undefined}
        onPick={zone => update('timeZone', zone)}
      />
    </View>
  );
}
