import { civilMeetingTime } from '@bardo/shared/../../src/meeting-time.js';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, useWindowDimensions, View } from 'react-native';

import type { CalendarMeeting } from '../calendar';
import type { CalendarDraft } from './calendar-sheet';
import { useTokens } from '@/theme/theme';
import { Button, GroupHeading, Text } from '@/ui';
import { eventStatusLabel, formatMeetingDateLong, resolveMeetingTime } from '../shared';

const HALF_HOUR = 30 * 60_000;
const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

type Props = {
  days: string[];
  selected: string;
  zone: string;
  meetings: CalendarMeeting[];
  select: (date: string) => void;
  edit: (draft: Omit<CalendarDraft, 'key'>) => void;
};

// En Santiago el día del cambio puede comenzar a la 01:00. En el cambio
// inverso, resolveMeetingTime elige la primera de dos medianoches.
function dayStart(date: string, zone: string) {
  const midnight = resolveMeetingTime(date, '00:00', zone).scheduledAt;
  if (midnight) return Date.parse(midnight);
  // Primera hora civil existente, incluso si el salto es de media hora.
  let lo = Date.parse(date + 'T00:00Z') / 60_000 - 1440;
  let hi = lo + 2880;
  while (hi - lo > 1) {
    const minute = Math.floor((lo + hi) / 2);
    if (civilMeetingTime(minute * 60_000, zone).date < date) lo = minute;
    else hi = minute;
  }
  return hi * 60_000;
}

function daySlots(date: string, zone: string) {
  const tomorrow = new Date(date + 'T00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const start = dayStart(date, zone);
  const end = dayStart(tomorrow.toISOString().slice(0, 10), zone);
  const slots = [];
  const seen = new Map<string, number>();
  for (let instant = start; instant < end; instant += HALF_HOUR) {
    const { startTime } = civilMeetingTime(instant, zone);
    const previous = seen.get(startTime);
    if (previous != null) slots[previous].occurrence = 1;
    seen.set(startTime, slots.length);
    slots.push({ instant, startTime, occurrence: previous == null ? 0 : 2 });
  }
  return { start, end, slots };
}

type Block = { meeting: CalendarMeeting; start: number; end: number; lane: number; lanes: number };

// Cada grupo ocupa el ancho disponible. Dos reuniones contiguas pueden
// compartir columna. Reservamos al menos una zona táctil para las más cortas.
function layout(meetings: CalendarMeeting[], start: number, end: number) {
  const blocks: Block[] = [];
  const occupied: number[] = [];
  let group = 0;
  const finishGroup = () => {
    for (let i = group; i < blocks.length; i++) blocks[i].lanes = occupied.length;
    group = blocks.length;
    occupied.length = 0;
  };
  const spans = meetings.map(meeting => ({
    meeting, start: Math.max(start, Date.parse(meeting.start)), end: Math.min(end, Date.parse(meeting.end)),
  })).filter(span => span.start < span.end).sort((a, b) => a.start - b.start || b.end - a.end);
  for (const span of spans) {
    if (occupied.every(until => until <= span.start)) finishGroup();
    const free = occupied.findIndex(until => until <= span.start);
    const lane = free < 0 ? occupied.length : free;
    occupied[lane] = Math.max(span.end, span.start + HALF_HOUR);
    blocks.push({ ...span, lane, lanes: 1 });
  }
  finishGroup();
  return blocks;
}

function useCurrentMinute() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const watch = (active: boolean) => {
      clearInterval(timer);
      if (!active) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 60_000);
    };
    watch(AppState.currentState === 'active');
    const sub = AppState.addEventListener('change', state => watch(state === 'active'));
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  return now;
}

export function CalendarTimeGrid({ days, selected, zone, meetings, select, edit }: Props) {
  const colors = useTokens();
  const [fullDay, setFullDay] = useState(false);
  const { start, end, slots } = useMemo(() => daySlots(selected, zone), [selected, zone]);
  const blocks = useMemo(() => layout(meetings, start, end), [meetings, start, end]);
  const now = useCurrentMinute();
  const today = civilMeetingTime(now, zone).date;
  const { fontScale } = useWindowDimensions();
  const slotHeight = Math.ceil(48 * Math.min(1.8, Math.max(1, fontScale)));
  const dateLabel = formatMeetingDateLong(selected);
  const busyDays = useMemo(() => {
    const busy = new Set<string>();
    for (const meeting of meetings) {
      const last = civilMeetingTime(Date.parse(meeting.end) - 1, zone).date;
      for (const day of days) if (day >= meeting.date && day <= last) busy.add(day);
    }
    return busy;
  }, [days, meetings, zone]);

  // El padre ya desplaza la pantalla. Se pliegan solo las horas vacías
  // antes y después de la jornada, sin ocultar ninguna cita.
  const earliest = blocks[0]?.start ?? end;
  const latest = blocks.reduce((last, block) => Math.max(last, block.end), start);
  const compact = slots.filter(slot =>
    (slot.startTime >= '08:00' || slot.instant + HALF_HOUR > earliest)
    && (slot.startTime < '18:00' || slot.instant < latest));
  const visible = fullDay ? slots : compact;
  const from = visible[0]?.instant ?? start;
  const until = from + visible.length * HALF_HOUR;

  return <View className="gap-3">
    {days.length > 1 && <View className="flex-row">
      {days.map(day => {
        const active = selected === day;
        const busy = busyDays.has(day);
        return <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: active }}
          accessibilityLabel={formatMeetingDateLong(day)} accessibilityValue={{ text: busy ? 'Con reuniones' : 'Sin reuniones' }}
          onPress={() => select(day)} className="flex-1 items-center gap-1 rounded-xl py-1 active:bg-muted">
          <Text variant="caption" numberOfLines={1} maxFontSizeMultiplier={1.2} tone="muted">
            {WEEKDAYS[new Date(day + 'T00:00Z').getUTCDay()]}
          </Text>
          <View className="size-8 items-center justify-center rounded-full"
            style={{ backgroundColor: active ? colors.primary : undefined, borderColor: colors.primary, borderWidth: today === day ? 1 : 0 }}>
            <Text weight="semibold" maxFontSizeMultiplier={1.3} style={{ color: active ? colors.primaryForeground : colors.foreground }}>
              {Number(day.slice(-2))}
            </Text>
          </View>
          <View className="size-1 rounded-full bg-primary" style={{ opacity: busy ? 1 : 0 }} />
        </Pressable>;
      })}
    </View>}
    <View className="flex-row flex-wrap items-center justify-between gap-1">
      <GroupHeading title={today === selected ? 'Hoy' : dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1)} count={blocks.length} />
      {compact.length < slots.length && <Button variant="link" size="xs" onPress={() => setFullDay(!fullDay)}>
        {fullDay ? 'Plegar horas vacías' : 'Ver día completo'}
      </Button>}
    </View>
    <View className="flex-row">
      <View className="w-16">
        {visible.map(slot => <Text key={slot.instant} variant="caption" tone="muted" maxFontSizeMultiplier={1.2}
          style={{ height: slotHeight, fontVariant: ['tabular-nums'] }}>
          {slot.startTime}{slot.occurrence ? ' · ' + slot.occurrence : ''}
        </Text>)}
      </View>
      <View className="flex-1">
        {visible.map(({ instant, startTime, occurrence }) => <Pressable key={instant} accessibilityRole="button"
          accessibilityLabel={`Programar el ${dateLabel} a las ${startTime}${occurrence ? ', opción ' + occurrence : ''}`}
          onPress={() => edit({ date: selected, startTime, preferred: new Date(instant).toISOString() })}
          className="border-t border-border active:bg-primary-14"
          style={{ height: slotHeight, borderTopColor: startTime.endsWith(':00') ? colors.border : colors.foreground5 }} />)}
        {blocks.map(({ meeting, start: begins, end: finishes, lane, lanes }) => {
          const height = Math.max(slotHeight - 4, (finishes - begins) / HALF_HOUR * slotHeight - 4);
          const top = Math.min((begins - from) / HALF_HOUR * slotHeight, visible.length * slotHeight - height - 2);
          const editable = meeting.status === 'scheduled';
          return <View key={meeting.id} className="absolute px-0.5"
            style={{ top: top + 2, height, left: `${lane * 100 / lanes}%`, width: `${100 / lanes}%` }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${meeting.title}, ${meeting.label}, ${eventStatusLabel(meeting.status)}`}
              accessibilityHint={editable ? 'Editar el horario o la duración' : 'Ver reunión'}
              onPress={() => edit({ meeting, date: meeting.date, startTime: meeting.startTime, preferred: meeting.start })}
              className="flex-1 justify-center overflow-hidden rounded-lg border-l-2 border-primary bg-card active:opacity-80">
              <View className="flex-1 justify-center px-2" style={{ backgroundColor: editable ? colors.primary14 : colors.foreground5 }}>
                <Text weight="semibold" numberOfLines={height >= 80 ? 2 : 1}>{meeting.title}</Text>
                <Text variant="caption" tone="muted" numberOfLines={1}>{meeting.label}</Text>
              </View>
            </Pressable>
          </View>;
        })}
        {now >= from && now < until && <View pointerEvents="none" className="absolute inset-x-0 h-px bg-primary"
          style={{ top: (now - from) / HALF_HOUR * slotHeight }}>
          <View className="-mt-1 size-2 rounded-full bg-primary" />
        </View>}
      </View>
    </View>
  </View>;
}
