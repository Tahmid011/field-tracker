import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function fixture() {
  const profile = { uid: 'worker', companyId: 'a' };
  const auth = { currentUser: profile };
  const state = { profile, auth, calls: [], storage: new Map(), fixes: 0, lookups: 0 };
  const modules = {
    '../config/firebase': { firebase: { auth, db: {}, functions: {} } },
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      getItem: async key => state.storage.get(key),
      setItem: async (key, value) => state.storage.set(key, value),
      removeItem: async key => state.storage.delete(key),
    } },
    'firebase/functions': { httpsCallable: () => async payload => ({ data: await state.send(payload) }) },
    'firebase/firestore': { collection: () => ({}), doc: () => ({ id: 'stable' }) },
    './chatMedia': {
      persistChatAttachment: file => file, removeLocalChatFile() {},
      encodeChatAttachment: async () => 'bytes',
      uploadChatMedia: (_, payload) => state.send(payload),
    },
    './attendance': { attendanceLocation: async () => {
      state.fixes++;
      return { latitude: 23.81234567, longitude: 90.36234567, accuracy: 4.375 };
    } },
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-location': { reverseGeocodeAsync: async point => {
      state.lookups++;
      state.geocoded = point;
      return state.geocoder();
    } },
  };
  for (const name of ['transfers', 'chat', 'visitLocation', 'visits', 'liveTracking']) {
    const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } });
    const api = modules['./' + name] = {};
    new Function('require', 'exports', outputText)(id => modules[id], api);
    Object.assign(state, api);
  }
  state.setTransferProfile(profile);
  return state;
}

const noop = () => {};
test('attendance waits for matching confirmation and blocks concurrent attempts across remounts', async () => {
  const f = fixture();
  let release;
  const first = f.confirmAttendance('open', () => new Promise(resolve => { release = resolve; }));
  await assert.rejects(f.confirmAttendance('open', () => assert.fail()), /Still waiting/);
  release({ data: { shiftId: 'wrong' } });
  await assert.rejects(first, /not confirmed/);
  await assert.rejects(f.confirmAttendance(null, async () => ({ data: {} })), /not confirmed/);
  await f.confirmAttendance('open', async () => ({ data: { shiftId: 'open' } }));
});

test('lost upload and final responses resume existing photos and visit ID', async () => {
  const f = fixture();
  f.geocoder = () => [{ district: 'Mirpur-10', city: 'Dhaka', country: 'Bangladesh' }];
  const draft = { visitId: 'same', shiftId: 'shift', photos: ['cache:a','cache:b'], photoKeys: ['first'] };
  const saved = new Set();
  f.send = async payload => {
    assert.equal(payload.visitId, 'same');
    f.calls.push(payload.action);
    if (payload.action === 'recoverUpload') {
      assert.equal(payload.index, 1);
      if (f.calls.length === 1) throw new Error('offline');
      return { saved: false, photoKey: 'second' };
    }
    assert.deepEqual(payload.photoKeys, ['first', 'second']);
    assert.deepEqual(payload.location, { latitude: 23.81234567, longitude: 90.36234567, accuracy: 4.375 });
    assert.equal(payload.placeName, 'Mirpur-10, Dhaka, Bangladesh');
    if (!saved.has(payload.visitId)) {
      saved.add(payload.visitId);
      throw new Error('lost reply');
    }
    return { saved: true };
  };
  // A previous attempt uploaded the second photo but never received its receipt.
  const key = '@fieldtrack/visit/' + JSON.stringify([null,null,null,'a','worker']);
  f.storage.set(key, JSON.stringify(draft));
  const retry = () => f.submitVisit(f.profile, draft, true, noop);
  await assert.rejects(retry(), /offline/);
  await assert.rejects(retry(), /lost reply/);
  assert.equal((await f.loadVisitDraft(f.profile)).photoKeys.length, 2);
  await retry();
  assert.equal(saved.size, 1);
  assert.equal(f.fixes, 1);
  assert.equal(f.lookups, 1);
  assert.deepEqual(f.geocoded, { latitude: 23.81234567, longitude: 90.36234567 });
  assert.deepEqual(f.calls, ['recoverUpload', 'recoverUpload', 'submit', 'submit']);
  assert.equal(await f.loadVisitDraft(f.profile), null);
});

test('a failed geocoder cannot block a visit or repeat after a failed submit', async () => {
  const f = fixture();
  f.geocoder = () => { throw new Error('Network unavailable'); };
  const draft = { visitId: 'same', shiftId: 'shift', photos: ['saved'], photoKeys: ['first'], address: 'Shop 5' };
  f.storage.set('@fieldtrack/visit/' + JSON.stringify([null,null,null,'a','worker']), JSON.stringify(draft));
  let tries = 0;
  f.send = async payload => {
    assert.equal(payload.action, 'submit');
    assert.equal(payload.address, 'Shop 5');
    assert.equal('placeName' in payload, false);
    assert.equal(payload.location.accuracy, 4.375);
    if (++tries === 1) throw new Error('unconfirmed');
    return { saved: true };
  };
  await assert.rejects(f.submitVisit(f.profile, draft, true, noop), /unconfirmed/);
  await f.submitVisit(f.profile, draft, true, noop);
  assert.equal(f.fixes, 1);
  assert.equal(f.lookups, 1);
  assert.equal(await f.loadVisitDraft(f.profile), null);
});

test('pending text, photo and voice retain IDs, reject switched sessions and clear only on confirmation', async () => {
  const f = fixture();
  const room = { kind: 'group', id: 'room' };
  for (const kind of [null, 'photo', 'voice']) {
    const sent = [];
    f.send = async payload => {
      sent.push(payload.messageId);
      if (sent.length === 1) throw new Error('lost reply');
      return { id: 'confirmed' };
    };
    const pending = await f.queueChatMessage(f.profile, room, 'message', kind ? { kind, uri: 'local' } : undefined);
    const retry = () => f.sendChatMessage(f.profile, room, pending, noop);
    await assert.rejects(retry(), /lost reply/);
    assert.deepEqual(await f.loadPendingMessage(f.profile, room), pending);
    assert.equal(await f.loadPendingMessage({ ...f.profile, companyId: 'b' }, room), null);
    f.setTransferProfile(null);
    await assert.rejects(retry(), /Session changed/);
    f.setTransferProfile({ ...f.profile });
    await assert.rejects(retry(), /Session changed/);
    f.setTransferProfile(f.profile);
    await retry();
    assert.deepEqual(sent, [pending.id, pending.id]);
    assert.equal(await f.loadPendingMessage(f.profile, room), null);
  }
});

test('expired, future and eight-minute-old GPS points are never live', () => {
  const f = fixture();
  const live = (updated, expires = 900000) => f.isLivePoint({
    latitude: 23.123456, longitude: 90.123456, accuracy: 4.5,
    updatedAt: { toMillis: () => updated }, expiresAt: { toMillis: () => expires },
  }, 600000);
  assert.equal(live(120001), true);
  assert.equal(live(600001), false);
  assert.equal(live(120000), false);
  assert.equal(live(599999, 600000), false);
});

test('notification reconnect replaces cached results without multiplying listeners or unread items', () => {
  let groups, receive, dispose, feed;
  let listeners = 0;
  const modules = {
    react: {
      useState(initial) { return [initial, value => { feed = value; }]; },
      useEffect(effect) { dispose = effect(); },
    },
    '../config/firebase': { firebase: { db: {} } },
    './chat': {
      chatRoomKey: room => room.id,
      watchGroups(_, callback) { groups = callback; return noop; },
    },
    'firebase/firestore': {
      collection: noop,
      onSnapshot(_, options, callback) { listeners++; receive = callback; return () => listeners--; },
    },
  };
  const source = readFileSync(new URL('../src/services/notifications.ts', import.meta.url), 'utf8');
  const api = {};
  new Function('require', 'exports', ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(id => modules[id], api);
  api.useNotifications({ uid: 'a', role: 'admin' }, { current: true });
  const rooms = [{ id: 'g', kind: 'group', memberUids: ['a'] }];
  const snapshot = { metadata: { fromCache: false }, docs: [{ id: 'm', get: key => key === 'readAt' ? null : 'b' }] };
  groups(rooms);
  receive(snapshot);
  receive({ ...snapshot, metadata: { fromCache: true } });
  assert.equal(feed.loading, true);
  groups(rooms);
  receive(snapshot);
  receive(snapshot);
  assert.equal(feed.loading, false);
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].read, false);
  assert.equal(listeners, 1);
  dispose();
  assert.equal(listeners, 0);
});
