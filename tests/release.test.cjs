const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { PNG } = require('pngjs');
const config = require('../app.json').expo;
const { build } = require('../eas.json');
const { assertReleaseFirebase } = require('../src/config/release.cjs');

test('both Android delivery profiles run the production preflight', () => {
  assert.equal(build.internal.extends, 'production');
  assert.equal(build.internal.android.buildType, 'apk');
  assert.equal(build.production.android.buildType, 'app-bundle');
  assert.equal(build.production.developmentClient, false);
  const env = { ...build.production.env, EXPO_PUBLIC_FIREBASE_MODE: 'emulator' };
  const context = { module: {}, process: { env }, require: () => ({ assertReleaseFirebase }) };
  vm.runInNewContext(fs.readFileSync('app.config.js', 'utf8'), context);
  assert.throws(() => context.module.exports({ config }), /production mode/);
  delete env.FIELDTRACK_RELEASE;
  assert.equal(context.module.exports({ config }), config);
});

test('release rejects local modes, emulator hosts and unapproved projects', () => {
  for (const mode of [undefined, 'emulator', 'development', 'usb', 'typo']) {
    assert.throws(() => assertReleaseFirebase(mode, undefined, {}), /production mode/);
  }
  assert.throws(() => assertReleaseFirebase('production', 'localhost', {}), /emulator host/);
  assert.throws(() => assertReleaseFirebase('production', undefined, {}), /approved/);
});

test('Firebase emulator connections are development-only', () => {
  const source = fs.readFileSync('src/config/firebase.ts', 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const env = { EXPO_PUBLIC_FIREBASE_MODE: 'usb' };
  for (const field of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID', 'APP_ID']) {
    env['EXPO_PUBLIC_FIREBASE_' + field] = 'fixture';
  }
  const calls = [];
  const mock = new Proxy({ Platform: { OS: 'android' }, getApps: () => [] }, {
    get: (target, key) => target[key] ?? (() => { calls.push(key); return {}; }),
  });
  function start(dev) {
    const exports = {};
    vm.runInNewContext(js, { exports, __DEV__: dev, process: { env },
      require: id => id === './release.cjs' ? { assertReleaseFirebase } : mock });
    return exports;
  }
  assert.equal(start(false).firebase, null);
  assert.deepEqual(calls, []);
  assert.ok(start(true).firebase);
  assert.deepEqual(calls.filter(key => key.startsWith('connect')), [
    'connectAuthEmulator', 'connectFirestoreEmulator', 'connectFunctionsEmulator', 'connectStorageEmulator',
  ]);
});

test('launcher, adaptive layers, splash and Play artwork fit their masks', () => {
  const adaptive = config.android.adaptiveIcon;
  const splash = config.plugins.find(([id]) => id === 'expo-splash-screen')[1];
  assert.equal(adaptive.backgroundColor, '#C2410C');
  assert.equal(splash.backgroundColor, '#FFF7ED');
  for (const path of [config.icon, './assets/play-icon.png', adaptive.foregroundImage, adaptive.monochromeImage, splash.image]) {
    const { width, height, data } = PNG.sync.read(fs.readFileSync(path));
    assert.equal(width, path.includes('play-icon') ? 512 : 1024);
    assert.equal(height, width);
    const opaque = path === config.icon || width === 512;
    const color = path === splash.image ? 'c2410cff' : 'ffffffff';
    assert.equal(data.toString('hex', 0, 4).slice(opaque ? 0 : 6), opaque ? 'c2410cff' : '00');
    let filled = 0;
    for (let i = 0; i < width * height; i++) {
      if (data.readUInt32BE(i * 4) === parseInt(color, 16)) filled++;
      if (opaque && data[i * 4 + 3] !== 255) assert.fail(path);
      if (!opaque && data[i * 4 + 3]) {
        const x = i % width + 0.5 - width / 2;
        const y = Math.floor(i / width) + 0.5 - width / 2;
        assert.ok(x * x + y * y <= (width * 33 / 108) ** 2, path);
      }
    }
    assert.ok(filled > width * height * 0.1, path);
  }
});
