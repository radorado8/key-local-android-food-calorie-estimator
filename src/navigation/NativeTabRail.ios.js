import React, { useCallback, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Tabs } from 'react-native-screens';
import { applyNativeTabSelection, nativeContentFrame, nativeTabRoutes } from './nativeTabState';
import { useSettings } from '../state/SettingsContext';

const symbols = { Scanner: 'house', History: 'list.bullet', Favorites: 'heart', Analytics: 'chart.bar', Settings: 'gearshape' };
const TabOverlay = requireNativeViewManager('CaloriesPlatform');

// The native tab controller owns bar placement and camera avoidance. Its screens
// measure the content-safe rectangle; our persistent JS panes stay in one host,
// so changing native tabs or folding never remounts the dashboard or its dialogs.
function ContentBounds({ screenKey, activeKey, report, backgroundColor }) {
  const ref = useRef(null);
  const measure = useCallback(() => {
    if (screenKey !== activeKey) return;
    ref.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) report(screenKey, { x, y, width, height });
    });
  }, [screenKey, activeKey, report]);
  React.useLayoutEffect(() => {
    measure();
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [measure]);
  return <SafeAreaProvider style={[styles.fill, { backgroundColor }]}>
    <SafeAreaView edges={['left', 'right', 'top', 'bottom']} style={styles.fill}>
      <View ref={ref} collapsable={false} style={styles.fill} onLayout={measure} />
    </SafeAreaView>
  </SafeAreaProvider>;
}

export default function NativeTabRail({ state, navigation, descriptors, hidden, split, detailKey, onGeometry, children }) {
  const { colors, theme } = useSettings();
  const root = useRef(null);
  const [frame, setFrame] = useState(null);
  const [provenance, setProvenance] = useState(0);
  const { routes, active } = nativeTabRoutes(state, split, detailKey);
  const [windowWidth, setWindowWidth] = useState(0);
  const [windowHeight, setWindowHeight] = useState(0);
  // Preserve the existing split/sidebar geometry on Duo and iPad. On phones,
  // scrollable content extends behind UIKit's floating bar for real glass blur.
  const glassOverlay = !Platform.isPad && !split && windowWidth > 0 && windowWidth < 600 && Number.parseInt(Platform.Version, 10) >= 26;
  const bottomInset = glassOverlay && frame ? Math.max(0, windowHeight - frame.top - frame.height) : 0;
  const activeRef = useRef(active.key);
  activeRef.current = active.key;
  const report = useCallback((key, bounds) => {
    if (key !== activeRef.current) return;
    root.current?.measureInWindow((x, y) => {
      if (key !== activeRef.current) return;
      const next = nativeContentFrame(bounds, { x, y });
      if (!next) return;
      setFrame(previous => previous && Object.keys(next).every(k => Math.abs(previous[k] - next[k]) < .5) ? previous : next);
    });
  }, []);
  React.useLayoutEffect(() => {
    if (windowWidth > 0 && frame) onGeometry({ windowWidth, contentLeft: frame.left });
  }, [windowWidth, frame?.left, onGeometry]);
  const select = event => {
    const { provenance: revision } = event.nativeEvent;
    setProvenance(revision);
    applyNativeTabSelection(state, navigation, event.nativeEvent);
  };
  return <View ref={root} collapsable={false} style={[styles.fill, { backgroundColor: colors.bg }]} onLayout={event => {
    setWindowWidth(event.nativeEvent.layout.width);
    setWindowHeight(event.nativeEvent.layout.height);
  }}>
    {frame && <View style={[styles.content, frame, { zIndex: glassOverlay ? 0 : 2 }, glassOverlay && { height: frame.height + bottomInset }]}>
      <SafeAreaProvider style={styles.fill}>{children({ bottomInset })}</SafeAreaProvider>
    </View>}
    <TabOverlay passthroughContent={glassOverlay} style={[StyleSheet.absoluteFill, { zIndex: 1 }]}>
    <Tabs.Host style={styles.fill} nativeContainerStyle={{ backgroundColor: glassOverlay ? 'transparent' : colors.bg }} navStateRequest={{ selectedScreenKey: active.key, baseProvenance: provenance }}
      onTabSelected={select} tabBarHidden={hidden} colorScheme={theme === 'dark' ? 'dark' : 'light'}
      ios={{ tabBarControllerMode: 'tabBar', tabBarMinimizeBehavior: 'never', tabBarTintColor: colors.active }}>
      {/* UIKit owns the bar background and blur, including accessibility preferences. */}
      {routes.map(route => <Tabs.Screen key={route.key} screenKey={route.key} style={{ backgroundColor: glassOverlay ? 'transparent' : colors.bg }} title={descriptors[route.key].options.title || route.name}
        ios={{ icon: { type: 'sfSymbol', name: symbols[route.name] || 'circle' }, standardAppearance: { stacked: { normal: { tabBarItemIconColor: colors.inactive, tabBarItemTitleFontColor: colors.inactive } } } }}>
        <ContentBounds screenKey={route.key} activeKey={active.key} report={report} backgroundColor={glassOverlay ? 'transparent' : colors.bg} />
      </Tabs.Screen>)}
    </Tabs.Host>
    </TabOverlay>
  </View>;
}
const styles = StyleSheet.create({ fill: { flex: 1, minWidth: 1, minHeight: 1 }, content: { position: 'absolute', overflow: 'hidden' } });
