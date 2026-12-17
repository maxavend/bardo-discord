// Misma reserva que CalendarMeetingDialog de la web. El calendario puede mostrar
// una zona distinta a la original de la reunión, incluso durante el cambio de hora.
import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { CalendarDays, ChevronDown, ChevronUp, Globe, Share } from 'lucide-react-native';

import { civilMeetingTime } from '@bardo/shared/../../src/meeting-time.js';
import { availableSlots, overlappingMeetings } from '@bardo/shared/planner/calendar-model.js';
import { DEFAULT_EMPTY_SESSION, nextHalfHourSlot } from '@bardo/shared/planner/planner-store.js';
import { Button, Calendar, Icon, Input, Select, SheetDialog, SheetScrollView, Text, TimePicker, toast } from '@/ui';

import { type CalendarMeeting, type CalendarRow, useCalendarMeetings } from '../calendar';
import { usePlanner } from '../planner-context';
import {
  describeSyncError, describeTimeZone, eventStatusLabel, formatMeetingDateLong, formatMeetingDuration,
  getPlannedSchedule, resolveMeetingTime,
} from '../shared';
import { dateToIso, dateToTime, isoToDate, timeToDate } from './session-header';

export type CalendarDraft = {
  meeting?: CalendarMeeting;
  date: string;
  startTime?: string;
  duration?: number;
  preferred?: string;
  key: string;
};

interface CalendarSheetProps {
  draft: CalendarDraft;
  zone: string;
  close: () => void;
  open: (row: CalendarRow) => void;
  saved: (day: string) => void;
  refresh: () => void;
  share: (meeting: CalendarMeeting) => void;
}

const presets = ['15', '30', '45', '60'];
const dayMs = 86_400_000;

export function CalendarSheet({ draft, zone, close, open, saved, refresh, share }: CalendarSheetProps) {
  const { saveCalendarMeeting } = usePlanner();
  const { meeting } = draft;
  const editable = !meeting || meeting.status === 'scheduled';
  const [title, setTitle] = useState<string>(meeting?.title ?? '');
  const [date, setDate] = useState(draft.date);
  const [time, setTime] = useState(() => {
    if (draft.startTime) return draft.startTime;
    const next = nextHalfHourSlot(new Date(), zone);
    return next.date === draft.date ? next.startTime : '10:00';
  });
  const [preferred, setPreferred] = useState<string | undefined>(draft.preferred ?? meeting?.start);
  const [duration, setDuration] = useState(String(draft.duration ?? meeting?.row.targetDuration ?? 60));
  const [showSlots, setShowSlots] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const minutes = Number(duration);
  const validDuration = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
  const blocks = meeting?.row.blocksMinutes ?? getPlannedSchedule(meeting?.row ?? DEFAULT_EMPTY_SESSION).blocksMinutes;
  const length = Math.max(minutes, blocks);
  const resolved = useMemo(() => resolveMeetingTime(date, time, zone), [date, time, zone]);
  const instant = preferred && resolved.instants?.includes(preferred) ? preferred : resolved.scheduledAt;
  const finish = validDuration && instant ? civilMeetingTime(Date.parse(instant) + length * 60000, zone) : null;

  // Una reserva puede salirse del período visible o atravesar medianoche.
  const day = Date.parse(date + 'T00:00:00Z');
  const checkDay = editable && Number.isFinite(day);
  const { meetings, busy, error: loadError, refresh: retry } = useCalendarMeetings(
    checkDay ? new Date(day - dayMs).toISOString() : '',
    checkDay ? new Date(day + 3 * dayMs).toISOString() : '',
    zone,
  );
  const conflicts: { title: string; label: string }[] = validDuration && instant ? overlappingMeetings(meetings, meeting?.id, instant, length) : [];
  const expanded = showSlots ?? conflicts.length > 0;
  const slots = useMemo(() => expanded && validDuration && checkDay && !busy && !loadError
    ? availableSlots(meetings, meeting?.id, date, zone, length) : [],
  [expanded, validDuration, checkDay, busy, loadError, meetings, meeting?.id, date, zone, length]);
  const disabled = !editable || !title.trim() || !validDuration || !instant || saving || busy || Boolean(loadError) || stale;

  async function submit() {
    if (disabled || !instant || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      await saveCalendarMeeting(meeting ?? null, {
        date, startTime: time, timeZone: zone, scheduledAt: instant,
        title: title.trim(), targetDuration: minutes,
      }, draft.key);
      saved(date);
      toast.success(meeting ? 'Reunión actualizada' : 'Reunión programada');
    } catch (failure) {
      const status = (failure as { status?: number } | null)?.status;
      if (status === 404 || status === 409) {
        setStale(true);
        setError('La reunión cambió o dejó de estar disponible. Cierra esta ventana y vuelve a revisarla.');
        refresh();
      } else {
        setError(status === undefined && failure instanceof Error && !(failure instanceof TypeError)
          ? failure.message : describeSyncError(failure, { retrying: false }));
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <SheetDialog
      open dismissible={!saving}
      onOpenChange={next => { if (!next && !saving) close(); }}
      title={editable ? (meeting ? 'Editar reunión' : 'Programar reunión') : meeting.title}
    >
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 16 }}>
        <View className="flex-row items-center gap-2">
          <Icon as={Globe} size={16} color="mutedForeground" />
          <Text variant="small" tone="muted">{describeTimeZone(zone, instant ? new Date(instant) : undefined)}</Text>
        </View>
        {editable ? (
          <View className="gap-4" pointerEvents={saving || stale ? 'none' : 'auto'}>
            <View className="gap-2">
              <Text variant="label">Título</Text>
              <Input accessibilityLabel="Título" placeholder="Nombre de la reunión" maxLength={200} editable={!saving && !stale}
                value={title} onChangeText={setTitle} invalid={Boolean(title && !title.trim())} returnKeyType="done" />
              {title && !title.trim() ? <Text tone="destructive">Escribe un título que incluya algo más que espacios.</Text> : null}
            </View>
            <View className="flex-row flex-wrap gap-4">
              <View className="gap-1">
                <Text variant="label">Fecha</Text>
                <Calendar variant="compact" title="Fecha" value={isoToDate(date)} onChange={value => setDate(dateToIso(value))} />
              </View>
              <View className="gap-1">
                <Text variant="label">Hora de inicio</Text>
                <TimePicker title="Hora de inicio" value={timeToDate(time)} onChange={value => setTime(dateToTime(value))} />
              </View>
            </View>
            {resolved.error ? <Text accessibilityRole="alert" tone="destructive">{resolved.error}</Text> : null}
            {resolved.instants && resolved.instants.length > 1 ? (
              <View className="gap-1">
                <Text variant="label">Esta hora se repite</Text>
                <Select accessibilityLabel="Ocurrencia de la hora repetida" value={instant ?? null}
                  onValueChange={setPreferred} disabled={saving || stale}
                  options={resolved.instants.map((value, index) => ({
                    value, label: (index ? 'Segunda' : 'Primera') + ' · ' + describeTimeZone(zone, new Date(value)),
                  }))} />
              </View>
            ) : null}
            <View className="gap-2">
              <Text variant="label">Duración en minutos</Text>
              <View className="flex-row flex-wrap items-center gap-2">
                <Input accessibilityLabel="Duración en minutos" inputMode="numeric" maxLength={4}
                  className="w-20" value={duration} onChangeText={setDuration} invalid={!validDuration} editable={!saving && !stale} />
                <View className="grow basis-52 flex-row gap-1">
                  {presets.map(preset => (
                    <Button key={preset} variant={duration === preset ? 'default' : 'secondary'} size="xs" className="flex-1"
                      accessibilityLabel={preset + ' minutos'} accessibilityState={{ selected: duration === preset }}
                      onPress={() => setDuration(preset)}>{preset}</Button>
                  ))}
                </View>
              </View>
              {!validDuration ? <Text tone="destructive">Usa una duración de 1 a 1440 minutos.</Text> : null}
              {finish ? <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
                {blocks > minutes ? 'La agenda ocupa ' + formatMeetingDuration(blocks) + '. ' : ''}
                Termina a las {finish.startTime}{finish.date !== date ? ' del ' + formatMeetingDateLong(finish.date) : ''}.
              </Text> : null}
            </View>
            {busy ? (
              <View className="min-h-11 justify-center">
                <Text tone="muted" accessibilityLiveRegion="polite">Comprobando horarios…</Text>
              </View>
            ) : loadError ? (
              <View className="gap-2">
                <Text tone="destructive" accessibilityRole="alert">{loadError}</Text>
                <Button variant="secondary" onPress={retry}>Reintentar</Button>
              </View>
            ) : (
              <View className="gap-2">
                {conflicts.length ? <Text accessibilityLiveRegion="polite">
                  Coincide con {conflicts.map(item => '«' + item.title + '» (' + item.label + ')').join(', ')}. Puedes guardar igualmente.
                </Text> : null}
                <Button variant="secondary" accessibilityState={{ expanded }} disabled={!validDuration}
                  onPress={() => setShowSlots(!expanded)}>
                  Buscar horario libre en el canal<Icon as={expanded ? ChevronUp : ChevronDown} />
                </Button>
                {expanded && validDuration ? (
                  <>
                    <Text variant="small" tone="muted">De 09:00 a 18:00, según las reuniones del canal con zona confirmada.</Text>
                    {slots.length ? (
                      <View className="flex-row flex-wrap gap-2">
                        {slots.map(slot => (
                          <Button key={slot} variant={time === slot ? 'default' : 'outline'} size="sm"
                            accessibilityState={{ selected: time === slot }}
                            onPress={() => { setShowSlots(true); setTime(slot); }}>{slot}</Button>
                        ))}
                      </View>
                    ) : <Text tone="muted">No hay horarios disponibles. Prueba otra fecha o duración.</Text>}
                  </>
                ) : null}
              </View>
            )}
          </View>
        ) : (
          <Text>{eventStatusLabel(meeting.status)} · {formatMeetingDateLong(meeting.date)} · {meeting.label}</Text>
        )}
        {error ? <Text accessibilityRole="alert" tone="destructive">{error}</Text> : null}
        {meeting ? (
          <View className="flex-row flex-wrap gap-2">
            <Button variant="secondary" disabled={saving || stale} onPress={() => open(meeting.row)}>
              <Icon as={CalendarDays} />Abrir agenda
            </Button>
            <Button variant="ghost" disabled={saving || stale} onPress={() => share(meeting)}>
              <Icon as={Share} />Compartir .ics
            </Button>
          </View>
        ) : null}
        {editable ? (
          <Button disabled={disabled} loading={saving} onPress={() => void submit()}>
            {saving ? 'Guardando…' : meeting ? 'Guardar cambios' : 'Programar'}
          </Button>
        ) : null}
      </SheetScrollView>
    </SheetDialog>
  );
}
