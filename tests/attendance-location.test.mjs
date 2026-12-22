import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/attendance.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const coords = { latitude: 23.8109, longitude: 90.3674, accuracy: 5 };
const fix = { coords, timestamp: Date.now(), mocked: true };

function acquire(current, cached, dev = true) {
  const api = {};
  const modules = {
    'react-native': { AppState: { currentState: 'active' } },
    'expo-location': {
      Accuracy: { High: 4 },
      requestForegroundPermissionsAsync: async () => ({ granted: true }),
      hasServicesEnabledAsync: async () => true,
      getCurrentPositionAsync: async options => {
        assert.deepEqual(options, { accuracy: 4, mayShowUserSettingsDialog: false });
        return current();
      },
      getLastKnownPositionAsync: async options => {
        assert.deepEqual(options, { maxAge: 15_000, requiredAccuracy: 100 });
        return cached;
      },
    },
  };
  new Function('require', 'exports', '__DEV__', outputText)(name => modules[name], api, dev);
  return api.attendanceLocation();
}

test('accepts a fresh simulated Android fix in development', async () => {
  assert.deepEqual(await acquire(() => fix, null), coords);
});

test('uses a recent native fix if the current provider fails', async () => {
  assert.deepEqual(await acquire(() => { throw new Error('Provider failed'); }, fix), coords);
});

test('rejects stale, inaccurate and out-of-range fallback fixes', async () => {
  for (const [cached, reason] of [
    [{ ...fix, timestamp: fix.timestamp - 16_000 }, /stale/],
    [{ ...fix, coords: { ...coords, accuracy: 101 } }, /worse than 100 m/],
    [{ ...fix, coords: { ...coords, latitude: 91 } }, /invalid coordinates/],
  ]) {
    await assert.rejects(acquire(() => null, cached), reason);
  }
});

test('rejects a fix marked simulated in production', async () => {
  await assert.rejects(acquire(() => fix, fix, false), /simulated location/);
});
