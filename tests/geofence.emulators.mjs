// Dedicated demo project, dynamic loopback ports, no inherited Firebase config or data.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve, delimiter } from 'node:path';
import assert from 'node:assert/strict';

const project = 'demo-fence-' + randomUUID().slice(0, 8);
const cwd = resolve('.tmp', project);
const host = '127.0.0.1';
const emulators = { singleProjectMode: true, ui: { enabled: false } };
const sockets = [];
for (const name of ['functions', 'firestore', 'auth', 'hub', 'logging', 'eventarc', 'tasks', 'socket']) {
  const socket = createServer().listen(0, host);
  sockets.push(socket);
  await once(socket, 'listening');
  const { port } = socket.address();
  assert.ok(port > 10000);
  if (name === 'socket') emulators.firestore.websocketPort = port;
  else emulators[name] = { host, port };
}
mkdirSync(join(cwd, 'functions'), { recursive: true });
for (const file of readdirSync('functions')) {
  if (file === 'package.json' || (/\.js$/.test(file) && !file.endsWith('.test.js') && file !== 'seed-emulator.js')) {
    copyFileSync(join('functions', file), join(cwd, 'functions', file));
  }
}
symlinkSync(resolve('functions/node_modules'), join(cwd, 'functions/node_modules'), 'junction');
copyFileSync('firestore.rules', join(cwd, 'firestore.rules'));
writeFileSync(join(cwd, 'firebase.json'), JSON.stringify({ emulators, functions: { source: 'functions' },
  firestore: { rules: 'firestore.rules' } }));
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(FIREBASE_|FIRESTORE_|GCLOUD_|GOOGLE_|EXPO_PUBLIC_|.*_EMULATOR_HOST)/i.test(name)) delete env[name];
}
Object.assign(env, { XDG_CONFIG_HOME: cwd, CI: 'true', METADATA_SERVER_DETECTION: 'none', FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
  JAVA_TOOL_OPTIONS: '-Xmx384m -XX:ActiveProcessorCount=2', FENCE_PROJECT: project,
  FUNCTIONS_DISCOVERY_TIMEOUT: '90',
  FENCE_FUNCTIONS: host + ':' + emulators.functions.port, FENCE_AUTH: host + ':' + emulators.auth.port,
  FENCE_TARGET: host + ':' + emulators.firestore.port });
if (env.JAVA_HOME) {
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path');
  env[key] = join(env.JAVA_HOME, 'bin') + delimiter + env[key];
}
await Promise.all(sockets.map(socket => new Promise(done => socket.close(done))));
console.log('Isolated suite', project, env.FENCE_TARGET);
const cli = spawn(process.execPath, [resolve('node_modules/firebase-tools/lib/bin/firebase.js'), 'emulators:exec',
  '--config', 'firebase.json', '--only', 'auth,functions,firestore', '--project', project, '--non-interactive',
  'node ../../tests/geofence.triggers.mjs'], { cwd, env, windowsHide: true, stdio: 'inherit' });
const [code] = await once(cli, 'exit');
process.exitCode = code ?? 1;
