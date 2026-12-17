import { civilMeetingTime } from '@bardo/shared/../../src/meeting-time.js';

export type Period = 'month' | 'week' | 'day';
const dayMs = 86_400_000;
// Aquí UTC es solo un eje para sumar días civiles. Los instantes de las
// reuniones se interpretan siempre en la zona elegida.
const civil = (date: string) => Date.parse(date + 'T00:00:00Z');
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const add = (date: string, days: number) => day(civil(date) + days * dayMs);
const first = (date: string) => date.slice(0, 7) + '-01';

export function stepPeriod(date: string, period: Period, direction: number) {
  if (period !== 'month') return add(date, direction * (period === 'week' ? 7 : 1));
  const next = new Date(civil(first(date)));
  next.setUTCMonth(next.getUTCMonth() + direction);
  const last = new Date(next);
  last.setUTCMonth(next.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(Number(date.slice(-2)), last.getUTCDate()));
  return day(next.getTime());
}

export function periodDays(date: string, period: Period) {
  if (period === 'day') return [date];
  const start = civil(period === 'month' ? first(date) : date);
  const monday = start - (new Date(start).getUTCDay() + 6) % 7 * dayMs;
  const weeks = period === 'month' ? Math.ceil((civil(stepPeriod(first(date), 'month', 1)) - monday) / (7 * dayMs)) : 1;
  return Array.from({ length: weeks * 7 }, (_, index) => day(monday + index * dayMs));
}

export function calendarRange(days: string[]) {
  // Incluye ambos extremos de la semana incluso con UTC+14 y UTC−12.
  return { from: new Date(civil(days[0]) - dayMs).toISOString(),
    until: new Date(civil(days[days.length - 1]) + 2 * dayMs).toISOString() };
}

export function groupCalendarDays<T extends { date: string; end: string }>(days: string[], meetings: T[], zone: string) {
  const grouped = new Map(days.map(key => [key, [] as T[]]));
  for (const meeting of meetings) {
    const last = civilMeetingTime(Date.parse(meeting.end) - 1, zone).date;
    for (let key = meeting.date < days[0] ? days[0] : meeting.date; key <= last && grouped.has(key); key = add(key, 1)) {
      grouped.get(key)!.push(meeting);
    }
  }
  return grouped;
}
