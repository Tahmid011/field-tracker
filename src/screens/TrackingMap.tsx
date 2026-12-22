import React, { useState } from 'react';
import { Platform, TurboModuleRegistry } from 'react-native';
import { mapConfig } from '../config/adminMap';
import { Feedback } from '../ui/controls';

type Props = Omit<React.ComponentProps<typeof import('./ZoneMap').default>, 'styleURL'>;

export default function TrackingMap(props: Props) {
  // Metro can serve new JS to older APKs. MapLibre enforces native bindings at import time.
  const [config] = useState(() => mapConfig(process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY,
    Platform.OS === 'android' && !!TurboModuleRegistry.get('MLRNMapViewModule')));
  if (!config.styleURL) return props.paused ? null : <Feedback>{config.message!}</Feedback>;
  const ZoneMap = require('./ZoneMap').default as typeof import('./ZoneMap').default;
  return <ZoneMap {...props} styleURL={config.styleURL} />;
}
