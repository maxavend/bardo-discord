import { calendarRange, groupCalendarDays, periodDays, stepPeriod } from '@/features/planner/calendar-days';

test('navega por meses sin perder febrero ni saltar los años bisiestos', () => {
  expect(stepPeriod('2028-01-31', 'month', 1)).toBe('2028-02-29');
  expect(stepPeriod('2026-03-31', 'month', -1)).toBe('2026-02-28');
  expect(stepPeriod('2026-12-31', 'month', 1)).toBe('2027-01-31');
  expect(stepPeriod('2026-09-06', 'day', 1)).toBe('2026-09-07');
});

test('la cuadrícula empieza el lunes e incluye los días adyacentes en una sola consulta', () => {
  const days = periodDays('2026-03-05', 'month');
  expect(days).toHaveLength(42);
  expect(days[0]).toBe('2026-02-23');
  expect(days[41]).toBe('2026-04-05');
  expect(calendarRange(days)).toEqual({ from: '2026-02-22T00:00:00.000Z', until: '2026-04-07T00:00:00.000Z' });
  expect(periodDays('2026-03-01', 'week')).toEqual(days.slice(0, 7));
});

test('una reunión que termina a medianoche no ocupa el día siguiente en Santiago', () => {
  const days = ['2026-12-15', '2026-12-16'];
  const exact = { date: '2026-12-15', end: '2026-12-16T03:00:00Z' };
  const late = { date: '2026-12-15', end: '2026-12-16T03:01:00Z' };
  const groups = groupCalendarDays(days, [exact, late], 'America/Santiago');
  expect(groups.get(days[0])).toEqual([exact, late]);
  expect(groups.get(days[1])).toEqual([late]);
});
