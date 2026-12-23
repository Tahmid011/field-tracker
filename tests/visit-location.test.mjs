import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync('src/' + file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}

const location = { latitude: 23.81091267, longitude: 90.36748932, accuracy: 4.375 };
function fixture() {
  const state = { queries: [], urls: [], listeners: new Set(), available: 0 };
  const AppState = {
    currentState: 'active',
    addEventListener(_, handler) { state.listeners.add(handler); return { remove: () => state.listeners.delete(handler) }; },
  };
  const api = load('services/visitLocation.ts', {
    'react-native': { AppState, Platform: { OS: 'android' }, Linking: {
      async openURL(url) {
        state.urls.push(url);
        if (state.urls.length !== state.available) throw new Error('No handler');
      },
    } },
    'expo-location': { reverseGeocodeAsync(point) { state.queries.push(point); return state.lookup(); } },
  });
  return Object.assign(state, { AppState, api });
}

test('place names preserve Bangla, omit duplicates and fall back to the separate address for older visits', () => {
  const { placeLabel, visitLabels } = fixture().api;
  assert.equal(placeLabel({ district: ' মিরপুর-১০ ', city: 'ঢাকা', country: 'বাংলাদেশ' }), 'মিরপুর-১০, ঢাকা, বাংলাদেশ');
  assert.equal(placeLabel({ district: 'Dhaka', city: 'DHAKA', street: 'Road 10', country: 'Bangladesh' }),
    'Road 10, DHAKA, Bangladesh');
  assert.equal(placeLabel({ formattedAddress: 'Road 1\nDhaka' }), 'Road 1 Dhaka');
  assert.equal(placeLabel({ city: 'x'.repeat(161) }), undefined);
  assert.equal(placeLabel({}), undefined);
  assert.deepEqual(visitLabels({ placeName: 'Mirpur', address: 'Shop 5' }),
    { name: 'Mirpur', display: 'Mirpur', address: 'Shop 5' });
  assert.equal(visitLabels({ address: 'Old road' }).display, 'Old road');
  assert.equal(visitLabels({ placeName: 'Dhaka' }).display, 'Dhaka');
  assert.equal(visitLabels({}).display, 'Location name unavailable');
});

test('inactive apps skip geocoding and backgrounding or timing out drops late results', async t => {
  const f = fixture();
  f.AppState.currentState = 'background';
  assert.equal(await f.api.resolveVisitPlace(location), undefined);
  assert.equal(f.queries.length, 0);
  f.AppState.currentState = 'active';
  f.lookup = () => new Promise(resolve => { f.finish = resolve; });
  const pending = f.api.resolveVisitPlace(location);
  for (const fn of f.listeners) fn('background');
  assert.equal(await pending, undefined);
  f.finish([{ city: 'Late' }]);
  assert.equal(f.listeners.size, 0);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stuck = f.api.resolveVisitPlace(location);
  t.mock.timers.tick(2000);
  assert.equal(await stuck, undefined);
  assert.equal(f.listeners.size, 0);
  f.finish([{ city: 'Too late' }]);
  for (const result of [[], null, [{}]]) {
    f.lookup = async () => result;
    assert.equal(await f.api.resolveVisitPlace(location), undefined);
  }
});

test('directions try the original numeric destination only, including app and browser fallbacks', async () => {
  const pair = '-23.81091267,90.36748932';
  const links = ['google.navigation:q=' + pair, 'geo:' + pair + '?q=' + pair,
    'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(pair)];
  for (const available of [1,2,3,0]) {
    const f = fixture();
    f.available = available;
    assert.equal(await f.api.openVisitDirections({ ...location, latitude: -location.latitude }), available !== 0);
    assert.deepEqual(f.urls, links.slice(0, available || 3));
    assert.equal(f.queries.length, 0);
  }
  const f = fixture();
  for (const invalid of [null, {}, { ...location, latitude: NaN }, { ...location, longitude: 181 },
    { ...location, longitude: '90&destination=other' }]) {
    assert.equal(await f.api.openVisitDirections(invalid), false);
    assert.equal(await f.api.resolveVisitPlace(invalid), undefined);
  }
  assert.deepEqual(f.urls, []);
  assert.deepEqual(f.queries, []);
});

test('map uses longitude first, fits saved coordinates and renders only measured GPS uncertainty', () => {
  const f = fixture();
  const jsx = (type, props) => ({ type, props });
  const hosts = new Proxy({}, { get: (_, key) => key });
  const VisitMap = load('screens/VisitMap.tsx', {
    react: { useRef: () => ({}), useEffect() {}, useMemo: fn => fn(), useReducer: () => ['ready', () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', StyleSheet: { create: styles => styles } },
    '@maplibre/maplibre-react-native': hosts, '../services/zoneGeometry': load('services/zoneGeometry.ts'),
    '../services/visitLocation': f.api, '../config/adminMap': {}, '../ui/theme': { colors: {}, space: {}, radius: {} },
    '../ui/controls': hosts, './MapAttribution': { default: 'Credits' },
  }).default;
  for (const accuracy of [4.375, undefined, null, 0, -1, Infinity]) {
    const tree = VisitMap({ location: { ...location, accuracy }, styleURL: 'local' });
    const [camera, area, pin] = tree.props.children[0].props.children.props.children;
    assert.deepEqual(pin.props.data.coordinates, [location.longitude, location.latitude]);
    const [west, south, east, north] = camera.props.initialViewState.bounds;
    assert.equal((west + east) / 2, location.longitude);
    assert.equal((south + north) / 2, location.latitude);
    if (accuracy === 4.375) {
      const [, lat] = area.props.data.geometry.coordinates[0][0];
      assert.ok(Math.abs((lat - location.latitude) * 111195 - accuracy) < 0.001);
    } else assert.equal(area, false);
  }
  assert.deepEqual(f.queries, []);
  assert.deepEqual(f.urls, []);
});
