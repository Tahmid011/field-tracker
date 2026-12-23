import React, { useEffect, useMemo, useReducer, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map, type CameraRef, type MapRef } from '@maplibre/maplibre-react-native';
import type { AttendanceLocation } from '../types/attendance';
import { mapLoadState } from '../config/adminMap';
import { visitAccuracy } from '../services/visitLocation';
import { zoneCamera, zonePolygon } from '../services/zoneGeometry';
import { Action, Feedback } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import Attribution from './MapAttribution';

export default function VisitMap({ location, styleURL }: { location: AttendanceLocation; styleURL: string }) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [state, dispatch] = useReducer(mapLoadState, 'loading');
  const { latitude, longitude } = location;
  const accuracy = visitAccuracy(location);
  const initial = useMemo(() => zoneCamera({ latitude, longitude, radiusMeters: Math.max(45, accuracy ?? 0) }),
    [latitude, longitude, accuracy]);
  const circle = useMemo(() => accuracy && zonePolygon({ latitude, longitude, radiusMeters: accuracy }, colors.primary),
    [latitude, longitude, accuracy]);
  const point = useMemo(() => ({ type: 'Point' as const, coordinates: [longitude, latitude] }), [latitude, longitude]);
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = setTimeout(() => dispatch('timeout'), 15000);
    return () => clearTimeout(timer);
  }, [state]);

  async function zoomBy(change: number) {
    try {
      const zoom = await map.current?.getZoom();
      if (zoom !== undefined) await camera.current?.setStop({ zoom: Math.max(0, Math.min(19, zoom + change)), duration: 180 });
    } catch { dispatch('error'); }
  }
  if (state === 'failed') return <>
    <Feedback tone="error">Could not load the visit map. Check your connection and retry.</Feedback>
    <Action secondary label="Retry map" onPress={() => dispatch('retry')} />
  </>;
  return <>
    <View style={styles.frame}>
      <Map ref={map} style={StyleSheet.absoluteFill} mapStyle={styleURL} androidView="texture" attribution
        touchRotate={false} touchPitch={false} onDidFinishLoadingMap={() => dispatch('loaded')}
        onDidFailLoadingMap={() => dispatch('error')}>
        <Camera ref={camera} initialViewState={initial} maxZoom={19} />
        {!!circle && <GeoJSONSource id="visit-accuracy" data={circle}>
          <Layer id="visit-area" type="fill" paint={{ 'fill-color': colors.accent, 'fill-opacity': 0.16 }} />
          <Layer id="visit-edge" type="line" paint={{ 'line-color': colors.primary, 'line-width': 2 }} />
        </GeoJSONSource>}
        <GeoJSONSource id="visit" data={point}>
          <Layer id="visit-point" type="circle" paint={{ 'circle-radius': 9, 'circle-color': colors.primary,
            'circle-stroke-color': colors.card, 'circle-stroke-width': 3 }} />
        </GeoJSONSource>
      </Map>
    </View>
    <Attribution />
    {state === 'loading' && <Text style={type.caption}>Loading visit map…</Text>}
    {state === 'slow' && <Text style={type.caption}>Map tiles are delayed. Check your connection.</Text>}
    <View style={styles.row}>
      <Action secondary label="−" onPress={() => void zoomBy(-1)} />
      <View style={styles.fill}>
        <Action secondary icon="pin" label="Recenter" onPress={() =>
          camera.current?.setStop({ ...initial, duration: 200 }).catch(() => dispatch('error'))} />
      </View>
      <Action secondary label="+" onPress={() => void zoomBy(1)} />
    </View>
  </>;
}

const styles = StyleSheet.create({
  frame: { flex: 1, overflow: 'hidden', borderRadius: radius.lg, backgroundColor: colors.border },
  row: { flexDirection: 'row', gap: space.sm },
  fill: { flex: 1 },
});
