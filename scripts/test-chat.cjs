const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const scratch = path.join(root, '.firebase-cache', 'chat-tests');
mkdirSync(scratch, { recursive: true });
const temp = mkdtempSync(path.join(scratch, 'suite-'));
const cachedEmulators = path.join(root, '.firebase-cache', 'emulators');
const cli = path.join(path.dirname(require.resolve('firebase-tools/package.json')), 'lib', 'bin', 'firebase.js');
const result = spawnSync(process.execPath, [
  cli, 'emulators:exec', '--config', 'firebase.visits-test.json', '--project', 'demo-fieldtrack-chat',
  '--only', 'auth,firestore,functions,storage', 'node --test tests/chat.test.mjs',
], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    ...(existsSync(cachedEmulators) ? { FIREBASE_EMULATORS_PATH: cachedEmulators } : {}),
    TEMP: temp, TMP: temp, TMPDIR: temp, FIREBASE_DEBUG_PATH: temp,
    METADATA_SERVER_DETECTION: 'none', FIREBASE_FUNCTIONS_DISCOVERY_OUTPUT_PATH: 'true',
    FUNCTIONS_DISCOVERY_TIMEOUT: '120',
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
