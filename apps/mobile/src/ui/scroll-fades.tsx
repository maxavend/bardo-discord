import { View, type ScrollViewProps } from 'react-native';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { useTokens } from '@/theme/theme';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

type FadeProps = {
  horizontal?: boolean;
  offset: SharedValue<number>;
  viewport: SharedValue<number>;
  content: SharedValue<number>;
  color: string;
};

// Solo para scrolls internos sin barra de navegación. El borde de las pantallas
// principales lo gestiona iOS. Cada sombra se retira al revelar el último píxel.
function Edge({ horizontal, offset, viewport, content, color, end }: FadeProps & { end: boolean }) {
  const depth = horizontal ? 22 : 18;
  const opacity = useAnimatedStyle(() => {
    const range = content.value - viewport.value;
    const distance = end ? range - offset.value : offset.value;
    return { opacity: viewport.value > 0 && range > 0.5 ? Math.min(1, Math.max(0, distance / depth)) : 0 };
  });
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden
      style={[{ position: 'absolute' }, horizontal
        ? { width: depth, top: 0, bottom: 0, ...(end ? { right: 0 } : { left: 0 }) }
        : { height: depth, left: 0, right: 0, ...(end ? { bottom: 0 } : { top: 0 }) }, opacity]}>
      <Svg width="100%" height="100%" accessible={false}>
        <Defs>
          <LinearGradient id="fade" x1={horizontal && end ? '100%' : '0%'} y1={!horizontal && end ? '100%' : '0%'}
            x2={horizontal && !end ? '100%' : '0%'} y2={!horizontal && !end ? '100%' : '0%'}>
            <Stop offset="0" stopColor={color} stopOpacity={0.98} />
            <Stop offset="0.55" stopColor={color} stopOpacity={0.32} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#fade)" />
      </Svg>
    </Animated.View>
  );
}

export function ScrollFades(props: FadeProps) {
  return <><Edge {...props} end={false} /><Edge {...props} end /></>;
}

// Las hojas miden la posición del contenedor respecto de su cabecera.
// Las dimensiones del contenido pertenecen al scroll, nunca a la superposición.
export function FadingScrollView({
  horizontal, style, onLayout, onContentSizeChange, ...rest
}: Omit<ScrollViewProps, 'onScroll' | 'scrollEventThrottle'>) {
  const tokens = useTokens();
  const offset = useSharedValue(0);
  const content = useSharedValue(0);
  const viewport = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler(event => {
    offset.value = horizontal ? event.contentOffset.x : event.contentOffset.y;
  });
  return (
    <View style={[horizontal ? undefined : { flexGrow: 1, flexShrink: 1 }, style]}
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        viewport.value = horizontal ? width : height;
        onLayout?.(event);
      }}>
      <Animated.ScrollView {...rest} horizontal={horizontal} scrollEventThrottle={16} onScroll={onScroll}
        onContentSizeChange={(width, height) => {
          content.value = horizontal ? width : height;
          onContentSizeChange?.(width, height);
        }} />
      <ScrollFades horizontal={!!horizontal} offset={offset} content={content} viewport={viewport}
        color={horizontal ? tokens.background : tokens.popover} />
    </View>
  );
}
