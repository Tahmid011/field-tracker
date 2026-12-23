const test = require('node:test');
const assert = require('node:assert/strict');
const { GeoPoint } = require('firebase-admin/firestore');
const { prepare, clearance, classify, uncertaintyMeters } = require('./geofenceGeometry');
const { sampleDecision, effectiveStatus } = require('./geofence');
const gps = (latitude, longitude = 90, accuracy = 80) => ({ latitude, longitude, accuracy });
const circle = prepare({ active: true, latitude: 23, longitude: 90, radiusMeters: 500 });
const polygon = pairs => prepare({ active: true, type: 'polygon', points: pairs.map(p => new GeoPoint(...p)) });
const box = polygon([[22.99, 89.99], [23.01, 89.99], [23.01, 90.01], [22.99, 90.01]]);
const inside = gps(23), outside = gps(24);
const sample = (previous, t, point = outside, patch = {}, now = t) => sampleDecision(previous, [circle],
  { ...point, fixAt: t, sampleAt: t, expiresAt: t + 86400000, ...patch }, now);
const precise = (metersNorth, accuracy = 5) => ({
  ...gps(Number((23 + metersNorth / 111195).toFixed(6)), 90, accuracy),
  coordinateDecimals: 6, permissionAccuracy: 'precise',
});

for (const radiusMeters of [50, 100, 150, 250, 500]) {
  test(radiusMeters + ' m circle requires strict clearance beyond the reported error, grid and drift', () => {
    const zones = [prepare({ ...circle, active: true, radiusMeters })];
    assert.equal(classify(zones, precise(0)), 'INSIDE');
    assert.equal(classify(zones, precise(radiusMeters - 21)), 'INSIDE');
    assert.equal(classify(zones, precise(radiusMeters - 20)), 'UNKNOWN');
    assert.equal(classify(zones, precise(radiusMeters)), 'UNKNOWN');
    assert.equal(classify(zones, precise(radiusMeters + 20)), 'UNKNOWN');
    assert.equal(classify(zones, precise(radiusMeters + 21)), 'EXTERIOR');
    assert.equal(classify(zones, precise(radiusMeters + 21, 7)), 'UNKNOWN');
    assert.equal(classify(zones, precise(0, 200)), radiusMeters > 215.08 ? 'INSIDE' : 'UNKNOWN');
    assert.equal(classify(zones, precise(0, 201)), 'UNKNOWN');
  });
}

test('precision comes only from explicit metadata, including coordinates ending in zeros', () => {
  const center = precise(0, 4.375);
  assert.equal(center.latitude, 23);
  assert.equal(uncertaintyMeters(center), 19.455);
  assert.equal(uncertaintyMeters(gps(23.000123, 90.001456, 5)), 175);
  assert.equal(uncertaintyMeters({ ...center, coordinateDecimals: undefined }), 175);
  assert.equal(uncertaintyMeters(gps(23, 90, 200)), 295);
  assert.equal(classify([{ ...circle, radiusMeters: 50 }], precise(0, 34.92)), 'UNKNOWN');
  for (const patch of [{ permissionAccuracy: 'approximate' }, { permissionAccuracy: 'unknown' },
    { permissionAccuracy: undefined }, { coordinateDecimals: '6' }, { coordinateDecimals: 5 },
    ...[NaN, Infinity, null, -1, 0, 200.001].map(accuracy => ({ accuracy }))]) {
    assert.equal(classify([circle], { ...precise(1000), ...patch }), 'UNKNOWN');
  }
});

test('narrow polygon edges, corners and overlapping circles use the same uncertainty disk', () => {
  const narrow = polygon([[22.999,89.9997],[23.001,89.9997],[23.001,90.0003],[22.999,90.0003]]);
  assert.equal(classify([narrow], precise(0)), 'INSIDE');
  assert.equal(classify([narrow], precise(0, 16)), 'UNKNOWN');
  assert.equal(classify([narrow], inside), 'UNKNOWN');
  for (const longitude of [90.0002, 90.0003, 90.0004]) {
    assert.equal(classify([narrow], { ...precise(0), longitude }), 'UNKNOWN');
  }
  assert.equal(classify([narrow], { ...precise(121), longitude: 90.0004 }), 'UNKNOWN');
  assert.equal(classify([narrow], { ...precise(130), longitude: 90.0005 }), 'EXTERIOR');
  const small = { ...circle, radiusMeters: 50 };
  assert.equal(classify([small, narrow], precise(50)), 'INSIDE');
  assert.equal(classify([small, narrow], precise(120)), 'UNKNOWN');
  assert.equal(classify([small, narrow], precise(140)), 'EXTERIOR');
});

test('migration, precision changes and uncertain fixes break the chain of outside evidence', () => {
  const far = precise(550);
  const old = sample(null, 0);
  const pending = sample(null, 0, far);
  const unversioned = { ...pending, precisionMode: undefined };
  assert.equal(effectiveStatus({ ...unversioned, status: 'OUTSIDE' }, 1000), 'UNKNOWN');
  for (const previous of [old, unversioned, sample(null, 0, { ...far, coordinateDecimals: undefined })]) {
    assert.equal(sample(previous, 300000, far).status, 'PENDING_EXIT');
  }
  assert.equal(sample(pending, 300000).status, 'PENDING_EXIT');
  assert.equal(sample(pending, 239999, far).status, 'PENDING_EXIT');
  const confirmed = sample(pending, 240000, far);
  assert.equal(confirmed.status, 'OUTSIDE');
  assert.equal(sample(confirmed, 540000).status, 'PENDING_EXIT');
  for (const point of [precise(490), precise(510), precise(550, 40), { ...far, permissionAccuracy: 'approximate' }]) {
    const suspended = sample(confirmed, 540000, point);
    assert.equal(suspended.status, 'UNKNOWN');
    assert.equal(sample(suspended, 840000, far).status, 'PENDING_EXIT');
  }
  assert.equal(sample(confirmed, 540000, precise(470)).status, 'INSIDE');
});

test('circle clearance, polygon interior and exterior, and opposite winding', () => {
  assert.equal(clearance(circle, inside), 500);
  assert.ok(Math.abs(clearance(circle, gps(23.01)) + 612) < 1);
  for (const zone of [circle, box, polygon([[23.01, 89.99], [22.99, 89.99], [22.99, 90.01], [23.01, 90.01]])]) {
    assert.equal(classify([zone], inside), 'INSIDE');
    assert.equal(classify([zone], outside), 'EXTERIOR');
  }
});
test('concave cutouts, date line and distance to edge and vertex', () => {
  const l = polygon([[0,0],[0,1],[1,1],[1,0.5],[0.5,0.5],[0.5,0]]);
  assert.equal(classify([l], gps(0.75, 0.25)), 'EXTERIOR');
  assert.equal(classify([l], gps(0.25, 0.25)), 'INSIDE');
  const dateline = polygon([[1,179],[1,-179],[-1,-179],[-1,179]]);
  assert.equal(classify([dateline], gps(0, -179.99)), 'INSIDE');
  assert.equal(classify([dateline], gps(0, 0)), 'EXTERIOR');
  assert.ok(Math.abs(clearance(box, gps(23.011)) + 111) < 1);
  assert.equal(classify([box], gps(23.011, 90.011)), 'UNKNOWN');
  assert.equal(classify([box], gps(23.01)), 'UNKNOWN');
});
test('invalid and intersecting shapes cannot establish an exit', () => {
  for (const ring of [[], [[0,0],[0,1],[0,2]], [[0,0],[0,1],[1,1],[0,1]],
    [[0,0],[0,2],[0,1],[1,0]], [[0,0],[2,2],[2,0],[0,2]], [[86,0],[84,1],[83,1]],
    Array.from({ length: 101 }, (_, i) => [0,i])]) assert.equal(polygon(ring), null);
  for (const bad of [{ ...circle, radiusMeters: 0 }, { ...circle, latitude: Infinity },
    { ...circle, type: 'circle' }, { type: 'polygon', points: [inside,outside,inside] }]) {
    assert.equal(prepare({ ...bad, active: true }), null);
  }
  assert.equal(classify([null, circle], outside), 'UNKNOWN');
});
test('overlap uses any reliable interior, uncertainty blocks exterior, no assignments', () => {
  assert.equal(classify([box, circle], gps(23.005)), 'INSIDE');
  assert.equal(classify([circle, box], gps(23.01)), 'UNKNOWN');
  assert.equal(classify([circle, box], outside), 'EXTERIOR');
  assert.equal(classify([], inside), 'UNASSIGNED');
});
test('rounding plus drift and accuracy apply on either side, including small circles', () => {
  for (const lat of [23.003,23.004,23.005,23.006]) assert.equal(classify([circle], gps(lat,90,1)), 'UNKNOWN');
  assert.equal(classify([circle], gps(23.007,90,200)), 'UNKNOWN');
  assert.equal(classify([circle], gps(23.007)), 'EXTERIOR');
  assert.equal(classify([prepare({ ...circle, active: true, radiusMeters: 150 })], inside), 'UNKNOWN');
  for (const bad of [null, gps(NaN), gps(23,181), gps(23,90,201), gps(23,90,-1)]) {
    assert.equal(classify([circle], bad), 'UNKNOWN');
  }
});
test('two distinct exterior fixes confirm, stay outside, return, and start independently', () => {
  let state;
  for (const [i, status] of ['INSIDE','PENDING_EXIT','OUTSIDE','OUTSIDE','INSIDE','PENDING_EXIT'].entries()) {
    state = sample(state, i * 300000, status === 'INSIDE' ? inside : outside);
    assert.equal(state.status, status);
  }
});
test('duplicates, reorder, rapid samples and delayed replay do not confirm', () => {
  const pending = sample(null, 1000);
  assert.equal(sample(pending, 1000), null);
  assert.equal(sample(pending, 900), null);
  assert.equal(sample(pending, 301000, outside, { fixAt: 1000 }), null);
  assert.equal(sample(pending, 240999).status, 'PENDING_EXIT');
  assert.equal(sample(pending, 241000).status, 'OUTSIDE');
  assert.equal(sample(pending, 301000, outside, { fixAt: 10000 }).status, 'UNKNOWN');
});
test('offline gaps, expired, missing, stale and unreliable evidence reset pending', () => {
  const pending = sample(null, 0);
  assert.equal(effectiveStatus(pending, 479999), 'PENDING_EXIT');
  assert.equal(effectiveStatus(pending, 480000), 'UNKNOWN');
  assert.equal(sample(pending, 480000).status, 'PENDING_EXIT');
  assert.equal(effectiveStatus(null), 'NOT_TRACKING');
  for (const bad of [sample(pending, 300000, gps(23.005)), sample(pending, 300000, gps(23,90,800)),
    sample(pending, 300000, null), sample(pending, 300000, outside, {}, 780000),
    sample(pending, 300000, outside, { expiresAt: 300000 })]) {
    assert.equal(bad.status, 'UNKNOWN');
    assert.equal(sample(bad, 600000).status, 'PENDING_EXIT');
  }
});
