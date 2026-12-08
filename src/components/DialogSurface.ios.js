import React, { forwardRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import { useSettings } from '../state/SettingsContext';

const SystemMaterial = requireNativeViewManager('CaloriesPlatform');

const DialogSurface = forwardRef(function DialogSurface({ as: Component = View, material = 'glass', style, children, ...props }, ref) {
  const { theme } = useSettings();
  const baseStyle = typeof style === 'function' ? style({ pressed: false }) : style;
  const radius = StyleSheet.flatten(baseStyle)?.borderRadius ?? 16;
  const surfaceStyle = typeof style === 'function'
    ? state => [style(state), styles.surface]
    : [style, styles.surface];
  return <Component ref={ref} {...props} style={surfaceStyle}>
    <SystemMaterial pointerEvents="none" accessible={false} accessibilityElementsHidden
      dialogMaterial contentMaterial={material === 'regular'} dialogDark={theme === 'dark'} dialogRadius={radius} style={StyleSheet.absoluteFill} />
    {children}
  </Component>;
});

export const DialogBackdrop = forwardRef(function DialogBackdrop({ as: Component = View, style, ...props }, ref) {
  return <Component ref={ref} {...props} style={[style, styles.backdrop]} />;
});

const styles = StyleSheet.create({
  surface: { backgroundColor: 'transparent', overflow: 'hidden' },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.25)' },
});

export default DialogSurface;
