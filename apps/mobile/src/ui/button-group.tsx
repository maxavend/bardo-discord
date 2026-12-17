// ButtonGroup: botones unidos (radios externos redondos, internos rectos).
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

import { cn } from '@/lib/cn';
import { Text } from './text';

export interface ButtonGroupProps extends ViewProps {
  orientation?: 'horizontal' | 'vertical';
  className?: string;
  children?: ReactNode;
}

export function ButtonGroup({ orientation = 'horizontal', className, children, ...props }: ButtonGroupProps) {
  const items = Children.toArray(children).filter(isValidElement) as ReactElement<{ className?: string }>[];
  const horizontal = orientation === 'horizontal';
  return (
    <View accessibilityRole="toolbar" className={cn(horizontal ? 'flex-row' : 'flex-col', 'self-start items-stretch', className)} {...props}>
      {items.map((child, index) => {
        const first = index === 0;
        const last = index === items.length - 1;
        const joined = cn(
          horizontal
            ? cn(!first && 'rounded-l-none border-l-0', !last && 'rounded-r-none')
            : cn(!first && 'rounded-t-none border-t-0', !last && 'rounded-b-none'),
          child.props.className,
        );
        return cloneElement(child, { key: child.key ?? index, className: joined });
      })}
    </View>
  );
}

export function ButtonGroupText({ className, children, ...props }: ViewProps & { className?: string; children?: ReactNode }) {
  return (
    <View className={cn('flex-row items-center gap-2 rounded-4xl border border-border bg-muted px-2.5', className)} {...props}>
      {typeof children === 'string' ? <Text weight="medium">{children}</Text> : children}
    </View>
  );
}

export function ButtonGroupSeparator({ className }: { className?: string }) {
  return <View className={cn('w-px self-stretch bg-input', className)} />;
}
