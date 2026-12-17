// Selector de zona horaria (TimeZonePicker de la web) en una hoja: buscar por
// ciudad o región, «Igual que el servidor», sugeridas y todas.
import { Check } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';

import { cn } from '@/lib/cn';
import { SUGGESTED_TIME_ZONES, describeTimeZone, deviceTimeZone, listTimeZones, timeZoneRegion } from '@/shell';
import { useTokens } from '@/theme/theme';
import { FieldTrigger, Icon, SearchField, PressableScale, useSheetListSize, SheetDialog, Text } from '@/ui';
import { normalizeSearch } from '@/ui/command';

interface Row { key: string; zone: string | null; label: string; region: string }

export interface TimeZonePickerProps {
  value: string | null;
  inheritLabel?: string;
  placeholder?: string;
  onChange: (zone: string | null) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function TimeZonePicker({ value, inheritLabel, placeholder = 'Elegir zona horaria', onChange, disabled, accessibilityLabel = 'Zona horaria' }: TimeZonePickerProps) {
  const tokens = useTokens();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const measure = useSheetListSize(Boolean(query));
  const zones = useMemo(() => listTimeZones(), []);
  const now = useMemo(() => new Date(), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggested = useMemo(() => {
    const device = deviceTimeZone();
    return [...new Set([value, device, ...SUGGESTED_TIME_ZONES].filter((zone): zone is string => Boolean(zone) && zones.includes(zone as string)))];
  }, [zones, value]);
  const rest = useMemo(() => zones.filter(zone => !suggested.includes(zone)), [zones, suggested]);
  const label = value ? describeTimeZone(value, now) : inheritLabel || placeholder;

  const sections = useMemo(() => {
    const q = normalizeSearch(query);
    const row = (zone: string): Row => ({ key: zone, zone, label: describeTimeZone(zone, now), region: timeZoneRegion(zone) });
    const match = (item: Row) => !q || normalizeSearch(`${item.zone ?? '__inherit__'} ${item.label} ${item.region}`).includes(q);
    const list: Array<{ title: string; data: Row[] }> = [];
    if (inheritLabel) {
      const inherit: Row = { key: '__inherit__', zone: null, label: inheritLabel, region: '' };
      if (match(inherit)) list.push({ title: '', data: [inherit] });
    }
    const top = suggested.map(row).filter(match);
    if (top.length) list.push({ title: 'Sugeridas', data: top });
    // «Todas» se calcula solo con la hoja abierta: son cientos de zonas.
    const all = open ? rest.map(row).filter(match) : [];
    if (all.length) list.push({ title: 'Todas', data: all });
    return list;
  }, [query, inheritLabel, suggested, rest, open, now]);

  const pick = (zone: string | null) => {
    onChange(zone);
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <FieldTrigger disabled={disabled} label={accessibilityLabel + ': ' + label} onPress={() => setOpen(true)}>
        <Text weight="medium" numberOfLines={2} className="shrink text-15">{label}</Text>
      </FieldTrigger>
      <SheetDialog open={open} onOpenChange={setOpen} title="Zona horaria">
        <View className="flex-1 gap-2 px-4">
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar ciudad o región…"
            accessibilityLabel="Buscar ciudad o región"
          />
          <SectionList
            {...measure}
            sections={sections}
            keyExtractor={item => item.key}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            stickySectionHeadersEnabled={false}
            initialNumToRender={30}
            contentContainerStyle={{ paddingBottom: 32 }}
            renderSectionHeader={({ section }) => (section.title
              ? <Text variant="caption" tone="muted" weight="medium" accessibilityRole="header" className="px-3 pt-3 pb-1">{section.title}</Text>
              : null)}
            renderItem={({ item }) => {
              const selected = item.zone === value || (item.zone === null && !value);
              return (
                <PressableScale
                  pressScale={0.99}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.region ? `${item.label}, ${item.region}` : item.label}
                  onPress={() => pick(item.zone)}
                  className={cn('min-h-11 flex-row items-center gap-3 rounded-xl px-3 py-1.5 active:bg-accent', selected && 'bg-accent')}
                >
                  <View className="min-w-0 flex-1">
                    <Text variant="small" numberOfLines={1}>{item.label}</Text>
                    {item.region ? <Text variant="caption" tone="muted">{item.region}</Text> : null}
                  </View>
                  <Icon as={Check} size={16} color={selected ? tokens.foreground : 'transparent'} />
                </PressableScale>
              );
            }}
            ListEmptyComponent={<Text tone="muted" variant="small" className="py-6 text-center">No encontramos esa zona horaria.</Text>}
          />
        </View>
      </SheetDialog>
    </>
  );
}
