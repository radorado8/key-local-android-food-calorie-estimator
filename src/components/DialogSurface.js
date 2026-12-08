import React, { forwardRef } from 'react';
import { View } from 'react-native';

// Android keeps its opaque dialog surfaces and existing backdrop styling.
const DialogSurface = forwardRef(function DialogSurface({ as: Component = View, material = 'glass', ...props }, ref) {
  return <Component ref={ref} {...props} />;
});
export const DialogBackdrop = DialogSurface;
export default DialogSurface;
