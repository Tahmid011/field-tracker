import type { FeatureCollection, Point } from 'geojson';
import type { InitialViewState, LngLat } from '@maplibre/maplibre-react-native';
import type { Located } from './trackingRoster';
import type { ZoneCircle } from '../types/zone';
import { indicators } from './geofenceMonitoring';

export const labelWidth = 136;
const labelHeight = 66;
export type Region = { latitude: number; longitude: number; longitudeDelta: number };

export function coordinate({ point }: Located): LngLat {
  return [point.longitude, point.latitude];
}

// Look up the latest authorized marker every time. Never retain a separate location.
export function accuracyCircle(markers: Located[], uid?: string) {
  if (!uid) return;
  const selected = markers.find(row => row.employee.uid === uid);
  if (!selected) return;
  const { latitude, longitude, accuracy } = selected.point;
  if (!(accuracy > 0 && accuracy <= 10000) || Math.abs(latitude) > 85) return;
  const circle: ZoneCircle = { latitude, longitude, radiusMeters: accuracy };
  return { circle, stale: selected.status !== 'Live', legacy: !selected.point.permissionAccuracy };
}

// This is an in-memory overlay. The basemap URL never contains employee data.
export function employeePoints(markers: Located[]): FeatureCollection<Point, { uid: string; live: boolean; color?: string; outside?: boolean }> {
  return {
    type: 'FeatureCollection',
    features: markers.map(row => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coordinate(row) },
      properties: { uid: row.employee.uid, live: row.status === 'Live',
        ...(row.zone && { color: indicators[row.zone.status].color, outside: row.zone.status === 'OUTSIDE' }) },
    })),
  };
}

export function cameraFor(markers: Located[]): InitialViewState {
  const [lng, lat] = coordinate(markers[0]);
  let west = lng, east = lng, south = lat, north = lat;
  for (const { point } of markers) {
    west = Math.min(west, point.longitude);
    east = Math.max(east, point.longitude);
    south = Math.min(south, point.latitude);
    north = Math.max(north, point.latitude);
  }
  if (west === east && south === north) return { center: [lng, lat], zoom: 14 };
  return { bounds: [west, south, east, north], padding: { top: 74, bottom: 46, left: 72, right: 72 } };
}

function mercator(latitude: number) {
  const radians = Math.max(-85.051129, Math.min(85.051129, latitude)) * Math.PI / 180;
  return Math.asinh(Math.tan(radians)) * 180 / Math.PI;
}

type Group = { x: number; y: number; members: Located[] };

// The north-up map uses a Mercator projection. Only inspect adjacent label-sized
// cells after the camera settles. A group's anchor is always an actual reported fix.
export function groupMarkers(markers: Located[], region: Region, width: number, height: number) {
  const scale = width / Math.max(0.000001, Math.abs(region.longitudeDelta));
  const centerY = mercator(region.latitude);
  const cells = new Map<string, Group>();
  // A red group must be anchored and named for an employee who is actually outside.
  // Partition before collision detection so the anchor stays at the layout position.
  const outside = markers.filter(row => row.zone?.status === 'OUTSIDE');
  const ordered = outside.length ? outside.concat(markers.filter(row => row.zone?.status !== 'OUTSIDE')) : markers;
  for (const marker of ordered) {
    const x = ((marker.point.longitude - region.longitude + 540) % 360 - 180) * scale;
    const y = (mercator(marker.point.latitude) - centerY) * scale;
    // Draw every dot natively, but mount name tags only for visible groups.
    if (Math.abs(x) > width / 2 + 1 || Math.abs(y) > height / 2 + 1) continue;
    const col = Math.floor(x / labelWidth);
    const row = Math.floor(y / labelHeight);
    let nearby: Group | undefined;
    for (let i = col - 1; i <= col + 1 && !nearby; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        const group = cells.get(i + ',' + j);
        if (group && Math.abs(x - group.x) < labelWidth && Math.abs(y - group.y) < labelHeight) {
          nearby = group;
          break;
        }
      }
    }
    if (nearby) nearby.members.push(marker);
    else cells.set(col + ',' + row, { x, y, members: [marker] });
  }
  return Array.from(cells.values(), group => group.members);
}
