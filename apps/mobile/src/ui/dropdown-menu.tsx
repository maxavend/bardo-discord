// DropdownMenu y ContextMenu: menús nativos de iOS (SwiftUI Menu/ContextMenu de
// @expo/ui) con los ítems de la web descritos como datos. Íconos = SF Symbols
// (los menús nativos no pintan SVG). El disparador es cualquier vista RN: se
// muestra dentro de RNHostView y el toque lo recibe el menú nativo.
//
// <DropdownMenu accessibilityLabel="Más acciones" trigger={<Icon as={Ellipsis} />}
//   items={[{ label: 'Renombrar', icon: 'pencil', onSelect }, { type: 'separator' },
//           { label: 'Eliminar', icon: 'trash', destructive: true, onSelect }]} />
import {
  Button as SwiftButton,
  ContextMenu as SwiftContextMenu,
  Divider,
  Host,
  Menu,
  RNHostView,
  Section,
  Toggle as SwiftToggle,
} from '@expo/ui/swift-ui';
import { accessibilityLabel as a11yLabel, disabled as swiftDisabled } from '@expo/ui/swift-ui/modifiers';
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { View } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';

import { useColorScheme } from '@/theme/theme';

export type MenuItem =
  | { type?: 'item'; label: string; icon?: SFSymbol; onSelect: () => void; destructive?: boolean; disabled?: boolean }
  | { type: 'checkbox'; label: string; icon?: SFSymbol; checked: boolean; onCheckedChange: (checked: boolean) => void; disabled?: boolean }
  | { type: 'separator' }
  | { type: 'section'; title?: string; items: MenuItem[] }
  | { type: 'submenu'; label: string; icon?: SFSymbol; items: MenuItem[] };

export function renderMenuItems(items: MenuItem[], prefix = 'm'): ReactNode {
  return items.map((item, index) => {
    const key = `${prefix}-${index}`;
    switch (item.type) {
      case 'separator':
        return <Divider key={key} />;
      case 'section':
        return (
          <Section key={key} title={item.title}>
            {renderMenuItems(item.items, key)}
          </Section>
        );
      case 'submenu':
        return (
          <Menu key={key} label={item.label} systemImage={item.icon}>
            {renderMenuItems(item.items, key)}
          </Menu>
        );
      case 'checkbox':
        return (
          <SwiftToggle
            key={key}
            label={item.label}
            systemImage={item.icon}
            isOn={item.checked}
            onIsOnChange={item.onCheckedChange}
            modifiers={item.disabled ? [swiftDisabled(true)] : undefined}
          />
        );
      default:
        return (
          <SwiftButton
            key={key}
            label={item.label}
            systemImage={item.icon}
            role={item.destructive ? 'destructive' : 'default'}
            onPress={item.onSelect}
            modifiers={item.disabled ? [swiftDisabled(true)] : undefined}
          />
        );
    }
  });
}

export interface DropdownMenuProps {
  /** Vista RN que se ve como disparador (no debe ser interactiva). */
  trigger: ReactElement;
  items: MenuItem[];
  accessibilityLabel: string;
  /** Acción del toque simple; el menú abre con pulsación larga. */
  onPrimaryAction?: () => void;
}

export function DropdownMenu({ trigger, items, accessibilityLabel, onPrimaryAction }: DropdownMenuProps) {
  const scheme = useColorScheme();
  return (
    <Host matchContents colorScheme={scheme}>
      <Menu
        label={
          <RNHostView matchContents>
            <View pointerEvents="none">{trigger}</View>
          </RNHostView>
        }
        onPrimaryAction={onPrimaryAction}
        modifiers={[a11yLabel(accessibilityLabel)]}
      >
        {renderMenuItems(items)}
      </Menu>
    </Host>
  );
}

export interface ContextMenuProps {
  children: ReactElement;
  items: MenuItem[];
  /** Vista previa al mantener (por defecto, el propio contenido). */
  preview?: ReactElement;
}

/** Menú al mantener pulsado (equivale al clic derecho / «⋯» de la web). */
export function ContextMenu({ children, items, preview }: ContextMenuProps) {
  const scheme = useColorScheme();
  return (
    <Host matchContents colorScheme={scheme}>
      <SwiftContextMenu>
        <SwiftContextMenu.Items>{renderMenuItems(items)}</SwiftContextMenu.Items>
        <SwiftContextMenu.Trigger>
          <RNHostView matchContents>{children}</RNHostView>
        </SwiftContextMenu.Trigger>
        {preview ? (
          <SwiftContextMenu.Preview>
            <RNHostView matchContents>{preview}</RNHostView>
          </SwiftContextMenu.Preview>
        ) : <Fragment />}
      </SwiftContextMenu>
    </Host>
  );
}
