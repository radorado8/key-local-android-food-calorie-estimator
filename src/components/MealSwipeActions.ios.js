import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const actionWidth = 82;
const swipeThreshold = 10;
let closeOpenRow;

export default function MealSwipeActions({ actions, children }) {
  const width = actions.length * actionWidth;
  const offset = useRef(new Animated.Value(0)).current;
  const revealed = useRef(false);
  const startedOpen = useRef(false);
  const [open, setOpen] = useState(false);

  const gesture = useMemo(() => {
    function settle(nextOpen) {
      if (nextOpen && closeOpenRow !== close) closeOpenRow?.();
      if (nextOpen) closeOpenRow = close;
      else if (closeOpenRow === close) closeOpenRow = undefined;
      revealed.current = nextOpen;
      setOpen(nextOpen);
      Animated.timing(offset, { toValue: nextOpen ? -width : 0, duration: 170, useNativeDriver: true }).start();
    }
    function close() { settle(false); }
    const responder = PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
        Math.abs(dx) > swipeThreshold && Math.abs(dx) > Math.abs(dy) * 1.5 && (dx < 0 || revealed.current),
      onPanResponderGrant: () => {
        if (closeOpenRow !== close) closeOpenRow?.();
        offset.stopAnimation();
        startedOpen.current = revealed.current;
      },
      onPanResponderMove: (_, { dx }) => {
        const start = startedOpen.current ? -width : 0;
        offset.setValue(Math.min(0, Math.max(-width, start + dx)));
      },
      onPanResponderRelease: (_, { dx, vx }) => {
        settle(startedOpen.current ? dx < 30 && vx < 0.5 : dx < -36 || vx < -0.5);
      },
      onPanResponderTerminate: close,
    });
    return { responder, close };
  }, [offset, width]);

  useEffect(() => () => {
    if (closeOpenRow === gesture.close) closeOpenRow = undefined;
    offset.stopAnimation();
  }, [gesture, offset]);

  return (
    <View style={styles.row}>
      <Animated.View {...gesture.responder.panHandlers} style={{ transform: [{ translateX: offset }] }}>
        {children}
      </Animated.View>
      <Animated.View style={[styles.actions, { width, transform: [{ translateX: Animated.add(offset, width) }] }]}
        pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open}>
        {actions.map(action => (
          <Pressable key={action.key} accessibilityRole="button" accessibilityLabel={action.label}
            style={[styles.action, { backgroundColor: action.color }]}
            onPress={() => { gesture.close(); action.onPress(); }}>
            <Ionicons name={action.icon} size={21} color="white" />
            <Text numberOfLines={2} style={styles.label}>{action.label}</Text>
          </Pressable>
        ))}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { overflow: 'hidden', borderRadius: 16 },
  actions: { position: 'absolute', top: 0, right: 0, bottom: 0, flexDirection: 'row' },
  action: { width: actionWidth, alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  label: { color: 'white', textAlign: 'center', fontSize: 11, fontWeight: '700' },
});
