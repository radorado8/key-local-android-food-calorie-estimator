import { useState } from 'react';
import { Platform } from 'react-native';

export default function useTranslucentHeader() {
  const [height, setHeight] = useState(0);
  const enabled = Platform.OS === 'ios';
  return {
    height,
    onLayout: enabled ? event => setHeight(event.nativeEvent.layout.height) : undefined,
    overlap: enabled ? { marginBottom: -height, zIndex: 2 } : undefined,
  };
}
