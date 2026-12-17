// «En este documento» (ReaderOutline.jsx de la web, versión móvil): un botón
// que despliega las secciones; el chevron gira 180° en 150 ms. La sección
// actual se marca con fondo primario al 8 % y peso 600.
import { ChevronDown, List } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easing, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { radius } from '@/theme/tokens';
import { Icon, Text } from '@/ui';

import type { ReaderSection } from '../model/reader-model';

export interface ReaderOutlineProps {
  sections: ReaderSection[];
  current: number;
  onJump: (index: number) => void;
}

const listEnter = FadeIn.duration(duration.quick).easing(easing.smoothOut).reduceMotion(ReduceMotion.System);
const listExit = FadeOut.duration(duration.micro).easing(easing.ease).reduceMotion(ReduceMotion.System);

export function ReaderOutline({ sections, current, onJump }: ReaderOutlineProps) {
  const tokens = useTokens();
  const motion = useMotion();
  const [expanded, setExpanded] = useState(false);
  const rotation = useSharedValue(0);
  useEffect(() => {
    rotation.value = withTiming(expanded ? 180 : 0, motion.timing(duration.quick, easing.smoothOut));
  }, [expanded, motion, rotation]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  const topLevel = sections.reduce((level, section) => Math.min(level, section.level), 3);

  return (
    <View accessibilityRole="menu" accessibilityLabel="En este documento" style={{ marginTop: 20 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(value => !value)}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingRight: 8 }}
      >
        <Icon as={List} size={16} color="mutedForeground" />
        <Text variant="small" weight="medium" tone="muted">En este documento</Text>
        <Animated.View style={chevron}>
          <Icon as={ChevronDown} size={14} color="mutedForeground" />
        </Animated.View>
      </Pressable>
      {expanded ? (
        <Animated.View entering={listEnter} exiting={listExit} style={{ gap: 2, paddingBottom: 4 }}>
          {sections.map((section, index) => {
            const active = index === current;
            return (
              <Pressable
                key={index}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setExpanded(false);
                  onJump(index);
                }}
                style={({ pressed }) => ({
                  minHeight: 40,
                  justifyContent: 'center',
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  marginLeft: section.level > topLevel ? 14 : 0,
                  borderRadius: radius.md,
                  backgroundColor: active ? tokens.primary10 : pressed ? tokens.muted : 'transparent',
                })}
              >
                <Text variant="small" weight={active ? 'semibold' : 'regular'} tone={active ? 'default' : 'muted'} numberOfLines={2}>
                  {section.label}
                </Text>
              </Pressable>
            );
          })}
        </Animated.View>
      ) : null}
    </View>
  );
}
