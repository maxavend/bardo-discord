import { availableSlots, compactMonthTitle } from '@bardo/shared/planner/calendar-model.js';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { CalendarDays, ChevronLeft, ChevronRight, Globe, Plus } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { currentTimeZone, describeTimeZone, deviceTimeZone, todayIso } from '@/shell/time-zones';
import { useTokens } from '@/theme/theme';
import { Button, IconButton, Icon, LibraryPanel, ListItem, ListSkeleton, Select, Text } from '@/ui';
import { useCalendarMeetings } from '../calendar';
import { calendarRange, groupCalendarDays, periodDays, stepPeriod, type Period } from '../calendar-days';
import { agendaHref } from '../planner-context';
import { shareCalendarMeeting } from '../share-calendar';
import { eventStatusLabel, formatMeetingDateLong, formatMeetingDuration } from '../shared';
import { CalendarSheet, type CalendarDraft } from './calendar-sheet';
import { CalendarTimeGrid } from './calendar-time-grid';

const monthTitle = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const periods = [{ value: 'month', label: 'Mes' }, { value: 'week', label: 'Semana' }, { value: 'day', label: 'Día' }];
const weekdays = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function periodTitle(days: string[], date: string, period: Period) {
  if (period === 'week') {
    const sameMonth = days[0].slice(0, 7) === days[6].slice(0, 7);
    const start = sameMonth ? Number(days[0].slice(-2)) : shortDay.format(new Date(days[0]));
    return start + ' – ' + shortDay.format(new Date(days[6]));
  }
  const label = period === 'month' ? monthTitle.format(new Date(date)) : formatMeetingDateLong(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function Month({ days, selected, today, select, grouped }: {
  days: string[]; selected: string; today: string; select: (date: string) => void;
  grouped: Map<string, unknown[]>;
}) {
  const tokens = useTokens();
  return (
    <View className="-mx-2">
      <View className="flex-row" accessibilityElementsHidden>
        {weekdays.map((label, i) => <Text key={i} className="flex-1 text-center" variant="caption" tone="muted" weight="semibold">{label}</Text>)}
      </View>
      {days.filter((_, index) => index % 7 === 0).map((monday, week) => (
        <View key={monday} className="flex-row">
          {days.slice(week * 7, week * 7 + 7).map(date => {
            const picked = date === selected;
            const current = date === today;
            const count = grouped.get(date)?.length ?? 0;
            const color = picked ? tokens.primaryForeground : current ? tokens.primary : tokens.foreground;
            return (
              <Pressable key={date} accessibilityRole="button" accessibilityState={{ selected: picked }}
                accessibilityLabel={[current && 'Hoy', formatMeetingDateLong(date), count === 1 ? '1 reunión' : count + ' reuniones'].filter(Boolean).join(', ')}
                onPress={() => select(date)} className="min-h-11 flex-1 items-center justify-center active:opacity-60">
                <View className="size-9 items-center justify-center rounded-full" style={{
                  backgroundColor: picked ? tokens.primary : 'transparent',
                  opacity: date.slice(0, 7) === selected.slice(0, 7) ? 1 : 0.45,
                  borderWidth: current && !picked ? 1 : 0, borderColor: tokens.primary,
                }}>
                  <Text weight={picked || current ? 'bold' : 'medium'} maxFontSizeMultiplier={1.25} style={{ color }}>{Number(date.slice(-2))}</Text>
                  {count > 0 && <View style={{ position: 'absolute', bottom: 2, flexDirection: 'row', gap: 2 }}>
                    {Array.from({ length: Math.min(3, count) }, (_, i) => (
                      <View key={i} style={{ height: 4, width: 4, borderRadius: 2, backgroundColor: picked ? color : tokens.primary }} />
                    ))}
                  </View>}
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function PlannerCalendarView({ date, select, period, changePeriod, zone, changeZone, draft, setDraft, refreshKey }: {
  date: string; select: (day: string) => void; period: Period; changePeriod: (period: Period) => void;
  zone: string; changeZone: (zone: string) => void; draft: CalendarDraft | null;
  setDraft: (draft: CalendarDraft | null) => void; refreshKey: number;
}) {
  const days = useMemo(() => periodDays(date, period), [date, period]);
  const { from, until } = calendarRange(days);
  const { meetings, busy, refresh, error } = useCalendarMeetings(from, until, zone, true, refreshKey);
  const grouped = useMemo(() => groupCalendarDays(days, meetings, zone), [days, meetings, zone]);
  const today = todayIso(zone);
  const selected = grouped.get(date) ?? [];
  const slots = useMemo(() => period === 'month' && !busy && !error
    ? availableSlots(meetings, null, date, zone, 60).slice(0, 3) as string[] : [], [meetings, period, busy, error, date, zone]);
  const edit = (fields: Omit<CalendarDraft, 'key'>) => setDraft({ ...fields, key: randomUUID() });
  const zones = [...new Set([currentTimeZone(), deviceTimeZone()])];
  const title = periodTitle(days, date, period);
  const { width, fontScale } = useWindowDimensions();
  const [titleWidth, setTitleWidth] = useState(0);
  const scale = Math.min(fontScale, 1.8);
  const compactMonth = period === 'month' && (width < 480 || titleWidth < 200 * scale);
  return (
    <View className="gap-4">
      <LibraryPanel gap={8}>
        <View className="-mx-2 flex-row flex-wrap items-center">
          <View className="grow shrink flex-row items-center" style={{ flexBasis: 88 + 90 * scale }}>
            <IconButton label="Período anterior" onPress={() => select(stepPeriod(date, period, -1))}><Icon as={ChevronLeft} /></IconButton>
            <Text variant="title" weight="bold" accessibilityRole="header" accessibilityLabel={title}
              onLayout={event => setTitleWidth(event.nativeEvent.layout.width)} className="flex-1 text-center">
              {compactMonth ? compactMonthTitle(date) : title}
            </Text>
            <IconButton label="Período siguiente" onPress={() => select(stepPeriod(date, period, 1))}><Icon as={ChevronRight} /></IconButton>
          </View>
          <View className="flex-row items-center">
            <Button variant="secondary" size="sm" onPress={() => select(today)}>Hoy</Button>
            <Select accessibilityLabel="Período del calendario" options={periods} value={period} onValueChange={value => changePeriod(value as Period)} />
          </View>
        </View>
        {period === 'month' && <Month days={days} selected={date} today={today} select={select} grouped={grouped} />}
        {error ? (
          <View className="gap-2">
            <Text accessibilityRole="alert" tone="destructive">{error}</Text>
            <Button variant="secondary" onPress={refresh}>Reintentar</Button>
          </View>
        ) : busy ? <ListSkeleton label="Cargando reuniones…" rows={2} /> : period !== 'month' ? (
          <CalendarTimeGrid days={days} selected={date} zone={zone} meetings={meetings} select={select} edit={edit} />
        ) : null}
      </LibraryPanel>
      {period === 'month' && !error && !busy && (
        <LibraryPanel gap={12}>
          <Text variant="heading" weight="bold" accessibilityRole="header">{formatMeetingDateLong(date)}</Text>
          {!selected.length ? <Text tone="muted">Sin reuniones para este día.</Text> : (
            <View>
              {selected.map((item, i) => (
                <ListItem key={item.id} title={item.title} icon={CalendarDays} accent chevron last={i === selected.length - 1}
                  detail={[item.row.host || item.row.hostName || formatMeetingDuration(item.minutes), item.status !== 'scheduled' && eventStatusLabel(item.status)].filter(Boolean).join(' · ')}
                  end={item.label} onPress={() => edit({ meeting: item, date: item.date, startTime: item.startTime })} />
              ))}
            </View>
          )}
          <Button variant="secondary" onPress={() => edit({ date })}><Icon as={Plus} />Programar reunión</Button>
          {slots.length > 0 && <>
            <Text variant="label" weight="semibold">Horas libres en el canal · 1 h</Text>
            <View className="flex-row flex-wrap gap-2">
              {slots.map(time => <Button key={time} variant="outline" className="grow" onPress={() => edit({ date, startTime: time })}>{time}</Button>)}
            </View>
          </>}
        </LibraryPanel>
      )}
      <View className="gap-2 px-2">
        <View className="flex-row items-center gap-2">
          <Icon as={Globe} size={16} color="mutedForeground" />
          {zones.length > 1 ? <Select accessibilityLabel="Zona del calendario" value={zone} onValueChange={changeZone}
            options={zones.map(value => ({ value, label: describeTimeZone(value, new Date(date)) }))} />
            : <Text variant="caption" tone="muted">{describeTimeZone(zone, new Date(date))}</Text>}
        </View>
        <Text variant="caption" tone="muted">Las reuniones sin zona confirmada aparecen en Lista.</Text>
      </View>
      {draft && <CalendarSheet key={draft.key} draft={draft} zone={zone} close={() => setDraft(null)}
        open={row => { setDraft(null); router.push(agendaHref(row.id)); }}
        saved={day => { setDraft(null); select(day); refresh(); }} refresh={refresh} share={shareCalendarMeeting} />}
    </View>
  );
}
