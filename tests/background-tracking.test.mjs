import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/backgroundTracking.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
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
      Accuracy: { Balanced: 3 },
      getForegroundPermissionsAsync: async () => ({ granted: true }),
      getBackgroundPermissionsAsync: async () => ({ granted: state.permission }),
      hasServicesEnabledAsync: async () => true,
      hasStartedLocationUpdatesAsync: async () => state.started,
      startLocationUpdatesAsync: async (_name, registration) => { state.started = true; options = registration; },
      stopLocationUpdatesAsync: async () => { state.started = false; },
    },
    'expo-task-manager': {
      isAvailableAsync: async () => true,
      defineTask: (_name, handler) => { task = handler; },
    },
    'firebase/firestore': {
      doc: () => ({}),
      getDocFromServer: async () => {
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
    './liveTracking': {
      publishLiveLocation: async (...args) => {
        if (state.throttled) throw { code: 'permission-denied' };
        if (args.at(-1)()) writes.push(args.slice(0, -1));
      },
    },
  };
  const api = {};
  new Function('require', 'exports', 'Date', outputText)(name => {
    if (expoGo && name === 'expo-task-manager') assert.fail('Expo Go must not load the native task');
    return modules[name];
  }, api, { now: () => state.now });
  const fix = (timestamp, latitude) => ({ timestamp, coords: { latitude, longitude: 90, accuracy: 10 } });
  return {
    api, state, writes, options: () => options,
    deliver: () => task({ data: { locations: [fix(state.now, 23), fix(state.now - 500, 24)] } }),
  };
}

test('Expo Go skips the native task and leaves foreground sharing available', async () => {
  const { api } = fixture(true);
  assert.equal(await api.supportsBackgroundTracking(), false);
});

test('background registration has a persistent notification and publishes only the newest fix per interval', async () => {
  const { api, state, writes, deliver, options } = fixture();
  assert.equal(await api.startBackgroundTracking(shift, () => true), true);
  assert.match(options().foregroundService.notificationTitle, /FieldTrack/);
  assert.equal(options().foregroundService.killServiceOnDestroy, true);
  await deliver();
  await deliver();
  assert.deepEqual(writes, [[shift.uid, shift.companyId, shift.shiftId, 23, 90, 10]]);
  state.now += 60_000;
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
  state.now += 60_000;
  state.online = true;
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
  state.now += 60_000;
  state.throttled = false;
  await deliver();
  assert.equal(writes.length, 1);
});

test('permission withdrawal, a different account, shift end and explicit stop cancel sharing', async () => {
  for (const interrupt of [
    ({ state }) => { state.permission = false; },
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
