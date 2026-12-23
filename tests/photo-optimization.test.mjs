import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { decodeAttachment } from '../functions/chatMedia.js';

function jpeg(size) {
  return Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(size - 5), Buffer.from([255, 217])]);
}

function fixture(sizes) {
  const files = new Map(), attempts = [], store = new Map();
  const profile = { uid: 'worker', companyId: 'one' };
  const state = { profile, files, attempts, store };
  class File {
    constructor(...parts) { this.uri = parts.join('/'); }
    get exists() { return files.has(this.uri); }
    get size() { return files.get(this.uri)?.length; }
    async copy(other) {
      await new Promise(resolve => setImmediate(resolve));
      files.set(other.uri, files.get(this.uri));
    }
    create() { files.set(this.uri, Buffer.alloc(0)); }
    async write(data, options) {
      await new Promise(resolve => setImmediate(resolve));
      files.set(this.uri, Buffer.from(data, options.encoding));
    }
    delete() { files.delete(this.uri); }
    async base64() { return files.get(this.uri).toString('base64'); }
  }
  const pick = async options => {
    assert.equal(options.quality, 1);
    assert.equal(options.exif, false);
    return { assets: [{ uri: 'original', fileSize: files.get('original').length }] };
  };
  const mocks = {
    'expo-file-system': { File, Paths: { document: 'private', cache: 'cache' } },
    'expo-image-picker': { launchImageLibraryAsync: pick, launchCameraAsync: pick,
      requestCameraPermissionsAsync: async () => ({ granted: true }) },
    'expo-image-manipulator': {
      SaveFormat: { JPEG: 'jpeg' },
      ImageManipulator: { manipulate(source, { maxWidth, maxHeight }) {
        assert.equal(maxWidth, maxHeight);
        assert.ok(files.has(source));
        return { release() {}, async renderAsync() {
          return { release() {}, async saveAsync({ format, compress }) {
            assert.equal(format, 'jpeg');
            attempts.push([source, maxWidth, compress]);
            const uri = 'cache/' + attempts.length;
            files.set(uri, jpeg(sizes.shift() ?? 500000));
            return { uri };
          } };
        } };
      } },
    },
    '../config/firebase': { firebase: { auth: { currentUser: profile }, db: {} } },
    'firebase/functions': { httpsCallable: () => async payload => ({ data: await state.send(payload) }) },
    'firebase/firestore': { collection: () => ({}), doc: () => ({ id: 'stable' }) },
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      getItem: async key => store.get(key), setItem: async (key, value) => store.set(key, value),
      removeItem: async key => store.delete(key),
    } },
    './attendance': { attendanceLocation: async () => ({ accuracy: 10 }) },
    './visitLocation': { resolveVisitPlace: async () => undefined },
  };
  for (const name of ['photos', 'transfers', 'visits', 'chatMedia', 'chat']) {
    const source = readFileSync('src/services/' + name + '.ts', 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } });
    const api = mocks['./' + name] = {};
    new Function('require', 'exports', outputText)(id => mocks[id], api);
    Object.assign(state, api);
  }
  mocks['./chatMedia'].uploadChatMedia = (_, payload) => state.send(payload);
  state.setTransferProfile(profile);
  return state;
}

test('voice outbox and downloaded attachments are readable before their URIs are returned', async () => {
  const f = fixture([]);
  const voice = Buffer.from('recording');
  f.files.set('recording', voice);
  const message = await f.queueChatMessage(f.profile, { kind: 'private', id: 'room' }, '',
    { kind: 'voice', uri: 'recording', durationMs: 1500 });
  assert.deepEqual(f.files.get(message.attachment.uri), voice);
  const uri = await f.cacheChatMedia('received', voice.toString('base64'), 'audio/mp4');
  assert.deepEqual(f.files.get(uri), voice);
});

test('camera and gallery optimize from the original, clean oversized attempts and reject the exact limit', async () => {
  for (const size of [2_000_000, 5_000_000, 9_000_000]) {
    const f = fixture([810000, 700000, 610000, 570000, 500000, 499999]);
    const original = jpeg(size);
    f.files.set('original', original);
    const preview = await f.pickPhoto(size === 2_000_000);
    assert.equal(f.files.get('original'), original);
    assert.equal(f.files.size, 2);
    assert.equal(f.attempts.length, 6);
    assert.deepEqual(f.attempts[0], ['original', 1920, 0.93]);
    assert.deepEqual(f.attempts[5], ['original', 1664, 0.93]);
    const data = await f.photoData(preview);
    assert.equal(decodeAttachment({ kind: 'photo', data }).bytes.length, 499999);
    f.files.set(preview, jpeg(500000));
    await assert.rejects(f.photoData(preview), /500 KB/);
    assert.throws(() => decodeAttachment({ kind: 'photo', data: jpeg(500000).toString('base64') }), /500 KB/);
  }
});

test('an unachievable byte target stops for a crop or retake and keeps the source', async () => {
  const f = fixture([]);
  f.files.set('original', jpeg(600000));
  await assert.rejects(f.pickPhoto(false), /Crop.*retake/);
  assert.deepEqual([...f.files.keys()], ['original']);
  assert.equal(f.attempts.length, 20);
});

test('visit thumbnails use bounded aspect-preserving decodes, retry quality and release temporary JPEGs', async () => {
  const f = fixture([52000, 40001, 40000]);
  const original = jpeg(321000);
  f.files.set('reviewed', original);
  assert.equal(Buffer.from(await f.visitThumbnailData('reviewed'), 'base64').length, 40000);
  assert.deepEqual(f.attempts, [['reviewed',320,0.86], ['reviewed',320,0.72], ['reviewed',320,0.55]]);
  assert.deepEqual([...f.files.keys()], ['reviewed']);
  assert.equal(f.files.get('reviewed'), original);
  await assert.rejects(f.visitThumbnailData('reviewed'), /small photo preview/);
  assert.equal(f.attempts.at(-1)[1], 240);
  assert.equal(f.files.size, 1);
});

test('a lost visit upload receipt recovers both photos without regenerating or uploading a duplicate thumbnail', async () => {
  const f = fixture([321000, 26000]);
  f.files.set('original', jpeg(5000000));
  const uri = await f.pickPhoto(true);
  const expected = await f.photoData(uri);
  const uploads = [];
  f.send = async payload => {
    if (payload.action === 'recoverUpload') return { saved: false, photoKey: 'receipt' };
    if (payload.action === 'submit') {
      assert.deepEqual(payload.photoKeys, ['receipt']);
      return { saved: true };
    }
    assert.equal(Buffer.from(payload.thumbnail, 'base64').length, 26000);
    uploads.push([payload.visitId, payload.image === expected]);
    if (uploads.length === 1) throw new Error('offline');
    return { saved: false, photoKey: 'receipt' };
  };
  const draft = f.createVisitDraft({ storeName: 'Shop', address: 'Road', notes: '' }, [uri], 'shift');
  await assert.rejects(f.submitVisit(f.profile, draft, false, () => {}), /offline/);
  const saved = await f.loadVisitDraft(f.profile);
  assert.match(saved.photos[0], /^private\//);
  assert.equal(f.files.has(uri), false);
  await f.submitVisit(f.profile, saved, true, () => {});
  assert.deepEqual(uploads, [['stable', true]]);
  assert.equal(f.attempts.length, 2);
  assert.deepEqual([...f.files.keys()], ['original']);
});

test('private and group outboxes reuse optimized bytes and ID only in the same session', async () => {
  for (const kind of ['private', 'group']) {
    const f = fixture([420000]);
    f.files.set('original', jpeg(2000000));
    const room = { kind, id: 'one' };
    const preview = await f.pickChatPhoto(false);
    const expected = await f.photoData(preview.uri);
    const message = await f.queueChatMessage(f.profile, room, '', preview);
    f.removePhoto(preview.uri);
    let calls = 0;
    f.send = async payload => {
      assert.equal(payload.attachment.data, expected);
      assert.equal(payload.messageId, message.id);
      if (++calls === 1) throw new Error('timeout');
      return { id: message.id };
    };
    const retry = () => f.sendChatMessage(f.profile, room, message, () => {});
    await assert.rejects(retry(), /timeout/);
    f.setTransferProfile(null);
    await assert.rejects(retry(), /Session changed/);
    f.setTransferProfile(f.profile);
    await retry();
    assert.equal(calls, 2);
    assert.equal(f.attempts.length, 1);
    assert.deepEqual([...f.files.keys()], ['original']);
  }
});

test('pre-upgrade copies are replaced locally once, retaining old outbox IDs and visit receipts', async () => {
  const f = fixture([400000, 450000, 30000]);
  const room = { kind: 'group', id: 'room' };
  const chat = await f.queueChatMessage(f.profile, room, 'pending');
  const chatKey = [...f.store.keys()][0];
  const old = 'private/fieldtrack-chat-stable.img';
  f.files.set(old, jpeg(2000000));
  f.store.set(chatKey, JSON.stringify({ ...chat, attachment: { kind: 'photo', uri: old } }));
  const upgraded = await f.loadPendingMessage(f.profile, room);
  assert.equal(upgraded.id, chat.id);
  assert.equal(f.files.get(upgraded.attachment.uri).length, 400000);
  assert.deepEqual(await f.loadPendingMessage(f.profile, room), upgraded);

  const draft = { visitId: 'old', shiftId: 'shift', photos: ['confirmed', 'legacy'], photoKeys: ['receipt'] };
  f.files.set('legacy', jpeg(5000000));
  f.store.set('@fieldtrack/visit/' + JSON.stringify([null,null,null,'one','worker']), JSON.stringify(draft));
  f.send = async payload => {
    assert.equal(payload.visitId, 'old');
    if (payload.action === 'submit') {
      assert.deepEqual(payload.photoKeys, ['receipt','new']);
      return { saved: true };
    }
    assert.equal(payload.index, 1);
    if (payload.action === 'recoverUpload') return { saved: false, photoKey: null };
    assert.equal(Buffer.from(payload.image, 'base64').length, 450000);
    assert.equal(Buffer.from(payload.thumbnail, 'base64').length, 30000);
    return { saved: false, photoKey: 'new' };
  };
  await assert.rejects(f.submitVisit(f.profile, draft, true, () => {}), /Check the optimized photo/);
  const restored = await f.loadVisitDraft(f.profile);
  assert.ok(f.files.has(restored.photos[1]));
  await f.submitVisit(f.profile, restored, true, () => {});
  assert.equal(f.attempts.length, 3);
  assert.ok(f.files.has('legacy'));
});
