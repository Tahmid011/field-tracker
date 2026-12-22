import React, { memo, useMemo } from 'react';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import type { FeatureCollection, LineString, Point, Polygon } from 'geojson';
import type { Zone, ZoneCenter, ZoneShape } from '../types/zone';
import { boundary, zonePolygon } from '../services/zoneGeometry';
import { colors } from '../ui/theme';

export type ZoneOverlayProps = { zones: Zone[]; selectedId?: string; preview?: ZoneShape; vertices?: ZoneCenter[] };

export default memo(function ZoneOverlay({ zones, selectedId, preview, vertices }: ZoneOverlayProps) {
  const editing = !!preview || !!vertices;
  const saved = useMemo<FeatureCollection<Polygon>>(() => ({
    type: 'FeatureCollection',
    features: zones.filter(zone => zone.id !== selectedId || !editing).map(zone =>
      zonePolygon(zone, zone.id === selectedId ? colors.primary : zone.active ? '#1865B1' : colors.muted)),
  }), [zones, selectedId, editing]);
  const draft = useMemo<FeatureCollection<Polygon | Point | LineString>>(() => {
    const features: FeatureCollection<Polygon | Point | LineString>['features'] = [];
    if (preview) {
      features.push(zonePolygon(preview, colors.primary));
      if (preview.type !== 'polygon') features.push({ type: 'Feature', properties: {},
        geometry: { type: 'Point', coordinates: [preview.longitude, preview.latitude] } });
    } else if (vertices && vertices.length >= 2) {
      const line = boundary(vertices);
      if (line.length >= 3) line.push(line[0]);
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
    }
    return { type: 'FeatureCollection', features };
  }, [preview, vertices]);
  return <>
    <GeoJSONSource id="company-zones" data={saved}>
      <Layer id="zone-areas" type="fill" paint={{ 'fill-color': ['get', 'color'], 'fill-opacity': 0.1 }} />
      <Layer id="zone-edges" type="line" paint={{ 'line-color': ['get', 'color'], 'line-width': 2 }} />
    </GeoJSONSource>
    <GeoJSONSource id="zone-preview" data={draft}>
      <Layer id="zone-draft-area" type="fill" paint={{ 'fill-color': colors.primary, 'fill-opacity': 0.15 }} />
      <Layer id="zone-draft-edge" type="line" paint={{
        'line-color': colors.primary, 'line-width': 2.5, 'line-dasharray': [3, 2],
      }} />
      <Layer id="zone-draft-center" type="circle" filter={['==', ['geometry-type'], 'Point']} paint={{
        'circle-color': colors.primary, 'circle-radius': 5, 'circle-stroke-width': 2, 'circle-stroke-color': colors.card,
      }} />
    </GeoJSONSource>
  </>;
});
