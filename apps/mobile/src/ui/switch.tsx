import { Switch as SystemSwitch } from 'react-native';

import { useTokens } from '@/theme/theme';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  size?: 'default' | 'sm';
  accessibilityLabel?: string;
  className?: string;
}

export function Switch({ checked, onCheckedChange, disabled, size, accessibilityLabel, className }: SwitchProps) {
  const tokens = useTokens();
  return (
    <SystemSwitch
      accessibilityLabel={accessibilityLabel}
      className={className}
      disabled={disabled}
      value={checked}
      onValueChange={onCheckedChange}
      trackColor={{ true: tokens.primary }}
      style={size === 'sm' ? { transform: [{ scale: 0.9 }] } : undefined}
    />
  );
}
