import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { effectiveStatus } from '../functions/geofence.js';

function load(name, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync('src/services/' + name + '.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}
const monitor = load('geofenceMonitoring');
const { currentStatus, summarize, byZone, groupStatus, duration, dhaka, incidentLabel } = monitor;
const { trackingRoster, filterRoster, locatedEmployees } = load('trackingRoster', { './liveTracking': load('liveTracking') });
const { groupMarkers, employeePoints } = load('trackingClusters', { './geofenceMonitoring': monitor });
const now = Date.now();
const tsAt = n => ({ toMillis: () => n });
const session = { companyId: 'a', shiftId: 'day', sharingId: 'one' };
const person = uid => ({ uid, companyId: 'a', role: 'employee', active: true, employeeId: 'E-' + uid, displayName: 'Test ' + uid });
const state = (uid, status = 'OUTSIDE') => ({ ...session, employeeUid: uid, status, precisionMode: 'precise6', sampleAt: tsAt(now),
  confirmedAt: tsAt(now - 10000), validUntil: tsAt(now + 470000), incidentId: 'incident-' + uid });
const point = uid => ({ ...session, employeeUid: uid, latitude: 23, longitude: 90,
  updatedAt: tsAt(now), expiresAt: tsAt(now + 86400000), accuracy: 80 });
const colors = { INSIDE: '#16A34A', OUTSIDE: '#DC2626', PENDING_EXIT: '#F97316',
  UNKNOWN: '#EAB308', UNASSIGNED: '#2563EB', NOT_TRACKING: '#94A3B8' };
const statuses = Object.keys(colors);
const roster = (employees, points) => trackingRoster('a',
  { employees, points, rosterCurrent: true, pointsCurrent: true }, now).rows;

for (const count of [300, 1000]) test(count + ' employees have exclusive counts, matching filters and grouped outside labels', () => {
  const ids = Array.from({ length: count }, (_, i) => String(i));
  const states = new Map(ids.map((id, i) => [id, state(id, statuses[i % 6])]));
  const result = summarize(roster(ids.map(person), ids.map(point)), states, now);
  assert.equal(result.counts.All, count);
  assert.equal(statuses.reduce((n,s) => n + result.counts[s], 0), count);
  const markers = locatedEmployees(byZone(filterRoster(result.rows, 'test', 'Live'), 'All'));
  const data = employeePoints(markers);
  assert.equal(data.features.length, count);
  for (const [i, status] of statuses.entries()) {
    assert.equal(data.features[i].properties.color, colors[status]);
    assert.equal(data.features[i].properties.outside, status === 'OUTSIDE');
    assert.equal(byZone(result.rows, status).length, result.counts[status]);
  }
  const groups = groupMarkers(markers, { latitude: 23, longitude: 90, longitudeDelta: 0.1 }, 360, 440);
  assert.equal(groups.length, 1);
  assert.equal(groups[0][0].zone.status, 'OUTSIDE');
  assert.equal(groups[0][0].employee.uid, '1');
  assert.equal(markers[0].employee.uid, '0', 'grouping leaves the list and native source order intact');
  assert.equal(groupStatus(groups[0]).outside, result.counts.OUTSIDE);
  assert.equal(groupStatus(groups[0]).color, colors.OUTSIDE);
  assert.ok(byZone(filterRoster(result.rows, 'e-1', 'Live'), 'OUTSIDE').every(r =>
    r.employee.employeeId.startsWith('E-1') && r.zone.status === 'OUTSIDE'));
});

test('server status parity and earliest lease expiry without a new snapshot', () => {
  for (const status of statuses) for (const offset of [-1,0,469999,470000,480000]) {
    const backend = effectiveStatus({ status, precisionMode: 'precise6', sampleAt: now, validUntil: now + 470000 }, now + offset);
    assert.equal(currentStatus(state('x',status), now + offset), backend);
  }
  const rows = roster([person('x')], [point('x')]);
  const states = new Map([['x',state('x')]]);
  const { nextChange, counts } = summarize(rows, states, now);
  assert.equal(counts.OUTSIDE, 1);
  assert.equal(nextChange, now + 470000);
  const expired = summarize(rows, states, nextChange);
  assert.equal(expired.counts.UNKNOWN, 1);
  assert.equal(expired.counts.OUTSIDE, 0);
  assert.equal(expired.rows[0].zone.state.incidentId, 'incident-x');
});

test('missing, disconnected, stopped, invalid or different-session GPS cannot confirm outside', () => {
  const s = state('x'), p = point('x'), e = person('x');
  const assess = (location, record = s) => summarize(roster([e], location ? [location] : []), new Map([['x', record]]), now);
  assert.equal(assess(null).counts.UNKNOWN, 1);
  for (const change of [{ sharingId: 'other' }, { shiftId: 'yesterday' }, { latitude: NaN },
    { updatedAt: tsAt(now - 1) }, { expiresAt: tsAt(now) }, { companyId: 'b' }]) {
    assert.equal(assess({ ...p, ...change }).counts.OUTSIDE, 0);
  }
  const stopped = assess({ ...p, sharingStoppedAt: tsAt(now) });
  assert.equal(stopped.counts.NOT_TRACKING, 1);
  assert.deepEqual(locatedEmployees(stopped.rows), []);
  assert.equal(assess(p, { ...s, companyId: 'b' }).counts.NOT_TRACKING, 1);
  assert.equal(assess(p, { ...s, employeeUid: 'other' }).counts.OUTSIDE, 0);
  assert.equal(assess(p, { ...s, precisionMode: undefined }).counts.UNKNOWN, 1);
  const rows = roster([e, { ...person('other'), companyId: 'b' }], [p]);
  assert.equal(summarize(rows, new Map(), now).counts.NOT_TRACKING, 1);
  assert.equal(summarize(rows, undefined, now).counts.UNKNOWN, 1);
  assert.equal(summarize([], new Map(), now).counts.All, 0);
});

test('an incident resolving on the last active page returns to the last populated page', () => {
  const incidents = Array.from({ length: 21 }, (_, i) => ({ id: String(i) }));
  assert.deepEqual(monitor.activePage(incidents, 1).items, [{ id: '20' }]);
  incidents.pop();
  assert.deepEqual(monitor.activePage(incidents, 1), { index: 0, items: incidents, more: false });
  assert.deepEqual(monitor.activePage([], 1), { index: 0, items: [], more: false });
});

test('elapsed time, Dhaka timestamps and separate lifecycle outcomes', () => {
  assert.equal(duration(tsAt(100), 3900100), '1 h 5 min');
  assert.equal(duration(tsAt(now), now - 10), 'Unavailable');
  assert.match(dhaka(tsAt(0)), /06:00:00/);
  assert.equal(incidentLabel(null, 'OUTSIDE'), 'Outside Zone');
  assert.match(incidentLabel(null, 'UNKNOWN'), /suspended/);
  assert.equal(incidentLabel('RETURNED'), 'Returned');
  for (const reason of ['SHARING_ENDED', 'CHECKED_OUT', 'ZONES_CHANGED', 'INACTIVE']) {
    assert.equal(incidentLabel(reason), 'Monitoring ended');
  }
});

function fixture() {
  let emit, subscriptions = 0, reads = 0;
  const docs = new Map();
  const sdk = {
    collection: (_, ...path) => path.join('/'), where: () => null, query: path => path,
    doc: (db, ...path) => [db, ...path].filter(Boolean).join('/'),
    onSnapshot(path, options, receive) {
      assert.match(path, /^companies\/a\/geofence/);
      subscriptions++; emit = receive;
      return () => subscriptions--;
    },
    async getDocFromServer(path) {
      reads++;
      return { data: () => docs.get(path) };
    },
  };
  const api = load('geofenceFeed', { 'firebase/firestore': sdk, './geofenceMonitoring': monitor,
    '../config/firebase': { firebase: { db: '' } } });
  const report = (uid, patch = {}) => {
    docs.set('companies/a/geofenceStates/' + uid, { ...state(uid), ...patch });
    docs.set('users/' + uid, person(uid));
  };
  const snapshot = (ids, fromCache = false) => {
    const docs = ids.map(uid => ({ id: 'incident-' + uid,
      data: () => ({ companyId: 'a', employeeUid: uid, resolution: null }) }));
    emit({ docs, metadata: { fromCache } });
  };
  return { api, report, snapshot, listeners: () => subscriptions, reads: () => reads,
    emit: value => emit(value) };
}
const admin = { ...person('boss'), role: 'admin' };
const settle = () => new Promise(resolve => setImmediate(resolve));

test('banners suppress login history, duplicate deliveries, cached snapshots, stale fixes and reconnect replay', async t => {
  const f = fixture();
  const shown = [];
  const stop = f.api.watchBanners(admin, banner => { if (banner) shown.push(banner.uid); });
  t.after(stop);
  f.snapshot(['old'], true);
  f.snapshot(['old']);
  assert.equal(f.reads(), 0);
  f.report('new');
  f.snapshot(['old','new']);
  f.snapshot(['old','new']);
  await settle();
  assert.deepEqual(shown, ['new']);
  f.snapshot([], true);
  f.snapshot(['new','old']);
  for (const [uid, patch] of [['stale',{ validUntil: tsAt(now) }], ['pending',{ status: 'PENDING_EXIT' }],
    ['unsure',{ status: 'UNKNOWN' }], ['old-engine',{ precisionMode: undefined }],
    ['cross',{ companyId: 'b' }], ['wrong',{ incidentId: 'other' }]]) {
    f.report(uid, patch);
    f.snapshot([uid]);
    await settle();
  }
  f.snapshot(['new']);
  await settle();
  assert.deepEqual(shown, ['new']);
});

test('logout cancels queued and in-flight banners, inactive and employee accounts never subscribe', async () => {
  const f = fixture();
  f.api.watchBanners(person('worker'), assert.fail);
  f.api.watchBanners({ ...admin, active: false }, assert.fail);
  assert.equal(f.listeners(), 0);
  const stop = f.api.watchBanners(admin, assert.fail);
  f.snapshot([]);
  f.report('x');
  f.snapshot(['x','y']);
  stop();
  await settle();
  assert.equal(f.listeners(), 0);
});

test('one scoped state subscription excludes forged records, clears cached visibility and releases on logout', () => {
  const f = fixture();
  let result;
  const stop = f.api.watchStates('a', data => { result = data; }, assert.fail);
  const changes = ['x','bad'].map(id => ({ type: 'added', doc: { id,
    data: () => ({ ...state(id), companyId: id === 'bad' ? 'b' : 'a' }) } }));
  f.emit({ docChanges: () => changes, metadata: {} });
  assert.equal(f.listeners(), 1);
  assert.deepEqual([...result.keys()], ['x']);
  f.emit({ docChanges: () => [], metadata: { fromCache: true } });
  assert.equal(result, undefined);
  stop();
  assert.equal(f.listeners(), 0);
});

test('small circles and narrow diagonal parcels get non-blocking guidance', () => {
  const { narrowZone, preciseZoneWarningRadius } = load('zoneGeometry');
  assert.equal(preciseZoneWarningRadius, 215.08);
  assert.ok(narrowZone({ radiusMeters: 175 }));
  assert.ok(narrowZone({ radiusMeters: 215 }));
  assert.ok(!narrowZone({ radiusMeters: 250 }));
  assert.ok(!narrowZone({ radiusMeters: 500 }));
  const points = [[0,0],[1,1],[1,1.001],[0,0.001]].map(([latitude,longitude]) => ({ latitude, longitude }));
  assert.ok(narrowZone({ type: 'polygon', points }));
});
