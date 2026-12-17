// IconButton (activity-app/src/components/ui/icon-button.jsx): acción secundaria
// con ícono. `label` es el nombre accesible y el tooltip — en iPhone el tooltip
// aparece con pulsación larga (no hay hover).
import { Ellipsis, type LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';
import { forwardRef, useState } from 'react';

import { cn } from '@/lib/cn';
import { Button, buttonVariants, iconSize, type ButtonProps, type ButtonSize } from './button';
import { Icon } from './icon';
import type { PressableRef } from './pressable';
import { Tooltip } from './tooltip';

type IconSize = Extract<ButtonSize, `icon${string}`>;

// La acción y VoiceOver pertenecen al Menu de SwiftUI. No anidar otro botón.
export function MenuIcon({ icon = Ellipsis, size = 'icon-sm', active = false, secondary = false }: {
  icon?: LucideIcon;
  size?: IconSize;
  active?: boolean;
  secondary?: boolean;
}) {
  return (
    <View className={buttonVariants({ size, variant: secondary ? 'secondary' : 'ghost', className: cn('rounded-full', active && 'bg-accent') })}>
      <Icon as={icon} size={iconSize[size]} color={active ? 'accentForeground' : 'foreground'} />
    </View>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, 'accessibilityLabel' | 'size'> {
  size?: IconSize;
  label: string;
  tooltipSide?: 'top' | 'bottom';
}

export const IconButton = forwardRef<PressableRef, IconButtonProps>(function IconButton(
  { label, children, variant = 'ghost', size = 'icon-sm', tooltipSide = 'bottom', className, onLongPress, ...props },
  ref,
) {
  const [tip, setTip] = useState(false);
  return (
    <Tooltip content={label} open={tip} onOpenChange={setTip} side={tooltipSide}>
      <Button
        ref={ref}
        variant={variant}
        size={size}
        accessibilityLabel={label}
        className={cn('rounded-full', className)}
        onLongPress={event => {
          setTip(true);
          onLongPress?.(event);
        }}
        {...props}
      >
        {children}
      </Button>
    </Tooltip>
  );
});
