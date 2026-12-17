// Tema de Bardo. Igual que la web (discord-theme.js:5): por defecto OSCURO,
// aunque iOS esté en claro; «Como el sistema» solo si la persona lo elige.
// La preferencia se guarda en el dispositivo con la misma clave que la web y la
// sincroniza con la cuenta el equipo de Ajustes (PATCH /api/settings/personal).
import { useSyncExternalStore } from 'react';
import { Appearance, Platform, Settings, useColorScheme as useRNColorScheme } from 'react-native';
import { Uniwind } from 'uniwind';

import { kv } from '@/storage/kv';
import { palettes, type ColorScheme, type Palette } from './tokens';

export type ThemePreference = 'light' | 'dark' | 'system';
export const DEFAULT_THEME: ThemePreference = 'dark';
export const THEME_STORAGE_KEY = 'bardo-theme-preference';
export const THEME_LABELS: Record<ThemePreference, string> = {
  light: 'Claro',
  dark: 'Oscuro',
  system: 'Como el sistema',
};

const listeners = new Set<() => void>();
let preference: ThemePreference | null = null;

function isPreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getThemePreference(): ThemePreference {
  if (!preference) {
    const saved = kv.get(THEME_STORAGE_KEY);
    preference = isPreference(saved) ? saved : DEFAULT_THEME;
  }
  return preference;
}

function apply(next: ThemePreference) {
  // Ventanas nativas (menús, hojas, alertas, NativeTabs) y Uniwind a la vez.
  if (Platform.OS === 'ios' && Settings.get('BardoLaunchTheme') !== next) {
    Settings.set({ BardoLaunchTheme: next });
  }
  Appearance.setColorScheme(next === 'system' ? 'unspecified' : next);
  Uniwind.setTheme(next);
}

/** Aplica la preferencia guardada. Llamar una vez, antes del primer render. */
export function initTheme() {
  apply(getThemePreference());
}

export function setThemePreference(next: ThemePreference) {
  if (!isPreference(next)) return;
  preference = next;
  kv.set(THEME_STORAGE_KEY, next);
  apply(next);
  listeners.forEach(listener => listener());
}

/** Preferencia guardada en este dispositivo (null si nunca se eligió). */
export function getStoredThemePreference(): ThemePreference | null {
  const saved = kv.get(THEME_STORAGE_KEY);
  return isPreference(saved) ? saved : null;
}

/** Olvida la elección del dispositivo y vuelve al oscuro por defecto (otra cuenta). */
export function resetThemePreference() {
  kv.remove(THEME_STORAGE_KEY);
  preference = DEFAULT_THEME;
  apply(DEFAULT_THEME);
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemePreference(): [ThemePreference, (next: ThemePreference) => void] {
  const value = useSyncExternalStore(subscribe, getThemePreference, getThemePreference);
  return [value, setThemePreference];
}

/** Esquema efectivo (claro u oscuro) ya resuelto con la preferencia. */
export function useColorScheme(): ColorScheme {
  const pref = useThemePreference()[0];
  const system = useRNColorScheme();
  if (pref !== 'system') return pref;
  return system === 'light' ? 'light' : 'dark';
}

/** Colores del tema actual para Reanimated, SVG y componentes nativos. */
export function useTokens(): Palette {
  return palettes[useColorScheme()];
}
