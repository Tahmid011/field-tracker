// Match the editor's longitude unwrapping, simpleRing predicates and spherical radius.
// Functions deploy independently of the Expo TypeScript bundle.
const { GeoPoint } = require('firebase-admin/firestore');
const rad = Math.PI / 180;
const earth = 6371008.8;
const mercator = latitude => Math.asinh(Math.tan(latitude * rad));
const valid = p => Number.isFinite(p?.latitude) && Math.abs(p.latitude) <= 85 &&
  Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;

function turn(a, b, c) {
  const left = (b[0] - a[0]) * (c[1] - a[1]);
  const right = (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(left - right) <= 1e-10 * (Math.abs(left) + Math.abs(right)) ? 0 : Math.sign(left - right);
}

function crosses(a, b, c, d) {
  for (const axis of [0, 1]) {
    if (Math.max(a[axis], b[axis]) < Math.min(c[axis], d[axis]) ||
        Math.max(c[axis], d[axis]) < Math.min(a[axis], b[axis])) return false;
  }
  return turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0;
}

function simpleRing(line) {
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


function prepare(zone) {
  if (!zone || zone.active !== true) return null;
  if (zone.type === undefined) {
    if (!valid(zone) || !Number.isInteger(zone.radiusMeters) || zone.radiusMeters < 1 ||
        zone.radiusMeters > 100000 || 'points' in zone) return null;
    const { latitude, longitude, radiusMeters } = zone;
    return { latitude, longitude, radiusMeters };
  }
  const { points } = zone;
  if (zone.type !== 'polygon' || !Array.isArray(points) || points.length < 3 || points.length > 100 ||
      'radiusMeters' in zone || 'latitude' in zone || 'longitude' in zone ||
      !points.every(p => p instanceof GeoPoint && valid(p)) ||
      new Set(points.map(p => [p.latitude, p.longitude === 180 ? -180 : p.longitude].join(','))).size !== points.length) return null;
  const line = [];
  for (const { longitude, latitude } of points) {
    const last = line.at(-1)?.[0] ?? longitude;
    line.push([longitude + 360 * Math.round((last - longitude) / 360), latitude]);
  }
  const xs = line.map(p => p[0]);
  const min = Math.min(...xs), max = Math.max(...xs);
  // Fail closed on ambiguous world-spanning polygons.
  if (max - min >= 180 || line.every(p => !turn(line[0], line[1], p)) || !simpleRing(line)) return null;
  const ring = line.map(([x, y]) => [x * rad, mercator(y)]);
  if (!simpleRing(ring) || ring.every(p => !turn(ring[0], ring[1], p))) return null;
  return { ring, midpoint: (min + max) / 2 };
}

// Positive clearance inside, negative outside. Measure from the closest point
// on each straight MapLibre edge in Mercator space, including its endpoints.
function clearance(zone, point) {
  const { latitude, longitude } = point;
  if (!zone.ring) {
    const a = Math.sin((latitude - zone.latitude) * rad / 2) ** 2 +
      Math.cos(latitude * rad) * Math.cos(zone.latitude * rad) *
      Math.sin((longitude - zone.longitude) * rad / 2) ** 2;
    return zone.radiusMeters - 2 * earth * Math.asin(Math.sqrt(Math.min(1, a)));
  }
  const x = (longitude + 360 * Math.round((zone.midpoint - longitude) / 360)) * rad;
  const y = mercator(latitude);
  let inside = false, nearest = Infinity;
  let [ax, ay] = zone.ring.at(-1);
  for (const [bx, by] of zone.ring) {
    const dx = bx - ax, dy = by - ay;
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * dx / dy) inside = !inside;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    ax = bx;
    ay = by;
  }
  // Minimum local inverse scale anywhere within the largest possible uncertainty disk.
  return (inside ? 1 : -1) * nearest * earth * Math.cos(Math.abs(latitude) * rad + 300 / earth);
}

// Permission alone does not identify the rounding grid. Keep pre-tagged precise
// clients separate from older clients so a rollout cannot join their evidence.
function precisionMode(point) {
  if (!point) return null;
  if (point.coordinateDecimals === undefined && point.permissionAccuracy === undefined) return 'legacy';
  if (point.permissionAccuracy !== 'precise') return null;
  if (point.coordinateDecimals === undefined) return 'unmarked';
  return point.coordinateDecimals === 6 ? 'precise6' : null;
}

function uncertaintyMeters(point) {
  const mode = precisionMode(point);
  if (!mode || !Number.isFinite(point.accuracy) || point.accuracy <= 0 || point.accuracy > 200) return null;
  // Upper bounds on half the grid diagonal at the equator, plus 15 m drift.
  return mode === 'precise6' ? point.accuracy + 0.08 + 15 : Math.max(80, point.accuracy) + 80 + 15;
}

function classify(zones, point) {
  if (!zones.length) return 'UNASSIGNED';
  const margin = uncertaintyMeters(point);
  if (!valid(point) || margin === null) return 'UNKNOWN';
  let uncertain = false;
  for (const zone of zones) {
    if (!zone) { uncertain = true; continue; }
    const distance = clearance(zone, point);
    if (distance > margin) return 'INSIDE';
    if (!(distance < -margin)) uncertain = true;
  }
  return uncertain ? 'UNKNOWN' : 'EXTERIOR';
}

module.exports = { prepare, clearance, classify, precisionMode, uncertaintyMeters };
