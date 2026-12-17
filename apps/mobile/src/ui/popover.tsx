// Popover: popover nativo de SwiftUI (en iPhone se adapta a hoja). Contenido RN
// libre dentro de RNHostView.
import { Host, Popover as SwiftPopover, RNHostView } from '@expo/ui/swift-ui';
import type { ReactElement } from 'react';
import { View } from 'react-native';

import { useColorScheme } from '@/theme/theme';

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  children: ReactElement;
  side?: 'top' | 'bottom' | 'leading' | 'trailing';
}

export function Popover({ open, onOpenChange, trigger, children, side = 'bottom' }: PopoverProps) {
  const scheme = useColorScheme();
  return (
    <Host matchContents colorScheme={scheme}>
      <SwiftPopover isPresented={open} onIsPresentedChange={onOpenChange} arrowEdge={side === 'bottom' ? 'top' : side === 'top' ? 'bottom' : side === 'leading' ? 'trailing' : 'leading'}>
        <SwiftPopover.Trigger>
          <RNHostView matchContents>{trigger}</RNHostView>
        </SwiftPopover.Trigger>
        <SwiftPopover.Content>
          <RNHostView matchContents>
            <View className="max-w-80 bg-popover p-3">{children}</View>
          </RNHostView>
        </SwiftPopover.Content>
      </SwiftPopover>
    </Host>
  );
}
