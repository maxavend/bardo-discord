import { SplashScreen } from 'expo-router';
import LottieView from 'lottie-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Settings, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedProps, useFrameCallback, useReducedMotion, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useColorScheme } from '@/theme/theme';
import { WorkspaceMark } from './brand';
import { advanceLaunch, END, TOTAL, launchContentScale, launchHandoff, launchSource } from './launch-motion';

const Motion = Animated.createAnimatedComponent(LottieView);

interface LaunchArtProps {
  ready: boolean;
  onFinish: () => void;
  contentScale: SharedValue<number>;
}

export function LaunchArt({ ready, onFinish, contentScale }: LaunchArtProps) {
  const scheme = useColorScheme();
  const { width, height } = useWindowDimensions();
  const source = useMemo(() => launchSource(scheme, width, height), [scheme, width, height]);
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const still = reduced || failed;
  const [initial] = useState(() => launchHandoff(
    Platform.OS === 'ios' ? Settings.get('BardoLaunchEpoch') : null, Date.now(),
  ));
  const time = useSharedValue(initial);
  const mounted = useSharedValue(false);
  const progress = useAnimatedProps(() => ({ progress: time.value / TOTAL }));

  useFrameCallback(({ timeSincePreviousFrame }) => {
    if (!mounted.value || still || time.value >= END) return;
    const next = advanceLaunch(time.value, timeSincePreviousFrame ?? 0, ready);
    time.set(next);
    contentScale.set(launchContentScale(next));
    if (next === END) scheduleOnRN(onFinish);
  });

  useEffect(() => {
    if (ready && still) onFinish();
  }, [ready, still, onFinish]);

  return (
    <View onLayout={() => {
      mounted.set(true);
      SplashScreen.hideAsync().catch(() => {});
    }} accessibilityLabel="Abriendo Bardo" accessibilityRole="progressbar" accessibilityViewIsModal
      style={StyleSheet.absoluteFill}>
      {still ? (
        <View className="flex-1 items-center justify-center bg-background">
          <WorkspaceMark size={104} />
        </View>
      ) : (
        <Motion source={source} animatedProps={progress} style={StyleSheet.absoluteFill}
          onAnimationFailure={() => setFailed(true)} resizeMode="cover" autoPlay={false} loop={false}
          renderMode="SOFTWARE" />
      )}
    </View>
  );
}
