import React, { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  Camera, GeoJSONSource, Layer, Map, Marker, type CameraRef, type MapRef, type ViewState,
} from '@maplibre/maplibre-react-native';
import { mapLoadState } from '../config/adminMap';
import { accuracyCircle, cameraFor, coordinate, employeePoints, groupMarkers, labelWidth, type Region } from '../services/trackingClusters';
import type { Located } from '../services/trackingRoster';
import { groupStatus } from '../services/geofenceMonitoring';
import type { ZoneCenter, ZoneShape } from '../types/zone';
import { zoneCamera, zonePolygon } from '../services/zoneGeometry';
import ZoneOverlay, { type ZoneOverlayProps } from './ZoneOverlay';
import Attribution from './MapAttribution';
import { Action, Feedback } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';

type Props = ZoneOverlayProps & {
  markers: Located[]; focusKey: string; styleURL: string; onSelect: (ids: string[]) => void;
  zoneFocus?: ZoneShape; onPick?: (center: ZoneCenter) => void;
  focused?: boolean; accuracyUid?: string;
  onBoundaryTap?: (point: ZoneCenter) => void; onMove?: (index: number) => void; moving?: number;
};

function initialCamera({ markers, zones }: Props) {
  if (markers.length) return cameraFor(markers);
  if (zones.length) return zoneCamera(zones[0]);
  return { center: [0, 0] as [number, number], zoom: 0 };
}

const Points = memo(function Points({ markers, onSelect }: Pick<Props, 'markers' | 'onSelect'>) {
  const data = useMemo(() => employeePoints(markers), [markers]);
  return <GeoJSONSource id="fieldtrack-reports" data={data} onPress={event => {
    event.stopPropagation();
    const ids = event.nativeEvent.features.map(feature => feature.properties?.uid).filter(id => typeof id === 'string');
    if (ids.length) onSelect(ids);
  }}>
    <Layer id="fieldtrack-status" type="circle" paint={{
      'circle-radius': ['case', ['==', ['get', 'outside'], true], 10, 7],
      'circle-stroke-color': colors.card, 'circle-stroke-width': 2,
      'circle-color': ['get', 'color'],
    }} />
  </GeoJSONSource>;
});

// Use Android text for names, including Bengali. Only non-overlapping groups get views.
function NameTag({ members, onSelect }: { members: Located[]; onSelect: Props['onSelect'] }) {
  const first = members[0];
  const { outside, color, label } = groupStatus(members);
  const live = members.filter(row => row.status === 'Live').length;
  const subtitle = members.length > 1
    ? outside ? '! ' + outside + ' outside' : `${live} live · ${members.length - live} stale`
    : label + (live ? '' : ' · stale');

  return <Marker lngLat={coordinate(first)} anchor="bottom" onPress={event => {
    event.stopPropagation();
    onSelect(members.map(row => row.employee.uid));
  }}>
    <View style={[styles.label, { borderColor: color }]} accessible accessibilityRole="button">
      <View style={styles.title}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={styles.name}>{first.employee.displayName}</Text>
        {members.length > 1 && <Text style={styles.more} maxFontSizeMultiplier={1.1}>+{members.length - 1}</Text>}
      </View>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.status,
        { color: outside ? colors.red : colors.text }]}>{subtitle}</Text>
    </View>
  </Marker>;
}

// Only the open editor needs numbered handles. Unchanged points keep their native views.
const Vertex = memo(function Vertex({ point, index, moving, onMove }: {
  point: ZoneCenter; index: number; moving: boolean; onMove?: Props['onMove'];
}) {
  return <Marker lngLat={[point.longitude, point.latitude]} onPress={event => {
    event.stopPropagation();
    onMove?.(index);
  }}>
    <View accessible accessibilityLabel={`Boundary point ${index + 1}`} accessibilityRole={onMove ? 'button' : 'text'}
      style={[styles.vertex, moving && { backgroundColor: colors.text }]}>
      <Text maxFontSizeMultiplier={1.1} style={styles.number}>{index + 1}</Text>
    </View>
  </Marker>;
});

function EmployeeMap(props: Props) {
  const { markers, focusKey, styleURL, onSelect, zones, selectedId, preview, onPick, zoneFocus } = props;
  const { vertices, onBoundaryTap, onMove, moving } = props;
  const editing = !!onPick || !!vertices;
  const accuracy = useMemo(() => {
    const area = !editing && accuracyCircle(markers, props.accuracyUid);
    if (!area) return;
    const color = area.stale ? colors.muted : '#087F8C';
    return { ...area, color, polygon: zonePolygon(area.circle, color) };
  }, [markers, props.accuracyUid, editing]);
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const [state, dispatch] = useReducer(mapLoadState, 'loading');
  const [width, setWidth] = useState(0);
  const { height } = useWindowDimensions();
  const mapHeight = Math.max(320, Math.min(520, height * 0.53));
  const [initial, setInitial] = useState(() => initialCamera(props));
  const [region, setRegion] = useState<Region>();
  const groups = useMemo(() => region && width ? groupMarkers(markers, region, width, mapHeight) : [],
    [markers, region, width, mapHeight]);

  const firstFocus = useRef(focusKey);
  const fitted = useRef(!!markers.length);
  const fittedZone = useRef(!!zones.length);
  const lastZoneFocus = useRef<ZoneShape | undefined>(undefined);
  function updateViewport({ center, bounds }: ViewState) {
    const span = bounds[2] - bounds[0];
    setRegion({ longitude: center[0], latitude: center[1], longitudeDelta: span > 0 ? span : span + 360 });
  }
  function onLoaded() {
    dispatch('loaded');
    // The initial camera can be in place before the first change event.
    const current = map.current;
    current?.getViewState().then(view => {
      if (current === map.current) updateViewport(view);
    }).catch(() => {
      if (current === map.current) dispatch('error');
    });
  }
  const latest = useRef(markers);
  useEffect(() => { latest.current = markers; }, [markers]);
  useEffect(() => {
    if (state !== 'ready') return;
    const requested = zoneFocus && zoneFocus !== lastZoneFocus.current;
    if (!requested && (fitted.current || editing || (!markers.length && (!zones.length || fittedZone.current)))) return;
    lastZoneFocus.current = zoneFocus;
    // A zone snapshot can arrive before the initial employee locations.
    fitted.current = !!requested || !!markers.length;
    fittedZone.current = true;
    const target = requested ? zoneCamera(zoneFocus) : markers.length ? cameraFor(markers) : zoneCamera(zones[0]);
    camera.current?.setStop({ ...target, duration: 0 }).catch(() => dispatch('error'));
  }, [state, zoneFocus, markers, zones, editing]);
  useEffect(() => {
    if (state !== 'ready' || firstFocus.current === focusKey) return;
    if (editing) {
      firstFocus.current = focusKey;
      return;
    }
    // Debounce search. A GPS snapshot alone should never take the camera away from the admin.
    const timer = setTimeout(() => {
      firstFocus.current = focusKey;
      if (latest.current.length) {
        camera.current?.setStop({ ...cameraFor(latest.current), duration: 0 }).catch(() => dispatch('error'));
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [focusKey, state, editing]);

  useEffect(() => {
    if (state !== 'loading') return;
    const timer = setTimeout(() => dispatch('timeout'), 15000);
    return () => clearTimeout(timer);
  }, [state]);

  if (state === 'failed') return <View style={styles.panel}>
    <Feedback tone="error">Could not load the map. Check your connection or use List View for employee reports.</Feedback>
    <Action secondary label="Retry map" onPress={() => {
      firstFocus.current = focusKey;
      setInitial(preview ? zoneCamera(preview) : initialCamera(props));
      setRegion(undefined);
      dispatch('retry');
    }} />
  </View>;

  return <View style={styles.panel}>
    <View style={[styles.frame, { height: mapHeight }]} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <Map ref={map} style={StyleSheet.absoluteFill} mapStyle={styleURL} androidView="texture" attribution
        touchRotate={false} touchPitch={false}
        onDidFinishLoadingMap={onLoaded} onDidFailLoadingMap={() => dispatch('error')}
        onPress={onBoundaryTap && (({ nativeEvent }) => {
          if ('features' in nativeEvent) return;
          const [longitude, latitude] = nativeEvent.lngLat;
          onBoundaryTap({ latitude, longitude });
        })}
        onLongPress={onPick && (({ nativeEvent: { lngLat } }) => {
          onPick({ longitude: lngLat[0], latitude: lngLat[1] });
        })}
        onRegionDidChange={({ nativeEvent }) => {
          if (nativeEvent.userInteraction) fitted.current = true;
          updateViewport(nativeEvent);
        }}>
        <Camera ref={camera} initialViewState={initial} maxZoom={19} />
        <ZoneOverlay zones={zones} selectedId={selectedId} preview={preview} vertices={vertices} />
        {accuracy && <GeoJSONSource id="selected-fix-accuracy" data={accuracy.polygon}>
          <Layer id="accuracy-area" type="fill" paint={{ 'fill-color': accuracy.color, 'fill-opacity': 0.16 }} />
          <Layer id="accuracy-edge" type="line" paint={{ 'line-color': accuracy.color, 'line-width': 2 }} />
        </GeoJSONSource>}
        <Points markers={markers} onSelect={onSelect} />
        {vertices?.map((point, index) => <Vertex key={index} index={index} point={point}
          moving={moving === index} onMove={onMove} />)}
        {groups.map(members => <NameTag key={members[0].employee.uid} members={members} onSelect={onSelect} />)}
      </Map>
      {onPick && <View pointerEvents="none" style={styles.target}>
        <View style={styles.cross} />
        <View style={[styles.cross, { transform: [{ rotate: '90deg' }] }]} />
      </View>}
    </View>
    <Attribution />
    {state === 'slow' && <Feedback>Map tiles are taking longer than expected. Check your connection or use List View.</Feedback>}
    {onPick && <Action secondary icon="pin" label="Use map center" disabled={!region}
      onPress={() => map.current?.getCenter().then(([longitude, latitude]) => onPick({ latitude, longitude }))
        .catch(() => dispatch('error'))} />}
    {!!markers.length && !editing && <>
      {accuracy && <>
        <Text style={type.caption}>{accuracy.stale ? 'Stale fix · ' : ''}
          {accuracy.legacy ? 'Stored' : 'Reported'} accuracy radius · {accuracy.circle.radiusMeters} m</Text>
        <Action secondary icon="gps" label="Fit accuracy circle" onPress={() =>
          camera.current?.setStop({ ...zoneCamera(accuracy.circle), duration: 0 }).catch(() => dispatch('error'))} />
      </>}
      <Text style={type.caption}>Tap a name or dot for details. Zoom in to separate nearby names or tap a group to choose an employee.</Text>
      {props.focused && !!zones.length && <Action secondary label="Fit employee and zones" onPress={() => {
        let [west, south] = coordinate(markers[0]);
        let east = west, north = south;
        for (const zone of zones) {
          const target = zoneCamera(zone);
          if (!('bounds' in target) || !target.bounds) continue;
          const { bounds } = target;
          west = Math.min(west, bounds[0]); east = Math.max(east, bounds[2]);
          south = Math.min(south, bounds[1]); north = Math.max(north, bounds[3]);
        }
        camera.current?.setStop({ bounds: [west, south, east, north], padding: { top: 74, bottom: 40, left: 40, right: 40 },
          duration: 0 }).catch(() => dispatch('error'));
      }} />}
      <Action secondary icon="gps" label={`Fit all locations (${markers.length})`} disabled={!width}
        onPress={() => camera.current?.setStop({ ...cameraFor(markers), duration: 0 }).catch(() => dispatch('error'))} />
    </>}
  </View>;
}

export default memo(EmployeeMap);

const styles = StyleSheet.create({
  panel: { gap: space.sm },
  vertex: { minWidth: 27, height: 27, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.pill, backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.card },
  number: { color: colors.card, fontSize: 12, fontWeight: '800' },
  frame: { overflow: 'hidden', backgroundColor: colors.border, borderRadius: radius.lg },
  target: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  cross: { position: 'absolute', width: 24, height: 4, backgroundColor: colors.text,
    borderColor: colors.card, borderWidth: 1, borderRadius: 2 },
  label: { maxWidth: labelWidth - 4, marginBottom: 10, backgroundColor: colors.card, paddingHorizontal: space.sm,
    paddingVertical: 3, borderWidth: 1.5, borderRadius: radius.sm, alignItems: 'center' },
  title: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  name: { ...type.label, flexShrink: 1, fontSize: 13, lineHeight: 17 },
  more: { ...type.link, fontSize: 12 },
  status: { fontSize: 11, fontWeight: '700', lineHeight: 15 },
});
