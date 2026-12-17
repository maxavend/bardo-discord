// Marca de Bardo (assets/brand de la web): símbolo pequeño (onda + renglón en
// tinta, punto en --punto) y renglón vacío para estados vacíos.
import Svg, { Path } from 'react-native-svg';

import { useTokens } from '@/theme/theme';

export const WAVE = 'M50.74 117.81 C54.52 112.77 57.44 108 60.21 104.2 C62.97 100.43 65.32 97.49 67.7 95.92 C70.11 94.32 72.32 93.1 77 93.1 C83.48 93.1 86.31 95.24 90.6 99.11 C94.94 103.02 99.65 109.6 106.87 116.3 C114.11 123.03 125.09 129.1 139 129.1 C150.22 129.1 159.62 125.31 166.69 121.08 C173.81 116.82 179.19 112.46 184.09 109.66 C189.03 106.84 193.04 105.1 199 105.1 C204.67 105.1 210.33 105.1 216 105.1 A14.1 14.1 0 0 0 216 76.9 C210.33 76.9 204.67 76.9 199 76.9 C187.27 76.9 177.39 80.5 169.88 84.79 C162.34 89.1 156.73 93.62 151.96 96.48 C147.15 99.36 143.78 100.9 139 100.9 C133.31 100.9 130.87 98.97 126.63 95.03 C122.36 91.06 117.52 84.31 110.02 77.56 C102.48 70.76 91.18 64.9 77 64.9 C67.4 64.9 58.54 67.5 51.83 71.95 C45.08 76.42 40.25 81.74 36.5 86.86 C32.78 91.96 29.88 96.69 27.26 100.19 A14.68 14.68 0 0 0 50.74 117.81 Z';
export const LINE = 'M39 150.9 H140 A14.1 14.1 0 0 1 140 179.1 H39 A14.1 14.1 0 0 1 39 150.9 Z';
const DOT = 'M231 165 A27 27 0 1 1 177 165 A27 27 0 1 1 231 165 Z';

export function WorkspaceMark({ size = 22, accessibilityLabel }: { size?: number; accessibilityLabel?: string }) {
  const tokens = useTokens();
  return (
    <Svg width={size} height={size} viewBox="20.5 20.5 215 215" accessible={Boolean(accessibilityLabel)} accessibilityLabel={accessibilityLabel}>
      <Path d={WAVE} fill={tokens.foreground} />
      <Path d={LINE} fill={tokens.foreground} />
      <Path d={DOT} fill={tokens.punto} />
    </Svg>
  );
}

export function RenglonVacio({ width = 96, color }: { width?: number; color?: string }) {
  const tokens = useTokens();
  return (
    <Svg width={width} height={width / 4} viewBox="0 0 96 24" accessible={false}>
      <Path
        d="M4 13 C7 8 9.5 6 12 6 C15.5 6 17 17 21 17 C24.5 17 26 10 29 10 C31.5 10 33 14.5 35 14.5 C37 14.5 38 12 40 12 L92 12"
        fill="none"
        stroke={color ?? tokens.mutedForeground}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function DiscordMark({ size = 18, color }: { size?: number; color?: string }) {
  const tokens = useTokens();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Path
        fill={color ?? tokens.primaryForeground}
        d="M19.27 5.33A17.6 17.6 0 0 0 15 4l-.2.4a12 12 0 0 1 3.6 1.8 13.6 13.6 0 0 0-12.8 0A12 12 0 0 1 9.2 4.4L9 4a17.6 17.6 0 0 0-4.27 1.33C2.03 9.36 1.3 13.3 1.66 17.18A17.8 17.8 0 0 0 7 19.9l1.15-1.87a11 11 0 0 1-1.8-.87l.44-.34a12.7 12.7 0 0 0 10.42 0l.44.34c-.57.34-1.17.63-1.8.87L17 19.9a17.8 17.8 0 0 0 5.34-2.72c.43-4.5-.72-8.4-3.07-11.85ZM8.68 15.1c-1.03 0-1.88-.95-1.88-2.11s.83-2.11 1.88-2.11 1.9.95 1.88 2.11c0 1.16-.83 2.11-1.88 2.11Zm6.64 0c-1.03 0-1.88-.95-1.88-2.11s.83-2.11 1.88-2.11 1.9.95 1.88 2.11c0 1.16-.82 2.11-1.88 2.11Z"
      />
    </Svg>
  );
}
