// Zonas horarias de Ajustes (settings-client.js de la web) sin depender de lo
// que Hermes traiga de Intl: si falta Intl.supportedValuesOf o el nombre
// «shortOffset», se calcula el desfase a mano.
import { getCalendars } from 'expo-localization';

import { channelJson, channelStore, type ChannelContext } from '@/core';

const FALLBACK_ZONE = 'America/Santiago';

export function deviceTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) return zone;
  } catch {
    // Hermes sin zona: se pregunta al sistema.
  }
  try {
    return getCalendars()[0]?.timeZone || FALLBACK_ZONE;
  } catch {
    return FALLBACK_ZONE;
  }
}

/** Zona con la que se calcula «hoy», «vencida» y las fechas del canal. */
export function currentTimeZone(context: ChannelContext | null = channelStore.getState().context) {
  return context?.timeZone || deviceTimeZone();
}

// Lista mínima por si el motor no expone Intl.supportedValuesOf.
const FALLBACK_ZONES = [
  'UTC',
  'America/Anchorage', 'America/Argentina/Buenos_Aires', 'America/Asuncion', 'America/Bogota', 'America/Caracas',
  'America/Chicago', 'America/Denver', 'America/Guatemala', 'America/Guayaquil', 'America/Havana', 'America/La_Paz',
  'America/Lima', 'America/Los_Angeles', 'America/Mexico_City', 'America/Montevideo', 'America/New_York',
  'America/Panama', 'America/Puerto_Rico', 'America/Santiago', 'America/Santo_Domingo', 'America/Sao_Paulo',
  'America/Tijuana', 'America/Toronto', 'America/Costa_Rica', 'America/El_Salvador', 'America/Managua',
  'America/Tegucigalpa', 'America/Punta_Arenas',
  'Atlantic/Canary', 'Atlantic/Azores',
  'Europe/Amsterdam', 'Europe/Athens', 'Europe/Berlin', 'Europe/Dublin', 'Europe/Lisbon', 'Europe/London',
  'Europe/Madrid', 'Europe/Paris', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Warsaw', 'Europe/Zurich', 'Europe/Moscow',
  'Africa/Cairo', 'Africa/Casablanca', 'Africa/Johannesburg', 'Africa/Lagos', 'Africa/Nairobi',
  'Asia/Bangkok', 'Asia/Dubai', 'Asia/Hong_Kong', 'Asia/Jakarta', 'Asia/Jerusalem', 'Asia/Kolkata', 'Asia/Manila',
  'Asia/Seoul', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo',
  'Australia/Brisbane', 'Australia/Melbourne', 'Australia/Perth', 'Australia/Sydney',
  'Pacific/Auckland', 'Pacific/Easter', 'Pacific/Honolulu',
];

let cachedZones: string[] | null = null;

export function listTimeZones(): string[] {
  if (cachedZones) return cachedZones;
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intl.supportedValuesOf === 'function') {
      const zones = intl.supportedValuesOf('timeZone');
      if (zones.length) return (cachedZones = [...new Set(['UTC', ...zones])]);
    }
  } catch {
    // Sin la API: lista mínima.
  }
  return (cachedZones = FALLBACK_ZONES.filter(isValidTimeZone));
}

const REGION_NAMES: Record<string, string> = {
  America: 'América', Europe: 'Europa', Asia: 'Asia', Africa: 'África', Australia: 'Oceanía',
  Pacific: 'Pacífico', Atlantic: 'Atlántico', Indian: 'Índico', Antarctica: 'Antártida', Arctic: 'Ártico',
};

/** Zonas que más se usan, para mostrarlas primero. */
export const SUGGESTED_TIME_ZONES = [
  'America/Santiago', 'America/Buenos_Aires', 'America/Argentina/Buenos_Aires', 'America/Lima', 'America/Bogota',
  'America/Mexico_City', 'America/Caracas', 'America/Montevideo', 'America/Sao_Paulo',
  'America/New_York', 'Europe/Madrid', 'UTC',
];

export function timeZoneRegion(timeZone: string | null | undefined) {
  return REGION_NAMES[String(timeZone || '').split('/')[0]] || '';
}

export function isValidTimeZone(timeZone: unknown) {
  if (typeof timeZone !== 'string' || !timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** Desfase en minutos de la zona respecto de UTC en `now`. */
export function timeZoneOffsetMinutes(timeZone: string, now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(now.getTime() / 1000) * 1000) / 60000);
}

/** «GMT-3», «GMT+5:30», «GMT» como el shortOffset de Intl. */
export function formatOffset(minutes: number) {
  if (!minutes) return 'GMT';
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  return `GMT${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

/** «Santiago · GMT-3» para mostrar una zona horaria. */
export function describeTimeZone(timeZone: string | null | undefined, now: Date = new Date()) {
  const zone = String(timeZone || '');
  const city = (zone.split('/').pop() || zone).replace(/_/g, ' ');
  if (!zone) return city;
  try {
    return `${city} · ${formatOffset(timeZoneOffsetMinutes(zone, now))}`;
  } catch {
    return city;
  }
}

/**
 * La primera vez que alguien abre Bardo en un servidor sin zona horaria, se
 * guarda la del iPhone. Nunca pisa una ya elegida.
 */
export async function reportDetectedTimeZone(context: ChannelContext | null) {
  if (context?.timeZoneSource !== 'default') return;
  try {
    const timeZone = deviceTimeZone();
    const result = await channelJson<{ saved?: boolean }>('/api/settings/detected-time-zone', { method: 'POST', body: { timeZone } });
    const current = channelStore.getState().context;
    if (result?.saved && current) channelStore.setContext({ ...current, timeZone, timeZoneSource: 'server' });
  } catch {
    // Sin conexión: se intenta en la próxima apertura.
  }
}

/** «Hoy» (AAAA-MM-DD) en la zona del espacio. */
export function todayIso(timeZone: string | null | undefined = currentTimeZone(), now: number | Date = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}
