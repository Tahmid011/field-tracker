import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { thumbnailPath, removeVisitThumbnail } from '../functions/visitThumbnails.js';

function load(file, imports) {
  const { outputText } = ts.transpileModule(readFileSync('src/' + file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, name => imports[name]);
  return api;
}

const worker = { uid: 'worker', role: 'employee', companyId: 'a', active: true };
const visit = { id: 'visit', companyId: 'a', employeeUid: worker.uid, photoTypes: ['jpeg','jpeg'], photoThumbnails: [true,false] };
function fixture() {
  const auth = { currentUser: worker };
  const calls = [];
  const mocks = {
    '../config/firebase': { firebase: { auth } },
    'firebase/functions': { httpsCallable: () => payload => new Promise((resolve, reject) => calls.push({
      payload, fail: reject, reply: (image = 'test') => resolve({ data: { image, contentType: 'image/jpeg' } }),
    })) },
  };
  const transfers = mocks['./transfers'] = load('services/transfers.ts', mocks);
  mocks['./visits'] = load('services/visits.ts', mocks);
  const { createVisitMedia } = load('services/visitMedia.ts', mocks);
  transfers.setTransferProfile(worker);
  return { auth, calls, media: createVisitMedia(worker), createVisitMedia, ...transfers };
}

test('preview and full photo have independent, coalesced requests and legacy previews never fetch originals', async () => {
  const { calls, media } = fixture();
  await assert.rejects(media.get(visit, 1, 'thumbnail'));
  await assert.rejects(media.get({ ...visit, photoThumbnails: undefined }, 0, 'thumbnail'));
  assert.equal(calls.length, 0);
  const first = media.get(visit, 0, 'thumbnail');
  const duplicate = media.get(visit, 0, 'thumbnail');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].payload, { visitId: visit.id, index: 0, action: 'thumbnail' });
  calls[0].reply();
  assert.equal(await first, await duplicate);
  assert.equal(await media.get(visit, 0, 'thumbnail'), await first);
  const full = media.get(visit, 0, 'photo');
  assert.equal(calls[1].payload.action, 'photo');
  calls[1].reply('full');
  assert.notEqual(await full, await first);
  const older = media.get(visit, 1, 'photo');
  calls[2].fail(new Error('offline'));
  await assert.rejects(older, /offline/);
  const retry = media.get(visit, 1, 'photo');
  calls[3].reply();
  await retry;
  assert.equal(calls.length, 4);
});

test('verified account and company are required even on a cache hit or late response', async () => {
  const f = fixture();
  for (const patch of [{ companyId: 'b' }, { employeeUid: 'peer' }]) {
    await assert.rejects(f.media.get({ ...visit, ...patch }, 0, 'thumbnail'));
  }
  assert.equal(f.calls.length, 0);
  const first = f.media.get(visit, 0, 'thumbnail');
  f.calls[0].reply();
  await first;
  const late = f.media.get(visit, 0, 'photo');
  f.setTransferProfile(null);
  f.calls[1].reply();
  await assert.rejects(late, /Session changed/);
  await assert.rejects(f.media.get(visit, 0, 'thumbnail'), /Session changed/);
  const admin = { ...worker, role: 'admin', uid: 'boss' };
  f.auth.currentUser = admin;
  f.setTransferProfile(admin);
  const next = f.createVisitMedia(admin).get(visit, 0, 'thumbnail');
  assert.equal(f.calls.length, 3);
  f.calls[2].reply();
  await next;
});

test('cache expires and evicts by count and size, and retries decoding errors', async t => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const { media, calls } = fixture();
  async function fetch(id, bytes) {
    const request = media.get({ ...visit, id }, 0, 'photo');
    calls.at(-1).reply(bytes);
    await request;
  }
  for (let i = 0; i < 49; i++) await fetch(String(i));
  await fetch('48');
  assert.equal(calls.length, 49);
  await fetch('0');
  assert.equal(calls.length, 50);
  now += 300001;
  await fetch('0');
  assert.equal(calls.length, 51);
  await fetch('one', 'x'.repeat(4_000_000));
  await fetch('two', 'x'.repeat(4_000_000));
  await fetch('one');
  assert.equal(calls.length, 54);
  media.invalidate({ ...visit, id: 'one' }, 0, 'photo');
  await fetch('one');
  media.clear();
  await fetch('one');
  assert.equal(calls.length, 56);
});

test('thumbnail cleanup ignores unrelated files, repeated events and replaced parents', async () => {
  const parent = 'visitPhotos/a/worker/' + 'v'.repeat(20) + '/2-' + 'a'.repeat(64);
  const path = thumbnailPath(parent);
  assert.ok(path.includes('/thumbs/2-'));
  for (const other of [path, 'chatMedia/a', 'privatePhotoExports/job/1.zip', parent + '.jpg']) {
    assert.equal(thumbnailPath(other), null);
  }
  let present = true, deleted = false;
  const bucket = { file: name => name === parent ? { exists: async () => [present] } : {
    async getMetadata() {
      if (deleted) throw Object.assign(new Error(), { code: 404 });
      return [{ generation: '27' }];
    },
    async delete(options) {
      assert.equal(name, path);
      assert.equal(options.ifGenerationMatch, '27');
      deleted = true;
    },
  } };
  await removeVisitThumbnail(bucket, parent);
  assert.equal(deleted, false);
  present = false;
  await removeVisitThumbnail(bucket, parent);
  assert.equal(deleted, true);
  await removeVisitThumbnail(bucket, parent);
});

const jsx = (type, props, key) => ({ type, props, key });
const ui = {
  react: { useMemo: make => make(), useState: initial => [initial, () => {}], useEffect: effect => effect(), useCallback: f => f },
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'react-native': {
    FlatList: 'List', View: 'View', Text: 'Text', Pressable: 'Button', Image: 'Image',
    StyleSheet: { create: s => s }, StatusBar: {}, ActivityIndicator: 'Loading',
    Animated: { Image: 'Photo', Value: class { setValue(n) { this.value = n; } },
      ValueXY: class { setValue(point) { this.point = point; } getTranslateTransform() { return []; } } },
    PanResponder: { create: handlers => ({ panHandlers: handlers }) },
  },
  '../ui/theme': { colors: {}, radius: {}, space: {}, type: {} }, '../ui/controls': { Icon: 'Icon' },
};

test('gallery only requests visible previews and opens exactly the tapped full photo', async () => {
  const calls = [];
  const media = { get: async (_, index, kind) => { calls.push([index, kind]); return 'local'; } };
  const hooks = [340, [0,1], null];
  let cursor = 0;
  const react = { ...ui.react, useState: () => {
    const i = cursor++;
    return [hooks[i], value => { hooks[i] = value; }];
  } };
  const Gallery = load('screens/VisitGallery.tsx', { ...ui, react, './VisitPhotoViewer': { default: 'Viewer' } }).default;
  const record = { ...visit, photoTypes: ['jpeg','jpeg','jpeg'], photoThumbnails: [true,false,true] };
  function render() { cursor = 0; return Gallery({ visit: record, media }).props.children; }
  const [, list] = render();
  assert.equal(list.props.horizontal, true);
  for (const index of [0,1,2]) {
    const element = list.props.renderItem({ index });
    const tile = element.type(element.props);
    if (index === 1) tile.props.children[0].props.onPress();
  }
  assert.deepEqual(calls, [[0,'thumbnail']]);
  const modal = render()[2];
  const viewer = modal.props.children;
  viewer.type(viewer.props);
  assert.deepEqual(calls, [[0,'thumbnail'], [1,'photo']]);
  modal.props.onRequestClose();
  assert.equal(render()[2], false);
});

test('viewer swipes within bounds, pans while zoomed and supports pinch, fit and close', () => {
  const Viewer = load('screens/VisitPhotoViewer.tsx', ui).default;
  const pages = [];
  let closed = false;
  const tree = Viewer({ index: 1, count: 3, select: n => pages.push(n), uri: 'local', close: () => { closed = true; } });
  const [header, stage, controls] = tree.props.children;
  const p = stage.props;
  p.onLayout({ nativeEvent: { layout: { width: 320, height: 600 } } });
  const swipe = dx => {
    p.onPanResponderGrant();
    p.onPanResponderMove({ nativeEvent: { touches: [] } }, { dx, dy: 1 });
    p.onPanResponderRelease({}, { dx, dy: 1 });
  };
  swipe(-75);
  swipe(85);
  swipe(12);
  assert.deepEqual(pages, [2,0]);
  p.onPanResponderGrant();
  for (const pageX of [50,120]) p.onPanResponderMove({ nativeEvent: { touches: [
    { pageX: 0, pageY: 0 }, { pageX, pageY: 0 },
  ] } }, {});
  p.onPanResponderRelease({}, { dx: -100, dy: 0 });
  const scale = p.children.props.style[1].transform.at(-1).scale;
  assert.equal(scale.value, 2.4);
  swipe(-100);
  assert.deepEqual(pages, [2,0]);
  controls.props.children[2].props.press();
  assert.equal(scale.value, 1);
  header.props.children[1].props.press();
  assert.ok(closed);
});
