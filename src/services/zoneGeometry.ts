import type { Feature, Polygon } from 'geojson';
import type { InitialViewState } from '@maplibre/maplibre-react-native';
import type { ZoneCenter, ZoneCircle, ZoneFields, ZoneShape } from '../types/zone';

export const maxZoneName = 80;
export const maxRadius = 100_000;
export const maxPoints = 100;

// Largest margin for an accepted six-decimal fix. Editing hint only.
export const preciseZoneWarningRadius = 200 + 0.08 + 15;
// Project onto each edge normal to catch thin, rotated lots.
export function narrowZone(shape: ZoneShape) {
  if (shape.type !== 'polygon') return shape.radiusMeters <= preciseZoneWarningRadius;
  const line = boundary(shape.points);
  const scale = Math.cos(line[0][1] * rad);
  const xy = line.map(([x, y]) => [x * scale * rad * earthRadius, y * rad * earthRadius]);
  return xy.some(([x, y], i) => {
    const next = xy[(i + 1) % xy.length];
    const dx = next[0] - x, dy = next[1] - y;
    const projections = xy.map(([a, b]) => a * dy - b * dx);
    return Math.max(...projections) - Math.min(...projections) <= 2 * preciseZoneWarningRadius * Math.hypot(dx, dy);
  });
}

export function validCoordinate(point: ZoneCenter) {
  return Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 85 &&
    Number.isFinite(point?.longitude) && Math.abs(point.longitude) <= 180;
}

export function circleError(circle: ZoneCircle) {
  if (!validCoordinate(circle)) {
    return 'Pick a center on the map between 85° south and 85° north.';
  }
  if (!Number.isInteger(circle.radiusMeters) || circle.radiusMeters < 1 || circle.radiusMeters > maxRadius) {
    return 'Enter a whole radius from 1 to 100,000 meters.';
  }
}

export function zoneError(zone: ZoneFields) {
  if (typeof zone.name !== 'string' || !zone.name.trim() || zone.name.length > maxZoneName ||
      /[\r\n]/.test(zone.name)) return 'Enter a zone name of 1 to 80 characters on one line.';
  if (typeof zone.active !== 'boolean') return 'Choose Active or Inactive.';
  if (zone.type === 'polygon') return polygonError(zone.points);
  if (zone.type !== undefined) return 'Unknown zone type.';
  return circleError(zone);
}

// A geographic radius remains fixed in meters as the map zooms. Keep successive
// longitudes continuous across the date line to avoid a world-spanning polygon.
const rad = Math.PI / 180;
const earthRadius = 6_371_008.8;

type XY = [number, number];

// GeoJSON rings are closed only for rendering. Unwrap the short way across 180°.
export function boundary(points: ZoneCenter[]) {
  const line: XY[] = [];
  for (const { longitude, latitude } of points) {
    const last = line.length ? line[line.length - 1][0] : longitude;
    line.push([longitude + 360 * Math.round((last - longitude) / 360), latitude]);
  }
  return line;
}

function turn(a: XY, b: XY, c: XY) {
  const left = (b[0] - a[0]) * (c[1] - a[1]);
  const right = (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(left - right) <= 1e-10 * (Math.abs(left) + Math.abs(right)) ? 0 : Math.sign(left - right);
}

function crosses(a: XY, b: XY, c: XY, d: XY) {
  for (const axis of [0, 1]) {
    if (Math.max(a[axis], b[axis]) < Math.min(c[axis], d[axis]) ||
        Math.max(c[axis], d[axis]) < Math.min(a[axis], b[axis])) return false;
  }
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

function simpleRing(line: XY[]) {
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const a = line[i], b = line[(i + 1) % n], c = line[(i + 2) % n];
    // Adjacent segments may share an endpoint but cannot double back.
    if (!turn(a, b, c) && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (crosses(a, b, line[j], line[(j + 1) % n])) return false;
    }
  }
  return true;
}

export function polygonError(points: ZoneCenter[]) {
  if (!Array.isArray(points) || points.length < 3 || points.length > maxPoints) return 'Use 3 to 100 boundary points.';
  if (!points.every(validCoordinate)) return 'Choose valid points between 85° south and 85° north.';
  const unique = new Set(points.map(p => [p.latitude, p.longitude === 180 ? -180 : p.longitude].join(',')));
  if (unique.size !== points.length) return 'Each point must be distinct. The boundary closes automatically.';
  const line = boundary(points);
  if (Math.abs(line[0][0] - line[line.length - 1][0]) >= 180) return 'Choose a local boundary that does not wrap the globe.';
  if (line.every(p => !turn(line[0], line[1], p))) return 'The boundary must enclose an area.';
  // Check both the stored coordinates and MapLibre's projected straight edges.
  if (!simpleRing(line) || !simpleRing(line.map(([x, y]) => [x, Math.asinh(Math.tan(y * rad))]))) {
    return 'Boundary edges cross or overlap. Move a point or undo the last one.';
  }
  if (!(squareMeters({ type: 'polygon', points }) > 0)) return 'The boundary must enclose an area.';
}

// Spherical trapezoids. Subtract the first latitude term to keep small areas precise.
export function squareMeters(shape: ZoneShape) {
  if (shape.type !== 'polygon') return Math.PI * shape.radiusMeters ** 2;
  const line = boundary(shape.points);
  const base = Math.sin(line[0][1] * rad);
  let sum = 0;
  for (let i = 0; i < line.length; i++) {
    const [x, y] = line[i], [nextX, nextY] = line[(i + 1) % line.length];
    sum += (nextX - x) * rad * (Math.sin(y * rad) - base + (Math.sin(nextY * rad) - base));
  }
  return Math.abs(sum) * earthRadius ** 2 / 2;
}

export function areaLabel(shape: ZoneShape) {
  const area = squareMeters(shape);
  if (area < 1) return '<1 m²';
  return area >= 1e6 ? '≈ ' + (area / 1e6).toFixed(2) + ' km²' : '≈ ' + Math.round(area).toLocaleString() + ' m²';
}

export function zonePolygon(circle: ZoneShape, color: string): Feature<Polygon> {
  if (circle.type === 'polygon') {
    const ring = boundary(circle.points);
    ring.push(ring[0]);
    return { type: 'Feature', properties: { color }, geometry: { type: 'Polygon', coordinates: [ring] } };
  }
  const lat = circle.latitude * rad;
  const angle = circle.radiusMeters / earthRadius;
  const ring: number[][] = [];
  for (let i = 0; i < 96; i++) {
    const bearing = -2 * Math.PI * i / 96;
    const y = Math.asin(Math.sin(lat) * Math.cos(angle) +
      Math.cos(lat) * Math.sin(angle) * Math.cos(bearing));
    const dx = Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat),
      Math.cos(angle) - Math.sin(lat) * Math.sin(y));
    ring.push([circle.longitude + dx / rad, y / rad]);
  }
  ring.push(ring[0]);
  return { type: 'Feature', properties: { color }, geometry: { type: 'Polygon', coordinates: [ring] } };
}

export function zoneCamera(circle: ZoneShape): InitialViewState {
  if (circle.type === 'polygon') {
    const line = boundary(circle.points);
    const x = line.map(p => p[0]), y = line.map(p => p[1]);
    return { bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)],
      padding: { top: 42, bottom: 42, left: 42, right: 42 } };
  }
  const dy = circle.radiusMeters / earthRadius;
  const dx = Math.asin(Math.sin(dy) / Math.cos(circle.latitude * rad)) / rad;
  const { latitude, longitude } = circle;
  return {
    bounds: [longitude - dx, latitude - dy / rad, longitude + dx, latitude + dy / rad],
    padding: { top: 42, bottom: 42, left: 42, right: 42 },
  };
}
