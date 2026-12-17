// Pestañas nativas del canal (ModuleHub de la web): Inicio, Docs, Reuniones,
// Tareas, Voz. Íconos SF Symbols equivalentes a los de lucide de la web
// (Home, FileText, CalendarDays, Columns3, Mic): la barra nativa no pinta SVG.
import { usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { useEffect } from 'react';

import { rememberLastModule, type ModuleTab } from '@/shell';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

const MODULES: ModuleTab[] = ['docs', 'meetings', 'tasks', 'voice'];

/** «Al abrir Bardo: lo último que usaste» necesita saber en qué pestaña quedaste. */
function useRememberModule() {
  const pathname = usePathname();
  useEffect(() => {
    const tab = pathname.split('/').filter(Boolean)[0] as ModuleTab | undefined;
    if (tab && MODULES.includes(tab)) rememberLastModule(tab);
  }, [pathname]);
}

export default function ChannelTabs() {
  const tokens = useTokens();
  useRememberModule();
  return (
    <NativeTabs
      tintColor={tokens.primary}
      iconColor={tokens.mutedForeground}
      labelStyle={{ fontFamily: fonts.sansMedium, color: tokens.mutedForeground }}
      minimizeBehavior="onScrollDown"
    >
      <NativeTabs.Trigger name="home">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <NativeTabs.Trigger.Label>Inicio</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="docs">
        <NativeTabs.Trigger.Icon sf={{ default: 'doc.text', selected: 'doc.text.fill' }} />
        <NativeTabs.Trigger.Label>Docs</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="meetings">
        <NativeTabs.Trigger.Icon sf={{ default: 'calendar', selected: 'calendar' }} />
        <NativeTabs.Trigger.Label>Reuniones</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="tasks">
        <NativeTabs.Trigger.Icon sf={{ default: 'rectangle.split.3x1', selected: 'rectangle.split.3x1.fill' }} />
        <NativeTabs.Trigger.Label>Tareas</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="voice">
        <NativeTabs.Trigger.Icon sf={{ default: 'mic', selected: 'mic.fill' }} />
        <NativeTabs.Trigger.Label>Voz</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
