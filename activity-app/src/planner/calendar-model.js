import {civilMeetingTime, resolveMeetingTime} from '../../../src/meeting-time.js';
import {getPlannedSchedule} from './time-engine.js';
import {plannerRequest} from './planner-sync.js';

// Tres letras también en septiembre, independientemente del formato corto de Intl.
const shortMonths = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export function compactMonthTitle(date) {
  return `${shortMonths[Number(date.slice(5, 7)) - 1]}. ${date.slice(0, 4)}`;
}

export async function fetchCalendarRange(from, until, signal) {
  const params = new URLSearchParams({from, until});
  const meetings = new Map();
  do {
    const data = await plannerRequest(`/api/planner/sessions?${params}`, {signal});
    if (!Array.isArray(data?.sessions)) throw new Error('Respuesta incompleta.');
    for (const session of data.sessions) meetings.set(session.id, session);
    if (!data.nextCursor) break;
    params.set('cursor', data.nextCursor);
  } while (!signal.aborted);
  return [...meetings.values()];
}

// A calendar row is never an agenda. Only a fresh detail read can open the editor.
export function calendarMeeting(row, zone) {
  const start = Date.parse(row.scheduledAt);
  if (!Number.isFinite(start) || row.archived || row.status === 'archived') return null;
  const blocksMinutes = row.blocksMinutes ?? getPlannedSchedule(row).blocksMinutes;
  const minutes = Math.max(blocksMinutes, Number(row.targetDuration) || 0) || 60;
  const end = start + minutes * 60000;
  if (!Number.isFinite(new Date(end).getTime())) return null;
  const civil = civilMeetingTime(start, zone);
  const finish = civilMeetingTime(end, zone);
  return {
    id: row.id || row.eventId, title: row.title || 'Reunión sin título',
    start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    status: row.status || row.eventStatus || 'scheduled', row, minutes, ...civil,
    label: `${civil.startTime}–${finish.startTime}${civil.date === finish.date ? '' : ' (+1 día)'}`,
  };
}

export function overlappingMeetings(meetings, id, instant, minutes) {
  const start = Date.parse(instant);
  const end = start + minutes * 60000;
  return meetings.filter(item => item.id !== id && Date.parse(item.end) > start && Date.parse(item.start) < end);
}

// Suggestions describe this channel only. Never infer members' personal availability.
export function availableSlots(meetings, id, date, zone, minutes, now = Date.now()) {
  const times = [];
  for (let minute = 9 * 60; minute + minutes <= 18 * 60; minute += 30) {
    const time = clockText(minute);
    const {scheduledAt} = resolveMeetingTime(date, time, zone);
    if (Date.parse(scheduledAt) >= now && !overlappingMeetings(meetings, id, scheduledAt, minutes).length) times.push(time);
  }
  return times;
}

export function clockText(minute) {
  return [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function icsDate(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsText(value) {
  return value.replace(/([\\;,])/g, '\\$1').replace(/\r\n?|\n/g, '\\n');
}

// Fold at 75 octets without splitting a Unicode code point (RFC 5545).
function foldLine(line) {
  const encoder = new TextEncoder();
  let size = 0;
  let result = '';
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 75) {
      result += '\r\n ';
      size = 1;
    }
    result += character;
    size += bytes;
  }
  return result;
}

export function meetingIcs(meeting) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bardo//Reuniones//ES', 'BEGIN:VEVENT',
    'UID:' + icsText(meeting.id) + '@bardo', 'DTSTAMP:' + icsDate(Date.now()),
    'DTSTART:' + icsDate(meeting.start), 'DTEND:' + icsDate(meeting.end),
    'SUMMARY:' + icsText(meeting.title), 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(foldLine).join('\r\n');
}
