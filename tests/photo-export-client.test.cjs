const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

const job = { id: 'a'.repeat(20), start: '2026-12-19', end: '2026-12-20', parts: 4 };
function fixture() {
  const state = { active: true, temp: 0, saved: [], controller: new AbortController() };
  class File {
    constructor(path, name) {
      assert.equal(path, 'private-cache');
      assert.equal(state.temp++, 0);
      this.name = name;
      this.exists = true;
    }
    static async downloadFileAsync(url, file, options) {
      assert.equal(options.headers.Authorization, 'Bearer test');
      assert.ok(url.startsWith('https://us-central1-demo.cloudfunctions.net/downloadPhotoExport?id=' + job.id));
      assert.equal(options.signal, state.controller.signal);
      state.onDownload?.();
    }
    async copy(folder) {
      assert.equal(folder, 'picked');
      state.saved.push(this.name);
    }
    delete() { state.temp--; }
  }
  const Paths = { cache: 'private-cache' };
  const modules = {
    'expo-file-system': { Directory: { pickDirectoryAsync: async () => 'picked' }, Paths, File },
    'firebase/functions': {},
    '../config/firebase': { firebase: { auth: { currentUser: { getIdToken: async () => 'test' } } },
      firebaseProjectId: 'demo', functionsRegion: 'us-central1' },
    './transfers': { requireTransferProfile: () => { if (!state.active) throw new Error('Session changed'); } },
  };
  const api = {};
  new Function('require', 'exports', ts.transpileModule(readFileSync('src/services/photoExport.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(id => modules[id], api);
  state.save = () => api.savePhotoParts({}, job, 2, 4, state.controller.signal, () => {});
  state.clean = names => {
    const removed = [];
    Paths.cache = { list: () => names.map(name => Object.assign(Object.create(File.prototype), {
      name, delete: () => removed.push(name),
    })) };
    api.cleanPhotoCache();
    return removed;
  };
  return state;
}

test('crash recovery only deletes stale generated cache files', () => {
  const file = stamp => 'FieldTrack_StorePhotos_2026-12-19_2026-12-20_' + stamp + '_part0002.zip';
  const old = file(Date.now() - 86400001);
  assert.deepEqual(fixture().clean([old, file(Date.now()), 'backup.zip', 'gallery.jpg']), [old]);
});

test('resume at part two, native copy one part at a time and remove private cache files', async () => {
  const state = fixture();
  await state.save();
  assert.deepEqual(state.saved.map(s => s.slice(-8)), ['0002.zip', '0003.zip', '0004.zip']);
  assert.equal(state.temp, 0);
});

test('cancellation, network failure or session change before copy never publish the temporary part', async () => {
  for (const reason of ['cancel', 'network', 'session']) {
    const state = fixture();
    state.onDownload = () => {
      if (reason === 'cancel') state.controller.abort();
      if (reason === 'network') throw new Error('Offline');
      if (reason === 'session') state.active = false;
    };
    if (reason === 'cancel') await state.save();
    else await assert.rejects(state.save());
    assert.deepEqual(state.saved, []);
    assert.equal(state.temp, 0);
  }
});
