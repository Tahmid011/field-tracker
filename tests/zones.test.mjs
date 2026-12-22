import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(name, imports = {}) {
  const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}

const geometry = load('zoneGeometry');
const { changeDrawing } = load('polygonDrawing', { './zoneGeometry': geometry });
const { zoneError, zonePolygon, zoneCamera } = geometry;
const valid = { name: 'ঢাকা', latitude: 23.81, longitude: 90.412, radiusMeters: 250, active: true };

const point = (longitude, latitude) => ({ longitude, latitude });
const polygon = points => ({ name: 'Warehouse lot', type: 'polygon', active: true, points });
const lot = [point(0, 0), point(0.001, 0), point(0.001, 0.001), point(0, 0.001)];
const tap = (state, p) => changeDrawing(state, { kind: 'tap', point: p });

test('polygon drawing stays local and immutable through pan, replacement, undo, clear and finish', () => {
  const initial = { points: [], mode: 'draw' };
  let draft = lot.reduce(tap, initial);
  assert.deepEqual(initial.points, []);
  assert.deepEqual(draft.points, lot);
  assert.match(tap(draft, lot[3]).error, /already/);
  assert.match(tap(draft, point(190, 1)).error, /valid/);
  const paused = changeDrawing(draft, { kind: 'pan' });
  assert.equal(tap(paused, point(1, 1)), paused);
  const saved = changeDrawing(draft, { kind: 'finish' });
  assert.equal(saved.mode, 'finished');
  assert.equal(tap(saved, point(1, 1)), saved);
  draft = changeDrawing(saved, { kind: 'draw' });
  draft = changeDrawing(draft, { kind: 'move', index: 1 });
  draft = tap(draft, point(0.002, 0));
  assert.deepEqual(draft.points[1], point(0.002, 0));
  assert.deepEqual(saved.points, lot);
  assert.equal(draft.points.length, 4);
  assert.equal(draft.moving, undefined);
  assert.equal(changeDrawing(draft, { kind: 'undo' }).points.length, 3);
  assert.deepEqual(changeDrawing(draft, { kind: 'clear' }), initial);
});

test('invalid, duplicate, collinear, touching, overlapping and self-crossing rings cannot finish', () => {
  const [a,b,c,d] = lot;
  for (const points of [[], [a,b], [a,b,b,c], [a,b,c,a], [a,b,c,b,d], [a,b,point(2,0)],
    [a,c,b,d], [a,b,d,c], [a,b,c,point(0.0005,0),d], [a,b,point(0.0005,0),d],
    [a,b,point(181,0)], [a,b,point(0,-86)], [a,b,point(NaN,1)], [a,b,null]]) {
    assert.ok(zoneError(polygon(points)));
    assert.ok(changeDrawing({ points, mode: 'draw' }, { kind: 'finish' }).error);
  }
  assert.ok(zoneError(polygon('bad')));
  assert.ok(zoneError({ ...valid, type: 'unknown' }));
  assert.equal(zoneError(polygon([a,b,c,point(0.0005,0.0005),d])), undefined);
});

test('100 points fit and remain editable, 101 is rejected', () => {
  const points = Array.from({ length: 100 }, (_, i) => point(
    90 + Math.cos(i * Math.PI / 50) / 100, 23 + Math.sin(i * Math.PI / 50) / 100));
  const draft = { points, mode: 'draw' };
  assert.equal(zoneError(polygon(points)), undefined);
  assert.match(tap(draft, lot[1]).error, /Limit/);
  assert.equal(tap({ ...draft, moving: 3 }, lot[0]).points.length, 100);
  assert.ok(zoneError(polygon([...points, lot[0]])));
});

test('polygon preview closes once, fits bounds, reports local area and handles the date line', () => {
  const shape = polygon(lot);
  const ring = zonePolygon(shape, 'orange').geometry.coordinates[0];
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], ring.at(-1));
  assert.deepEqual(zoneCamera(shape).bounds, [0, 0, 0.001, 0.001]);
  assert.ok(Math.abs(geometry.squareMeters(shape) - 12364) < 1);
  assert.match(geometry.areaLabel(shape), /m²/);
  assert.equal(geometry.squareMeters(shape), geometry.squareMeters(polygon(lot.slice().reverse())));
  const wrapped = polygon([point(179.99, 0), point(-179.99, 0), point(-179.99, 0.01), point(179.99, 0.01)]);
  assert.equal(zoneError(wrapped), undefined);
  assert.match(geometry.areaLabel(wrapped), /km²/);
  const [west,,east] = zoneCamera(wrapped).bounds;
  assert.ok(east - west < 0.03);
});

test('zone field limits include both statuses and reject malformed geometry or names', () => {
  assert.equal(zoneError(valid), undefined);
  assert.equal(zoneError({ ...valid, name: 'a'.repeat(80), active: false, latitude: -85,
    longitude: 180, radiusMeters: 100000 }), undefined);
  assert.equal(zoneError({ ...valid, radiusMeters: 1, latitude: 0, longitude: 0 }), undefined);
  for (const bad of [{ name: '' }, { name: '   ' }, { name: 'a'.repeat(81) }, { name: 'a\nb' },
    { name: null }, { active: 'yes' }, { latitude: -86 }, { longitude: 180.1 }, { longitude: Infinity },
    { latitude: NaN }, { radiusMeters: 0 }, { radiusMeters: -50 }, { radiusMeters: 100001 },
    { radiusMeters: '12' }, { radiusMeters: 12.5 }, { radiusMeters: NaN }]) {
    assert.ok(zoneError({ ...valid, ...bad }));
  }
});

test('circle vertices stay at the reported meter radius, fit the camera and avoid date-line jumps', () => {
  for (const center of [valid, { ...valid, longitude: 179.999, latitude: -60, radiusMeters: 3000 },
    { ...valid, longitude: 0, latitude: 0, radiusMeters: 1 },
    { ...valid, latitude: 70, radiusMeters: 100000 }]) {
    const r = Math.PI / 180;
    const { geometry, properties } = zonePolygon(center, 'blue');
    assert.equal(properties.color, 'blue');
    assert.equal(geometry.type, 'Polygon');
    const [ring] = geometry.coordinates;
    assert.deepEqual(ring[0], ring.at(-1));
    const [west, south, east, north] = zoneCamera(center).bounds;
    for (const [lng, lat] of ring) {
      const h = Math.sin((lat - center.latitude) * r / 2) ** 2 +
        Math.cos(lat * r) * Math.cos(center.latitude * r) * Math.sin((lng - center.longitude) * r / 2) ** 2;
      const distance = 2 * 6371008.8 * Math.asin(Math.sqrt(h));
      assert.ok(Math.abs(distance - center.radiusMeters) < 0.001);
      assert.ok(west - 1e-8 <= lng && lng <= east + 1e-8);
      assert.ok(south - 1e-8 <= lat && lat <= north + 1e-8);
    }
  }
});

test('one scoped listener drops cached, pending and malformed records and clears on access denial', () => {
  let next, denied, stopped = false;
  class Timestamp {}
  const firebase = { db: {}, auth: { currentUser: { uid: 'admin' } } };
  const api = load('zones', { './zoneGeometry': geometry, '../config/firebase': { firebase },
    'firebase/firestore': {
      Timestamp, collection: (_, ...path) => path.join('/'),
      onSnapshot(path, options, receive, failure) {
        assert.equal(path, 'companies/a/zones');
        assert.equal(options.includeMetadataChanges, true);
        next = receive;
        denied = failure;
        return () => { stopped = true; };
      },
    } });
  let feed;
  const stop = api.watchZones('a', value => { feed = value; });
  const docs = [valid, { ...valid, radiusMeters: 0 }].map((data, i) => ({
    id: String(i), data: () => ({ ...data, id: 'other', companyId: 'b', updatedAt: new Timestamp() }),
  }));
  next({ docs, metadata: { fromCache: true } });
  assert.equal(feed.state, 'offline');
  assert.deepEqual(feed.records, []);
  next({ docs, metadata: { hasPendingWrites: true } });
  assert.deepEqual(feed.records, []);
  next({ docs, size: 2, metadata: {} });
  assert.equal(feed.invalid, 1);
  assert.equal(feed.records.length, 1);
  assert.equal(feed.records[0].companyId, 'a');
  assert.equal(feed.records[0].id, '0');
  denied();
  assert.deepEqual(feed, { state: 'error', records: [] });
  stop();
  assert.ok(stopped);
  assert.throws(() => api.watchZones('bad/path', () => {}), /Invalid company/);
});
