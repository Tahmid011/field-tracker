import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { FirebaseError } from 'firebase/app';

// Exercise the real gate's callbacks with deterministic Auth and snapshot ordering.
const source = readFileSync(new URL('../src/screens/AuthGate.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022,
} });

function fixture(t) {
  let change, resume, receive, deny, cleanup;
  let stopped = 0;
  const profiles = [];
  const auth = { currentUser: null };
  const react = {
    createElement() {},
    useEffect(effect) { cleanup = effect(); },
    useState(value) { return [value, next => { if (next?.uid && next.role) profiles.push(next.uid); }]; },
  };
  const modules = {
    react: { ...react, default: react },
    'react-native': {
      StatusBar: {}, StyleSheet: { create: value => value }, AppState: {
        addEventListener(_, listener) { resume = listener; return { remove() {} }; },
      },
    },
    'firebase/app': { FirebaseError },
    'firebase/auth': {
      onAuthStateChanged(_, listener) { change = listener; return () => {}; },
      async signOut() { auth.currentUser = null; change(null); },
    },
    'firebase/firestore': {
      doc() {},
      onSnapshot(_, options, listener, error) { receive = listener; deny = error; return () => {}; },
    },
    '../config/firebase': { firebase: { auth }, isEmulator: false },
    '../services/transfers': { setTransferProfile(profile) { auth.verified = profile; } },
    '../services/backgroundTracking': { async stopBackgroundTracking() { stopped++; } },
    '../ui/theme': { type: {}, colors: {}, space: {}, radius: {} },
  };
  const api = {};
  new Function('require', 'exports', outputText)(name => modules[name] ?? {}, api);
  api.default({});
  t.after(() => cleanup());
  return {
    profiles, auth, stopped: () => stopped, resume: () => resume('active'), deny: () => deny({ code: 'permission-denied' }),
    switchTo(user) { auth.currentUser = user; change(user); return receive; },
  };
}

test('the gate ignores cached, pending and previous-account profiles and stops sharing on denial', t => {
  const gate = fixture(t);
  const snapshot = { metadata: {}, data: () => ({ active: true, companyId: 'a', role: 'employee' }) };
  const previous = gate.switchTo({ uid: 'old' });
  previous({ ...snapshot, metadata: { fromCache: true } });
  previous({ ...snapshot, metadata: { hasPendingWrites: true } });
  const current = gate.switchTo({ uid: 'current' });
  previous(snapshot);
  current(snapshot);
  assert.deepEqual(gate.profiles, ['current']);
  assert.equal(gate.stopped(), 1);
  gate.deny();
  assert.equal(gate.stopped(), 2);
});

test('disconnection locks transfers until the same listener verifies a fresh profile', t => {
  const gate = fixture(t);
  const receive = gate.switchTo({ uid: 'worker' });
  const snapshot = { metadata: {}, data: () => ({ active: true, companyId: 'a', role: 'employee' }) };
  receive(snapshot);
  const original = gate.auth.verified;
  assert.equal(original.uid, 'worker');
  receive({ ...snapshot, metadata: { fromCache: true } });
  assert.equal(gate.auth.verified, null);
  receive(snapshot);
  assert.notEqual(original, gate.auth.verified);
  assert.equal(gate.auth.verified.uid, 'worker');
});

test('an expired production session stops sharing and signs out on resume', async t => {
  const gate = fixture(t);
  gate.switchTo({ uid: 'worker', async getIdToken() { throw new FirebaseError('auth/user-token-expired', 'expired'); } });
  gate.resume();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(gate.auth.currentUser, null);
  assert.ok(gate.stopped());
});
