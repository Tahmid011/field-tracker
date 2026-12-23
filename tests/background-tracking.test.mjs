import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/backgroundTracking.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const liveSource = readFileSync(new URL('../src/services/liveTracking.ts', import.meta.url), 'utf8');
const live = ts.transpileModule(liveSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const shift = { uid: 'worker', companyId: 'company', shiftId: 'shift' };

function fixture(expoGo = false) {
  const state = { shift: { ...shift, employeeUid: shift.uid }, now: 120_000, permission: true, online: true, started: false, authUid: shift.uid };
  const writes = [];
  let stored = null;
  let task;
  let options;
  const modules = {
    expo: { isRunningInExpoGo: () => expoGo },
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      getItem: async () => state.changedEnvironment ? JSON.stringify({ ...shift, environment: 'another-project' }) : stored,
      setItem: async (_key, value) => { stored = value; },
      removeItem: async () => {
        if (state.storageFailure) throw new Error('Storage unavailable');
        stored = null;
      },
    } },
    'expo-location': {
      Accuracy: { Balanced: 3, High: 4 },
      getForegroundPermissionsAsync: async () => ({ granted: true, android: { accuracy: state.accuracy ?? 'fine' } }),
      getBackgroundPermissionsAsync: async () => ({ granted: state.permission }),
      hasServicesEnabledAsync: async () => true,
      hasStartedLocationUpdatesAsync: async () => state.started,
      startLocationUpdatesAsync: async (_name, registration) => {
        assert.equal(state.started, false, 'duplicate native start');
        state.started = true;
        options = registration;
      },
      stopLocationUpdatesAsync: async () => { state.started = false; },
    },
    'expo-task-manager': {
      isAvailableAsync: async () => true,
      defineTask: (_name, handler) => { task = handler; },
    },
    'firebase/firestore': {
      doc: (_, collection, uid) => ({ collection, uid }),
      serverTimestamp: () => state.now,
      updateDoc: async (_, patch) => { state.stopSignal = patch; },
      Timestamp: { fromMillis: n => n },
      async runTransaction(_, callback) {
        if (state.throttled) throw { code: 'permission-denied' };
        return callback({ set: (ref, point) => {
          assert.equal(ref.collection, 'liveLocations');
          state.point = point;
          writes.push([ref.uid, point.companyId, point.shiftId, point.latitude, point.longitude, point.accuracy]);
        } });
      },
      getDocFromServer: async () => {
        if (state.suspended) throw { code: 'permission-denied' };
        if (!state.online) throw { code: 'unavailable' };
        await state.beforeShiftRead?.();
        return { data: () => state.shift };
      },
    },
    'react-native': {
      Platform: { OS: 'android', Version: 35 },
      AppState: { currentState: 'active' },
      PermissionsAndroid: { PERMISSIONS: { POST_NOTIFICATIONS: 'notifications' }, check: async () => true },
    },
    '../config/firebase': {
      firebase: { db: {}, auth: { authStateReady: async () => {}, get currentUser() { return { uid: state.authUid }; } } },
    },
    './liveTracking': {},
  };
  new Function('require', 'exports', 'Date', live)(name => modules[name], modules['./liveTracking'], { now: () => state.now });
  const api = {};
  new Function('require', 'exports', 'Date', outputText)(name => {
    if (expoGo && name === 'expo-task-manager') assert.fail('Expo Go must not load the native task');
    return modules[name];
  }, api, { now: () => state.now });
  const fix = (timestamp, latitude) => ({ timestamp, coords: { latitude, longitude: 90, accuracy: 10 } });
  return {
    api, state, writes, options: () => options,
    consent: () => JSON.parse(stored),
    replaceConsent: value => { stored = JSON.stringify(value); },
    fix, live: modules['./liveTracking'],
    deliver: (locations = [fix(state.now, 23), fix(state.now - 500, 24)]) => task({ data: { locations } }),
  };
}

test('background handoff preserves the sharing session and explicit stop sends no coordinates', async () => {
  const { api, live, state, deliver, fix } = fixture();
  await live.publishLiveLocation(shift, fix(state.now, 23), live.liveUpdateIntervalMs, () => true);
  const id = state.point.sharingId;
  assert.ok(id);
  await api.startBackgroundTracking(shift, () => true);
  state.now += 300000;
  await deliver();
  assert.equal(state.point.sharingId, id);
  assert.equal(state.point.fixAt, state.now);
  await api.stopBackgroundTracking();
  assert.deepEqual(state.stopSignal, { sharingId: id, sharingStoppedAt: state.now });
});

test('old consent never restores or authorizes a headless fix and renewal starts a fresh registration', async () => {
  for (const headless of [true, false]) {
    const { api, state, deliver, consent, replaceConsent, writes } = fixture();
    await api.startBackgroundTracking(shift, () => true);
    const { consentVersion, consentedAt, ...old } = consent();
    assert.equal(consentVersion, 2);
    assert.equal(consentedAt, state.now);
    replaceConsent(old);
    if (headless) await deliver();
    else assert.equal(await api.restoreBackgroundTracking(shift.uid, shift.companyId), null);
    assert.equal(state.started, false);
    assert.equal(consent(), null);
    assert.equal(writes.length, 0);
    assert.equal(state.stopSignal.sharingId, old.sharingId);
    assert.equal(await api.startBackgroundTracking(shift, () => true), true);
    assert.notEqual(consent().sharingId, old.sharingId);
    const session = await api.restoreBackgroundTracking(shift.uid, shift.companyId);
    assert.equal(session.sharingId, consent().sharingId);
    await deliver();
    assert.equal(writes.length, 1);
  }
});

test('background honors Android precision and never reuses fixes from before consent', async () => {
  for (const [access, requested, reported] of [['fine', 4, 'precise'], ['coarse', 3, 'approximate']]) {
    const { api, state, writes, deliver, options, fix } = fixture();
    state.accuracy = access;
    await api.startBackgroundTracking(shift, () => true);
    assert.equal(options().accuracy, requested);
    assert.equal(options().timeInterval, 300000);
    await deliver([fix(state.now - 100, 23), null]);
    assert.equal(writes.length, 0);
    const accuracy = access === 'fine' ? 6.125 : 560.25;
    await deliver([{ timestamp: state.now, coords: { latitude: 23.1234562, longitude: 90.4567889, accuracy } }]);
    assert.deepEqual(writes, [[shift.uid, shift.companyId, shift.shiftId, 23.123456, 90.456789, accuracy]]);
    assert.equal(state.point.permissionAccuracy, reported);
  }
});

test('Expo Go skips the native task and leaves foreground sharing available', async () => {
  const { api } = fixture(true);
  assert.equal(await api.supportsBackgroundTracking(), false);
});

test('repeated starts reuse one native task and keep five-minute updates even when stationary', async () => {
  const { api, state, writes, deliver, options } = fixture();
  const start = () => api.startBackgroundTracking(shift, () => true);
  assert.deepEqual(await Promise.all([start(), start()]), [true, true]);
  assert.equal(options().timeInterval, 300_000);
  for (let i = 0; i < 12; i++) {
    await deliver();
    state.now += options().timeInterval;
  }
  assert.equal(writes.length, 12);
});

test('hour of moving background fixes survives alternating network delays and permission loss during verification', async () => {
  const { api, state, writes, deliver, fix } = fixture();
  await api.startBackgroundTracking(shift, () => true);
  const start = state.now;
  for (let i = 0; i < 12; i++) {
    const timestamp = start + i * 300_000;
    state.now = timestamp + (i % 2 ? 0 : 15_000);
    await deliver([fix(timestamp, 23 + i / 100)]);
  }
  assert.equal(writes.length, 12);
  state.now += 300_000;
  state.beforeShiftRead = () => { state.permission = false; };
  await deliver();
  assert.equal(state.started, false);
  assert.equal(writes.length, 12);
});

test('mode handoff, stale batches and callback jitter preserve fresh updates', async () => {
  const { api, state, writes, deliver, fix, live } = fixture();
  await live.publishLiveLocation(shift, fix(state.now, 23), live.liveUpdateIntervalMs, () => true);
  await api.startBackgroundTracking(shift, () => true);
  await deliver();
  assert.equal(writes.length, 1);
  state.now += 299_500;
  await deliver([fix(state.now - 61_000, 22)]);
  await deliver([fix(state.now - 100, 24), fix(state.now, 95)]);
  assert.deepEqual(writes.map(point => point[3]), [23, 24]);
  state.now += 10_000;
  state.suspended = true;
  await deliver([]);
  assert.equal(state.started, false);
});

test('background registration has a persistent notification and publishes only the newest fix per interval', async () => {
  const { api, state, writes, deliver, options } = fixture();
  assert.equal(await api.startBackgroundTracking(shift, () => true), true);
  assert.match(options().foregroundService.notificationTitle, /FieldTrack/);
  assert.equal(options().foregroundService.killServiceOnDestroy, true);
  await deliver();
  await deliver();
  assert.deepEqual(writes, [[shift.uid, shift.companyId, shift.shiftId, 23, 90, 10]]);
  state.now += 300_000;
  await deliver();
  assert.equal(writes.length, 2);
});

test('offline fixes are discarded and fresh fixes can publish after reconnection', async () => {
  const { api, state, writes, deliver } = fixture();
  await api.startBackgroundTracking(shift, () => true);
  state.online = false;
  await deliver();
  assert.equal(writes.length, 0);
  assert.equal(state.started, true);
  state.online = true;
  await deliver();
  assert.equal(writes.length, 0);
  state.now += 300_000;
  await deliver();
  assert.equal(writes.length, 1);
});

test('a foreground write just before switching modes does not stop background sharing', async () => {
  const { api, state, writes, deliver } = fixture();
  await api.startBackgroundTracking(shift, () => true);
  state.throttled = true;
  await deliver();
  assert.equal(state.started, true);
  assert.equal(writes.length, 0);
  state.now += 300_000;
  state.throttled = false;
  await deliver();
  assert.equal(writes.length, 1);
});

test('permission withdrawal, a different account, shift end and explicit stop cancel sharing', async () => {
  for (const interrupt of [
    ({ state }) => { state.permission = false; },
    ({ state }) => { state.accuracy = 'coarse'; },
    ({ state }) => { state.beforeShiftRead = () => { state.accuracy = 'coarse'; }; },
    ({ state }) => { state.suspended = true; },
    ({ state }) => { state.authUid = 'other'; },
    ({ state }) => { state.changedEnvironment = true; },
    ({ state }) => { state.beforeShiftRead = () => { state.authUid = undefined; }; },
    ({ state }) => { state.shift.shiftId = 'next-shift'; },
    ({ state }) => { state.shift = undefined; },
    ({ api }) => api.stopBackgroundTracking(),
  ]) {
    const scenario = fixture();
    const { api, state, writes, deliver } = scenario;
    await api.startBackgroundTracking(shift, () => true);
    await interrupt(scenario);
    await deliver();
    assert.equal(state.started, false);
    assert.equal(writes.length, 0);
    assert.equal(await api.restoreBackgroundTracking(shift.uid, shift.companyId), null);
  }
});

test('a failed consent cleanup still stops Android updates and blocks pending fixes', async () => {
  const { api, state, writes, deliver } = fixture();
  await api.startBackgroundTracking(shift, () => true);
  state.storageFailure = true;
  await assert.rejects(api.stopBackgroundTracking(), /Storage unavailable/);
  await deliver();
  assert.equal(state.started, false);
  assert.equal(writes.length, 0);
});

test('stop while starting cannot leave a registered service', async () => {
  const { api, state } = fixture();
  let stopping;
  state.beforeShiftRead = () => { stopping = api.stopBackgroundTracking(); };
  assert.equal(await api.startBackgroundTracking(shift, () => true), false);
  await stopping;
  assert.equal(state.started, false);
});

test('stopping while the task is verifying a shift prevents the fix from publishing', async () => {
  const { api, state, writes, deliver } = fixture();
  await api.startBackgroundTracking(shift, () => true);
  let verificationStarted;
  const verifying = new Promise(resolve => { verificationStarted = resolve; });
  let finishVerification;
  state.beforeShiftRead = () => new Promise(resolve => { finishVerification = resolve; verificationStarted(); });
  const pending = deliver();
  await verifying;
  await api.stopBackgroundTracking();
  finishVerification();
  await pending;
  assert.equal(writes.length, 0);
  assert.equal(state.started, false);
});
