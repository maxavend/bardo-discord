import { Button, Host, HStack, Image, Menu, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel, background, buttonStyle, disabled, font, foregroundStyle, frame,
  glassEffect, lineLimit, minimumScaleFactor, padding, shapes,
} from '@expo/ui/swift-ui/modifiers';
import { Platform } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';

import { useColorScheme, useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';
import { renderMenuItems, type MenuItem } from './dropdown-menu';
import { control } from './control';

type Props = {
  label: string;
  icon?: SFSymbol;
  onPress: () => void;
  secondary?: boolean;
  busy?: boolean;
};

const circle = { width: control.side, height: control.side };

function surface(shape: 'circle' | 'capsule', fallback: string, tint?: string) {
  return Number.parseInt(String(Platform.Version), 10) >= 26
    ? glassEffect({ shape, glass: { variant: 'regular', interactive: true, tint } })
    : background(tint ?? fallback, shape === 'circle' ? shapes.circle() : shapes.capsule());
}

// El marco pertenece a la etiqueta. Así Menu y Button comparten el diámetro
// aunque SwiftUI mida de forma distinta un símbolo +, … o un micrófono.
function useSymbol(icon: SFSymbol, secondary: boolean) {
  const tokens = useTokens();
  return <Image systemName={icon} size={control.glyph}
    color={secondary ? tokens.foreground : tokens.primaryForeground}
    modifiers={[frame(circle), surface('circle', tokens.secondary, secondary ? undefined : tokens.primary)]} />;
}

export function ToolbarButton({ label, icon = 'plus', onPress, secondary = false, busy = false }: Props) {
  const scheme = useColorScheme();
  const symbol = useSymbol(icon, secondary);
  return (
    <Host colorScheme={scheme} style={circle}>
      <Button onPress={onPress} modifiers={[buttonStyle('plain'), disabled(busy), accessibilityLabel(label)]}>
        {symbol}
      </Button>
    </Host>
  );
}

export function ToolbarMenu({ label, items, create = false }: { label: string; items: MenuItem[]; create?: boolean }) {
  const scheme = useColorScheme();
  const symbol = useSymbol('ellipsis', true);
  const tokens = useTokens();
  const size = create ? { width: 116, height: control.side } : circle;
  const color = tokens.primaryForeground;
  const trigger = create ? (
    <HStack spacing={control.gap} modifiers={[frame(size), surface('capsule', tokens.primary, tokens.primary)]}>
      <Image systemName="plus" color={color} size={control.inlineGlyph} />
      <Text modifiers={[font({ family: fonts.headingMedium, size: 15 }), foregroundStyle(color)]}>{label}</Text>
      <Image systemName="chevron.down" color={color} size={11} />
    </HStack>
  ) : symbol;
  return (
    <Host colorScheme={scheme} style={size}>
      <Menu label={trigger} modifiers={[buttonStyle('plain'), accessibilityLabel(label)]}>
        {renderMenuItems(items)}
      </Menu>
    </Host>
  );
}

export function FilterMenu({ title, label, items, width, active = false, compactIcon }: {
  title: string;
  label: string;
  items: MenuItem[];
  width: number;
  active?: boolean;
  compactIcon?: SFSymbol;
}) {
  const scheme = useColorScheme();
  const tokens = useTokens();
  const size = { width, height: control.side };
  const color = active ? tokens.primary : tokens.foreground;
  return (
    <Host colorScheme={scheme} style={size}>
      <Menu modifiers={[buttonStyle('plain'), accessibilityLabel(label)]} label={
        <HStack spacing={6} modifiers={[padding({ horizontal: 10 }), frame(size), surface('capsule', tokens.secondary)]}>
          {compactIcon ? <Image systemName={compactIcon} color={color} size={18} /> :
            <Text modifiers={[font({ family: fonts.headingSemibold, size: 14 }), lineLimit(1), minimumScaleFactor(0.9), foregroundStyle(color)]}>
              {title}
            </Text>}
          <Image systemName="chevron.down" size={11} color={active ? color : tokens.mutedForeground} />
        </HStack>
      }>
        {renderMenuItems(items)}
      </Menu>
    </Host>
  );
}
