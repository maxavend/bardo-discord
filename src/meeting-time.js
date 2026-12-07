// Shared by the Worker and the Activity. Civil meeting fields are expressed in
// the meeting's zone. scheduledAt is the corresponding UTC instant.
const formats = new Map();

function zonedFormatter(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64 || /^[+-]/.test(timeZone)) {
    throw new RangeError('Zona horaria inválida');
  }
  if (!formats.has(timeZone)) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    if (formats.size >= 64) formats.delete(formats.keys().next().value);
    formats.set(timeZone, formatter);
  }
  return formats.get(timeZone);
}

export function canonicalMeetingZone(timeZone) {
  try {
    return zonedFormatter(timeZone).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function civilMeetingTime(instant, timeZone) {
  const fields = Object.fromEntries(zonedFormatter(timeZone).formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  return {date: `${fields.year}-${fields.month}-${fields.day}`, startTime: `${fields.hour}:${fields.minute}`};
}

export function resolveMeetingTime(date, startTime, timeZone, preferredInstant = null) {
  const invalid = {error: 'Escribe una fecha válida y una hora en formato HH:MM.'};
  if (typeof date !== 'string' || typeof startTime !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime)) return invalid;
  const civil = `${date}T${startTime}`;
  const naive = Date.parse(`${civil}:00Z`);
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 16) !== civil) return invalid;
  const zone = canonicalMeetingZone(timeZone);
  if (!zone) {
    return {error: 'Elige una zona horaria válida para la reunión.'};
  }
  // Around a clock change the offsets on the two sides differ. Verify every
  // candidate against the wall clock: a gap yields none and a fold yields two.
  const candidates = new Set();
  for (const hours of [-36, 0, 36]) {
    const sample = naive + hours * 3_600_000;
    const wall = civilMeetingTime(sample, zone);
    const offset = Date.parse(`${wall.date}T${wall.startTime}:00Z`) - sample;
    const candidate = naive - offset;
    const actual = civilMeetingTime(candidate, zone);
    if (actual.date === date && actual.startTime === startTime) candidates.add(new Date(candidate).toISOString());
  }
  const instants = [...candidates].sort();
  if (!instants.length) return {error: `Las ${startTime} no existen el ${date} en ${zone} por el cambio de hora. Elige otro horario.`};
  let scheduledAt = instants[0];
  if (preferredInstant != null) {
    // An explicit offset is essential: Date.parse would interpret a naive ISO
    // date/time in the runtime's own zone.
    const parsed = typeof preferredInstant === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(preferredInstant)
      ? Date.parse(preferredInstant) : NaN;
    if (!Number.isFinite(parsed) || !instants.includes(new Date(parsed).toISOString())) {
      return {error: 'El instante no corresponde a la fecha, la hora y la zona de esta reunión.'};
    }
    scheduledAt = new Date(parsed).toISOString();
  }
  return {timeZone: zone, scheduledAt, instants};
}

export function zoneCity(zone) {
  return zone.split('/').pop().replaceAll('_', ' ');
}

const zoneLabels = new Map();

export function meetingZoneLabel(meeting) {
  if (!meeting?.timeZone || !meeting.scheduledAt) return 'zona sin confirmar';
  const key = meeting.timeZone + '/' + meeting.scheduledAt;
  if (!zoneLabels.has(key)) {
    let label = zoneCity(meeting.timeZone);
    const {instants} = resolveMeetingTime(meeting.date, meeting.startTime, meeting.timeZone);
    if (instants?.length > 1) {
      const parts = new Intl.DateTimeFormat('es-CL', {timeZone: meeting.timeZone, timeZoneName: 'shortOffset'}).formatToParts(new Date(meeting.scheduledAt));
      label += ' ' + parts.find(part => part.type === 'timeZoneName').value;
    }
    if (zoneLabels.size >= 128) zoneLabels.delete(zoneLabels.keys().next().value);
    zoneLabels.set(key, label);
  }
  return zoneLabels.get(key);
}

function convertedClock(instant, zone, meetingDate) {
  const local = civilMeetingTime(instant, zone);
  const day = local.date !== meetingDate
    ? new Intl.DateTimeFormat('es-CL', {timeZone: zone, day: 'numeric', month: 'short'}).format(instant) : '';
  const label = meetingZoneLabel({...local, timeZone: zone, scheduledAt: new Date(instant).toISOString()});
  return `${local.startTime} ${label}${day ? ` (${day})` : ''}`;
}

export function meetingTimeLabel(meeting, {viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone, spaceZone, endTime} = {}) {
  const clock = [meeting?.startTime, endTime].filter(Boolean).join('–');
  if (!meeting?.timeZone || !meeting.scheduledAt) return [clock, 'zona sin confirmar'].filter(Boolean).join(' · ');
  const instant = Date.parse(meeting.scheduledAt);
  const labels = [`${clock} ${meetingZoneLabel(meeting)}`];
  const origin = canonicalMeetingZone(meeting.timeZone);
  const viewer = canonicalMeetingZone(viewerZone);
  const space = spaceZone && canonicalMeetingZone(spaceZone);
  if (Number.isFinite(instant)) {
    if (space && space !== origin && space !== viewer) labels.push(`Espacio: ${convertedClock(instant, space, meeting.date)}`);
    if (viewer && viewer !== origin) labels.push(convertedClock(instant, viewer, meeting.date));
  }
  return labels.join(' · ');
}

export function discordMeetingTimestamp(meeting) {
  const ms = Date.parse(meeting?.scheduledAt);
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:f>` : '';
}

export function meetingStartMillis(meeting) {
  if (!meeting?.date) return NaN;
  // Real rows (including legacy rows) carry this nullable key. The original
  // local demo fixtures use floating civil dates in the device's time zone.
  if ('scheduledAt' in meeting) return Date.parse(meeting.scheduledAt);
  return Date.parse(`${meeting.date}T${meeting.startTime || '00:00'}`);
}
