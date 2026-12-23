import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(name, imports = {}) {
  const file = new URL('../src/services/' + name + '.ts', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}

const now = Date.UTC(2026, 11, 22, 8, 30);
const timestamp = ms => ({ toMillis: () => ms });
const employee = (uid, extras = {}) => ({
  uid, companyId: 'A', role: 'employee', active: true, displayName: 'Alex ' + uid, employeeId: 'FT-' + uid, ...extras,
});
const point = (employeeUid, extras = {}) => ({
  employeeUid, companyId: 'A', latitude: 23.81, longitude: 90.412, accuracy: 83,
  updatedAt: timestamp(now - 300000), expiresAt: timestamp(now + 86400000), ...extras,
});
const live = load('liveTracking');
const { trackingRoster, filterRoster, locatedEmployees, selectedEmployees, pointDetails, externalMapUrl } =
  load('trackingRoster', { './liveTracking': live });
const { accuracyCircle, groupMarkers, cameraFor, employeePoints } = load('trackingClusters');
const { zonePolygon } = load('zoneGeometry');
const { mapConfig, mapLoadState } = load('../config/adminMap');
const roster = (employees, points, time = now) => trackingRoster('A', {
  employees, points, rosterCurrent: true, pointsCurrent: true,
}, time);

test('only active employees with a matching company and document ID can have a marker', () => {
  const { rows } = roster([
    employee('1'), employee('2', { companyId: 'B' }), employee('3', { role: 'admin' }),
    employee('4', { active: false }), employee('5'),
  ], [point('1'), point('2'), point('3'), point('4'), point('5', { companyId: 'B' }), point('unknown')]);
  assert.deepEqual(rows.map(r => [r.employee.uid, r.status]), [['1', 'Live'], ['4', 'Offline'], ['5', 'Offline']]);
  assert.deepEqual(locatedEmployees(rows).map(r => r.employee.uid), ['1']);
  assert.equal(rows[1].point, undefined);
  assert.deepEqual(roster([], [point('1')]).rows, []);
});

test('the eight-minute boundary and expiry change status without a new snapshot', () => {
  const at = time => roster([employee('1')], [point('1', { expiresAt: timestamp(now + 300000) })], time);
  assert.equal(at(now).nextChange, now + 180000);
  assert.equal(at(now + 179999).rows[0].status, 'Live');
  assert.equal(at(now + 180000).rows[0].status, 'Stale');
  assert.equal(at(now + 180000).nextChange, now + 300000);
  assert.equal(at(now + 300000).rows[0].status, 'Offline');
  assert.equal(locatedEmployees(at(now + 300000).rows).length, 0);
});

test('rejects expired, future, invalid GPS and malformed timestamps without hiding valid coworkers', () => {
  for (const bad of [
    { latitude: NaN }, { longitude: Infinity }, { latitude: -91 }, { longitude: 181 },
    { accuracy: -1 }, { accuracy: 10001 }, { accuracy: null }, { latitude: '23' },
    { expiresAt: timestamp(now) }, { expiresAt: {} }, { updatedAt: null },
    { updatedAt: timestamp(NaN) }, { updatedAt: timestamp(now + 1) },
    { fixAt: {} }, { fixAt: timestamp(NaN) }, { fixAt: timestamp(now + 60000) },
  ]) {
    const { rows } = roster([employee('1'), employee('2')], [point('1', bad), point('2', { latitude: 0, longitude: 0 })]);
    assert.deepEqual(locatedEmployees(rows).map(r => r.employee.uid), ['2']);
  }
});

test('the map, details, external link and selected radius use the same precise fix', () => {
  const fix = point('x', { latitude: 23.000007, longitude: 90.456789, accuracy: 3.875,
    permissionAccuracy: 'precise', fixAt: timestamp(now - 310000) });
  const markers = locatedEmployees(roster([employee('x')], [fix]).rows);
  assert.equal(pointDetails(fix).coordinates, '23.000007, 90.456789');
  assert.equal(pointDetails(fix).accuracy, '±3.875 m');
  assert.equal(externalMapUrl(fix), 'geo:23.000007,90.456789?q=23.000007,90.456789');
  assert.deepEqual(employeePoints(markers).features[0].geometry.coordinates, [90.456789, 23.000007]);
  const area = accuracyCircle(markers, 'x');
  assert.deepEqual(area.circle, { latitude: fix.latitude, longitude: fix.longitude, radiusMeters: 3.875 });
  const ring = zonePolygon(area.circle, 'blue').geometry.coordinates[0];
  assert.deepEqual(ring[0], ring.at(-1));
  assert.ok(Math.abs((ring[0][1] - fix.latitude) * 111195 - fix.accuracy) < 0.001);
  assert.equal(accuracyCircle(markers, 'different'), undefined);
  assert.equal(accuracyCircle(markers), undefined);
  assert.equal(accuracyCircle([], 'x'), undefined);
  const changed = { ...fix, latitude: 23.000015, accuracy: 250.5 };
  const updated = accuracyCircle(locatedEmployees(roster([employee('x')], [changed]).rows), 'x');
  assert.equal(updated.circle.latitude, 23.000015);
  assert.equal(updated.circle.radiusMeters, 250.5);
});

test('freshness expires from the older fix time, legacy reports fall back to upload time, stopped points disappear', () => {
  const staff = [employee('x')];
  const fix = point('x', { fixAt: timestamp(now - 310000), permissionAccuracy: 'approximate' });
  assert.equal(roster(staff, [fix]).nextChange, now + 170000);
  const aged = roster(staff, [fix], now + 170000).rows;
  assert.equal(aged[0].status, 'Stale');
  assert.equal(accuracyCircle(aged, 'x').stale, true);
  assert.equal(roster(staff, [point('x')], now + 170000).rows[0].status, 'Live');
  const stopped = { ...fix, sharingStoppedAt: timestamp(now) };
  assert.equal(live.isLivePoint(stopped, now), false);
  assert.equal(accuracyCircle(locatedEmployees(roster(staff, [stopped]).rows), 'x'), undefined);
});

test('list and marker search match name or employee ID with the same status filter', () => {
  const { rows } = roster([employee('A'), employee('B'), employee('C')], [
    point('A'), point('B', { updatedAt: timestamp(now - 500000) }),
  ]);
  assert.equal(filterRoster(rows, ' alex ', 'All').length, 3);
  assert.equal(filterRoster(rows, 'alex a', 'Live')[0].employee.uid, 'A');
  assert.equal(filterRoster(rows, 'FT-b', 'Stale')[0].employee.uid, 'B');
  assert.deepEqual(filterRoster(rows, 'FT-b', 'Live'), []);
  assert.equal(filterRoster(rows, '', 'Offline')[0].employee.uid, 'C');
  assert.deepEqual(locatedEmployees(filterRoster(rows, '', 'Offline')), []);
});

test('one listener per source, no cached GPS substitution, both must reconfirm and denial clears points', () => {
  let onRoster, onLocations, deny, feed;
  let listeners = 0;
  const api = load('trackingRoster', {
    './attendance': { watchAttendanceEmployees(company, receive) {
      assert.equal(company, 'A'); onRoster = receive; listeners++; return () => listeners--;
    } },
    './liveTracking': { ...live, watchLiveLocations(company, receive, fail) {
      assert.equal(company, 'A'); onLocations = receive; deny = fail; listeners++; return () => listeners--;
    } },
  });
  const stop = api.watchTracking('A', value => { feed = value; });
  const rows = () => api.trackingRoster('A', feed, now).rows;
  onRoster([employee('1'), employee('2')], true);
  onLocations([point('1')], false);
  assert.deepEqual(rows().map(r => r.status), ['Unknown', 'Unknown']);
  onLocations([point('1')], true);
  assert.deepEqual(rows().map(r => r.status), ['Live', 'Offline']);
  onRoster([], false);
  assert.equal(rows()[0].status, 'Stale');
  onLocations([point('1', { latitude: 42 })], false);
  assert.equal(rows()[0].point.latitude, 23.81);
  onRoster([employee('1')], true);
  assert.equal(rows()[0].status, 'Stale');
  onLocations([point('1', { latitude: 24 })], true);
  assert.equal(rows()[0].status, 'Live');
  assert.equal(rows()[0].point.latitude, 24);
  assert.equal(listeners, 2);
  deny();
  assert.deepEqual(rows(), []);
  stop();
  assert.equal(listeners, 0);
});

test('zoom separates nearby markers, identical coordinates remain selectable, details follow latest snapshot', () => {
  const people = [employee('1'), employee('2'), employee('3')];
  const markers = locatedEmployees(roster(people, [point('1'), point('2'), point('3', { longitude: 90.42 })]).rows);
  const region = { latitude: 23.81, longitude: 90.412, latitudeDelta: 1, longitudeDelta: 1 };
  assert.equal(groupMarkers(markers, region, 360, 420).length, 1);
  const groups = groupMarkers(markers, { ...region, longitude: 90.416, longitudeDelta: 0.015 }, 360, 420);
  assert.deepEqual(groups.map(g => g.length), [2, 1]);
  const selection = ['2'];
  const [selected] = selectedEmployees(groups[0], selection);
  assert.equal(selected.employee.employeeId, 'FT-2');
  assert.equal(selected.employee.displayName, 'Alex 2');
  assert.deepEqual(pointDetails(selected.point), {
    coordinates: '23.810, 90.412', accuracy: '±83 m',
    timestamp: new Date(now - 300000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Dhaka' }),
  });
  const moved = locatedEmployees(roster(people, [point('2', { latitude: 24 })]).rows);
  assert.equal(pointDetails(selectedEmployees(moved, selection)[0].point).coordinates, '24.000, 90.412');
  assert.deepEqual(selectedEmployees(groups[1], selection), []);
  assert.deepEqual(selectedEmployees([], selection), []);
});

test('a large roster only mounts nearby groups and reappears after panning', () => {
  const people = Array.from({ length: 1000 }, (_, i) => employee(String(i)));
  const markers = locatedEmployees(roster(people, people.map(({ uid }, i) =>
    point(uid, { longitude: i < 500 ? 90 : 91 }))).rows);
  const region = { latitude: 23.81, longitude: 90, latitudeDelta: 0.018, longitudeDelta: 0.018 };
  const west = groupMarkers(markers, region, 360, 420);
  const east = groupMarkers(markers, { ...region, longitude: 91 }, 360, 420);
  assert.deepEqual(west.map(g => g.length), [500]);
  assert.deepEqual(east.map(g => g.length), [500]);
  assert.equal(east[0][0].employee.uid, '500');
  assert.equal(employeePoints(markers).features.length, 1000);
});

test('1,000 distinct fixes stay selectable without mounting a name view per employee', () => {
  const people = Array.from({ length: 1000 }, (_, i) => employee(String(i)));
  const markers = locatedEmployees(roster(people, people.map(({ uid }, i) => point(uid, {
    latitude: (23776 + 2 * Math.floor(i / 40)) / 1000,
    longitude: (90361 + 2 * (i % 40)) / 1000,
  }))).rows);
  const groups = groupMarkers(markers, { latitude: 23.8, longitude: 90.4, longitudeDelta: 0.1 }, 360, 420);
  assert.ok(groups.length > 1 && groups.length <= 21);
  assert.equal(groups.flat().length, 1000);
  assert.equal(new Set(groups.flat().map(row => row.employee.uid)).size, 1000);
  for (const members of groups) {
    assert.deepEqual(selectedEmployees(markers, members.map(row => row.employee.uid)), members);
  }
});

test('Geoapify is opt-in and a key cannot override the vector style or inject extra parameters', () => {
  for (const key of [undefined, '', '   ']) {
    assert.equal(mapConfig(key, true).styleURL, undefined);
    assert.match(mapConfig(key, true).message, /List View/);
  }
  assert.match(mapConfig('fixture', false).message, /update/);
  const url = new URL(mapConfig(' test&extra=bad ', true).styleURL);
  assert.equal(url.origin + url.pathname, 'https://maps.geoapify.com/v1/styles/osm-bright/style.json');
  assert.deepEqual([...url.searchParams], [['apiKey', 'test&extra=bad']]);
});

test('provider failures do not loop and a late callback cannot dismiss the error', () => {
  assert.equal(mapLoadState('loading', 'timeout'), 'slow');
  assert.equal(mapLoadState('slow', 'loaded'), 'ready');
  assert.equal(mapLoadState('ready', 'timeout'), 'ready');
  const failure = mapLoadState('loading', 'error');
  assert.equal(failure, 'failed');
  assert.equal(mapLoadState(failure, 'loaded'), 'failed');
  assert.equal(mapLoadState(failure, 'retry'), 'loading');
});

test('native points use longitude first, carry only local selection and status, and fit only available fixes', () => {
  const people = [employee('1'), employee('2'), employee('3')];
  const markers = locatedEmployees(roster(people, [
    point('1'), point('2', { latitude: 22.12, longitude: 92, updatedAt: timestamp(now - 480000) }),
    point('3', { longitude: -170, expiresAt: timestamp(now) }),
  ]).rows);
  const data = employeePoints(markers);
  assert.equal(data.type, 'FeatureCollection');
  assert.deepEqual(data.features.map(f => f.geometry.coordinates), [[90.412, 23.81], [92, 22.12]]);
  assert.deepEqual(data.features.map(f => f.properties), [{ uid: '1', live: true }, { uid: '2', live: false }]);
  assert.deepEqual(cameraFor(markers).bounds, [90.412, 22.12, 92, 23.81]);
  assert.deepEqual(cameraFor([markers[0], markers[0]]).center, [90.412, 23.81]);
  assert.deepEqual(employeePoints([]).features, []);
});
