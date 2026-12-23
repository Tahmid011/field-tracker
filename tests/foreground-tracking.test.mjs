import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function fixture() {
  const state = { now: 120_000, writes: [], timers: new Set(), starts: 0, stops: 0 };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const effects = [], slots = [];
  let cursor, change, shift, position, tracking;
  const react = {
    useState(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = value;
      return [slots[index], next => { slots[index] = next; }];
    },
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useEffect(start, deps) {
      const i = cursor++;
      if (effects[i] && deps.every((value, j) => value === effects[i].deps[j])) return;
      effects[i]?.stop?.();
      effects[i] = { deps, stop: start() };
    },
  };
  const AppState = { currentState: 'active', addEventListener(_, receive) { change = receive; return { remove() {} }; } };
  const modules = {
    react, 'react-native': { AppState },
    './attendance': { watchOpenShift(_, receive, fail) { shift = receive; state.deny = fail; return () => {}; } },
    './backgroundTracking': {
      supportsBackgroundTracking: async () => false,
      stopBackgroundTracking: async () => {},
    },
    'expo-location': {
      Accuracy: { Balanced: 3, High: 4 },
      getForegroundPermissionsAsync: async () => ({ granted: !state.denied, android: { accuracy: state.permission ?? 'fine' } }),
      hasServicesEnabledAsync: async () => true,
      async watchPositionAsync(options, listener) {
        state.starts++;
        await state.beforeWatch?.();
        state.interval = options.timeInterval;
        state.accuracy = options.accuracy;
        position = listener;
        return { remove() { state.stops++; } };
      },
    },
    '../config/firebase': { firebase: { db: {}, auth: { currentUser: { uid: 'worker' } } } },
    'firebase/firestore': {
      doc: () => ({}), serverTimestamp: () => state.now, Timestamp: { fromMillis: n => n },
      updateDoc: async (_, patch) => { state.stopSignal = patch; },
      async runTransaction(_, callback) {
        if (state.offline) throw new Error('offline');
        return callback({ set: (_, point) => state.writes.push(point) });
      },
    },
  };
  for (const name of ['liveTracking', 'useForegroundTracking']) {
    const source = readFileSync('src/services/' + name + '.ts', 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    new Function('require', 'exports', 'Date', 'setInterval', 'clearInterval', outputText)(
      id => modules[id], modules['./' + name] = {}, { now: () => state.now },
      fn => { state.timers.add(fn); return fn; }, fn => state.timers.delete(fn));
  }
  function render() {
    cursor = 0;
    tracking = modules['./useForegroundTracking'].useForegroundTracking({ uid: 'worker', companyId: 'company', role: 'employee' });
    return tracking;
  }
  render();
  return {
    state, render, shift, flush,
    async start() { tracking.enable(); shift('shift', true); render(); await flush(); },
    async app(next) { AppState.currentState = next; change(next); render(); await flush(); },
    deliver: (latitude = 23, accuracy = 10, timestamp = state.now, longitude = 90) =>
      position({ timestamp, coords: { latitude, longitude, accuracy } }),
    unmount: () => effects.forEach(effect => effect.stop?.()),
  };
}

test('pause signals only the old sharing session and preserves sensor identity across writes', async () => {
  const f = fixture();
  await f.start();
  f.state.now += 1500;
  await f.deliver(23, 80, f.state.now - 1200);
  const first = f.state.writes[0];
  assert.equal(first.fixAt, f.state.now - 1200);
  assert.ok(first.sharingId);
  await f.app('background');
  assert.deepEqual(f.state.stopSignal, { sharingId: first.sharingId, sharingStoppedAt: f.state.now });
  f.state.now += 300000;
  await f.app('active');
  await f.deliver();
  assert.notEqual(f.state.writes[1].sharingId, first.sharingId);
});

test('foreground publishes six places and unrounded accuracy only for post-consent fixes', async () => {
  const f = fixture();
  await f.start();
  assert.equal(f.state.accuracy, 4);
  await f.deliver(23, 4, f.state.now - 1);
  await f.deliver(23, -1);
  await f.deliver(23, NaN);
  await f.deliver(23, 5, f.state.now, Infinity);
  assert.equal(f.state.writes.length, 0);
  await f.deliver(23.81091268, 4.375, f.state.now, -90.3674894);
  const [record] = f.state.writes;
  assert.deepEqual([record.latitude, record.longitude, record.accuracy, record.permissionAccuracy],
    [23.810913, -90.367489, 4.375, 'precise']);
  assert.equal(record.fixAt, f.state.now);
  assert.equal(record.coordinateDecimals, 6);
  f.state.permission = 'coarse';
  f.state.now += 300000;
  await f.deliver();
  assert.equal(f.state.writes.length, 1);
  assert.equal(f.state.stops, 1);
});

test('approximate access stays balanced and a weak fix is reported honestly', async () => {
  const f = fixture();
  f.state.permission = 'coarse';
  await f.start();
  assert.equal(f.state.accuracy, 3);
  await f.deliver(23.000005, 752.5);
  assert.equal(f.state.writes[0].permissionAccuracy, 'approximate');
  assert.equal(f.state.writes[0].accuracy, 752.5);
  assert.equal(f.render().access, 'approximate');
  assert.match(f.render().message, /Low accuracy/);
});

test('one hour of foreground callbacks reports every five minutes whether stationary or moving', async () => {
  for (const moving of [false, true]) {
    const f = fixture();
    await f.start();
    assert.equal(f.state.interval, 300_000);
    for (let t = 0; t < 3_600_000; t += f.state.interval) {
      await f.deliver(23 + (moving ? t / 10_000_000 : (t / f.state.interval % 2) * 0.0002));
      f.state.now += f.state.interval;
    }
    assert.equal(f.state.writes.length, 12);
    for (const [i, point] of f.state.writes.entries()) {
      if (i) assert.ok(point.updatedAt - f.state.writes[i - 1].updatedAt === 300_000);
    }
    assert.equal(f.state.starts, 1);
    f.unmount();
    assert.equal(f.state.stops, 1);
    assert.equal(f.state.timers.size, 0);
  }
});

test('early callbacks are suppressed, scheduled movement and stationary fixes are sent', async () => {
  const { start, deliver, state } = fixture();
  await start();
  await deliver(23.00049);
  state.now += 40_000;
  await deliver(23.00051);
  assert.equal(state.writes.length, 1);
  state.now += 260_000;
  await deliver(23.00051);
  state.now += 300_000;
  await deliver(23.002);
  assert.deepEqual(state.writes.map(p => p.latitude), [23.00049, 23.00051, 23.002]);
});

test('permission withdrawal stops polling and ignores subsequent fixes', async () => {
  const f = fixture();
  await f.start();
  f.state.denied = true;
  for (const tick of f.state.timers) await tick();
  await f.deliver();
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.state.stops, 1);
  assert.equal(f.state.timers.size, 0);
});

test('weak, stale and offline fixes cannot block a fresh improvement or replay after reconnect', async () => {
  const { start, deliver, state } = fixture();
  await start();
  await deliver(23, null);
  await deliver(23, 11000);
  await deliver(23, 10, state.now - 41000);
  await deliver(91);
  await deliver(23, 10, NaN);
  assert.equal(state.writes.length, 0);
  await deliver(23, 300);
  state.now += 300000;
  await deliver(23, 15);
  assert.deepEqual(state.writes.map(p => p.accuracy), [300, 15]);
  state.now += 300000;
  state.offline = true;
  await deliver(24);
  state.offline = false;
  await deliver(24); // Same failed fix must never replay.
  state.now += 300000;
  await deliver(25);
  assert.deepEqual(state.writes.map(p => p.latitude), [23, 23, 25]);
});

test('foreground watches require consent and server confirmation, pause off-screen and clean up once', async () => {
  const f = fixture();
  f.shift('shift', true);
  f.render();
  await f.flush();
  assert.equal(f.state.starts, 0);
  f.shift('shift', false);
  f.render().enable();
  assert.equal(f.render().confirmedShift, undefined);
  await f.flush();
  assert.equal(f.state.starts, 0);
  f.shift('shift', true);
  assert.equal(f.render().confirmedShift, 'shift');
  await f.flush();
  await f.app('background');
  await f.deliver();
  assert.equal(f.state.timers.size, 0);
  await f.app('active');
  await f.deliver();
  assert.equal(f.state.starts, 2);
  assert.equal(f.state.writes.length, 1);
  f.shift(null, true);
  assert.equal(f.render().confirmedShift, null);
  f.shift('next', true);
  f.render();
  await f.flush();
  assert.equal(f.state.starts, 2);
  assert.equal(f.state.stops, 2);
  assert.equal(f.state.timers.size, 0);
});

test('pending watch setup and late callbacks cannot outlive stop, denial or unmount', async () => {
  for (const cancel of [f => f.render().stop(), f => f.state.deny(), f => f.unmount()]) {
    const f = fixture();
    let release;
    f.state.beforeWatch = () => new Promise(resolve => { release = resolve; });
    await f.start();
    cancel(f);
    release();
    await f.flush();
    await f.deliver();
    assert.equal(f.state.writes.length, 0);
    assert.equal(f.state.stops, 1);
    assert.equal(f.state.timers.size, 0);
  }
});
