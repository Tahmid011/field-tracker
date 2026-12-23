import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space, type } from '../ui/theme';

type Props = {
  uri: string; failed: boolean; index: number; count: number;
  select: (index: number) => void; close: () => void; retry: () => void; onError: () => void;
};

function Button({ label, title = label, press, disabled }: {
  label: string; title?: string; press: () => void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    onPress={press} style={({ pressed }) => [styles.button, { opacity: disabled ? 0.35 : pressed ? 0.7 : 1 }]}>
    <Text style={styles.text}>{title}</Text>
  </Pressable>;
}

const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(limit, n));

export default function VisitPhotoViewer({ uri, failed, index, count, select, close, retry, onError }: Props) {
  const [zoom, setZoom] = useState(1);
  // Only the selected page is mounted. A page change resets zoom and pan.
  const controls = useMemo(() => {
    const scale = new Animated.Value(1), offset = new Animated.ValueXY();
    let width = 0, height = 0, x = 0, y = 0, level = 1;
    let startX = 0, startY = 0, distance = 0, pinched = false;
    function move(next: number, dx = x, dy = y) {
      level = Math.min(4, Math.max(1, next));
      x = clamp(dx, width * (level - 1) / 2);
      y = clamp(dy, height * (level - 1) / 2);
      offset.setValue({ x, y });
      scale.setValue(level);
    }
    const gesture = PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.numberActiveTouches > 1 || Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        startX = x; startY = y; distance = 0; pinched = false;
      },
      onPanResponderMove: (event, g) => {
        const [a, b] = event.nativeEvent.touches;
        if (a && b && uri) {
          pinched = true;
          const next = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
          if (distance > 0) move(level * next / distance);
          distance = next;
        } else if (!pinched && level > 1) move(level, startX + g.dx, startY + g.dy);
      },
      onPanResponderRelease: (_, g) => {
        setZoom(level);
        if (pinched || level > 1 || Math.abs(g.dx) < 48 || Math.abs(g.dx) <= Math.abs(g.dy)) return;
        const target = index + (g.dx < 0 ? 1 : -1);
        if (target >= 0 && target < count) select(target);
      },
      onPanResponderTerminate: () => setZoom(level),
    });
    return {
      gesture, transform: [...offset.getTranslateTransform(), { scale }],
      resize(w: number, h: number) { width = w; height = h; move(level); },
      zoomTo(value: number) { move(value); setZoom(level); },
    };
  }, [uri, index, count, select]);

  return <View style={styles.screen}>
    <View style={styles.row}>
      <Text style={styles.text} accessibilityLiveRegion="polite">Photo {index + 1} of {count}</Text>
      <Button label="Close photo" title="Close" press={close} />
    </View>
    <View style={styles.stage} {...controls.gesture.panHandlers}
      onLayout={({ nativeEvent: { layout } }) => controls.resize(layout.width, layout.height)}>
      {uri ? <Animated.Image source={{ uri }} accessibilityLabel={'Visit photo ' + (index + 1)}
        onError={onError} resizeMode="contain" style={[StyleSheet.absoluteFill, { transform: controls.transform }]} />
        : failed ? <>
          <Text style={styles.text}>Photo unavailable</Text>
          <Button label="Retry photo" title="Retry" press={retry} />
        </> : <ActivityIndicator color={colors.card} size="large" accessibilityLabel="Loading photo" />}
    </View>
    <View style={styles.row}>
      <Button label="Previous photo" title="‹" disabled={!index} press={() => select(index - 1)} />
      <Button label="Zoom out" title="−" disabled={!uri || zoom <= 1} press={() => controls.zoomTo(zoom - 1)} />
      <Button label="Reset zoom" title={Math.round(zoom * 100) + '%'} disabled={!uri} press={() => controls.zoomTo(1)} />
      <Button label="Zoom in" title="+" disabled={!uri || zoom >= 4} press={() => controls.zoomTo(zoom + 1)} />
      <Button label="Next photo" title="›" disabled={index === count - 1} press={() => select(index + 1)} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#10141C', paddingTop: (StatusBar.currentHeight ?? 24) + space.sm, paddingBottom: 44 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.md },
  button: { minHeight: 48, minWidth: 48, paddingHorizontal: space.sm, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.md, backgroundColor: '#FFFFFF20' },
  text: { ...type.heading, color: colors.card },
  stage: { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: space.md },
});
