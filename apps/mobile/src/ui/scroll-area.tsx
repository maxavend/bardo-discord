// ScrollArea (scroll-area.tsx): en iPhone es un ScrollView nativo con el
// recorte de teclado y el inset del hub; se exporta para mantener la API.
import { forwardRef, type ComponentRef } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';

import { cn } from '@/lib/cn';

export interface ScrollAreaProps extends ScrollViewProps {
  className?: string;
  contentContainerClassName?: string;
}

export const ScrollArea = forwardRef<ComponentRef<typeof ScrollView>, ScrollAreaProps>(function ScrollArea(
  { className, contentContainerClassName, keyboardShouldPersistTaps = 'handled', ...props },
  ref,
) {
  return (
    <ScrollView
      ref={ref}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      keyboardDismissMode="interactive"
      contentInsetAdjustmentBehavior="automatic"
      className={cn('flex-1', className)}
      contentContainerClassName={contentContainerClassName}
      {...props}
    />
  );
});
