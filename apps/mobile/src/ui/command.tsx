// Command (command.tsx): lista con búsqueda (sin distinguir tildes ni
// mayúsculas), agrupada, con estado vacío. Se usa sola o dentro de SheetDialog
// como paleta de comandos / selector de personas.
import { useMemo, useState, type ReactNode } from 'react';
import { SectionList, View } from 'react-native';

import { cn } from '@/lib/cn';
import { IconContext } from './icon';
import { SearchField } from './input-group';
import { PressableScale } from './pressable';
import { useSheetListSize } from './sheet-dialog';
import { Text } from './text';
import { useTokens } from '@/theme/theme';

export interface CommandItem {
  id: string;
  label: string;
  /** Texto extra para la búsqueda (alias, correo…). */
  keywords?: string;
  description?: string;
  icon?: ReactNode;
  group?: string;
  disabled?: boolean;
}

export const normalizeSearch = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es').trim();

export function filterCommandItems(items: CommandItem[], query: string) {
  const q = normalizeSearch(query);
  if (!q) return items;
  return items.filter(item => normalizeSearch(`${item.label} ${item.keywords ?? ''} ${item.description ?? ''}`).includes(q));
}

export interface CommandProps {
  items: CommandItem[];
  onSelect: (item: CommandItem) => void;
  placeholder?: string;
  emptyText?: string;
  autoFocus?: boolean;
  className?: string;
  /** Búsqueda controlada (p. ej. para consultar al servidor). */
  query?: string;
  onQueryChange?: (query: string) => void;
}

export function Command({ items, onSelect, placeholder = 'Buscar', emptyText = 'No hay resultados.', autoFocus, className, query: controlled, onQueryChange }: CommandProps) {
  const [local, setLocal] = useState('');
  const query = controlled ?? local;
  const measure = useSheetListSize(Boolean(query));
  const tokens = useTokens();
  const sections = useMemo(() => {
    const filtered = controlled !== undefined ? items : filterCommandItems(items, query);
    const groups = new Map<string, CommandItem[]>();
    for (const item of filtered) {
      const key = item.group ?? '';
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return [...groups.entries()].map(([title, data]) => ({ title, data }));
  }, [items, query, controlled]);

  return (
    <View className={cn('flex-1 gap-2', className)}>
      <SearchField
        value={query}
        onChangeText={text => (onQueryChange ? onQueryChange(text) : setLocal(text))}
        placeholder={placeholder}
        autoFocus={autoFocus}
        accessibilityLabel={placeholder}
      />
      <SectionList
        {...measure}
        sections={sections}
        keyExtractor={item => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) =>
          section.title ? <Text variant="caption" tone="muted" weight="medium" className="px-3 pt-3 pb-1">{section.title}</Text> : null
        }
        renderItem={({ item }) => (
          <PressableScale
            pressScale={0.99}
            disabled={item.disabled}
            accessibilityRole="button"
            accessibilityLabel={item.description ? `${item.label}, ${item.description}` : item.label}
            onPress={() => onSelect(item)}
            className={cn('min-h-11 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-muted', item.disabled && 'opacity-50')}
          >
            <IconContext.Provider value={{ color: tokens.mutedForeground, size: 16 }}>{item.icon}</IconContext.Provider>
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1}>{item.label}</Text>
              {item.description ? <Text variant="caption" tone="muted" numberOfLines={1}>{item.description}</Text> : null}
            </View>
          </PressableScale>
        )}
        ListEmptyComponent={<Text tone="muted" className="py-6 text-center">{emptyText}</Text>}
      />
    </View>
  );
}
