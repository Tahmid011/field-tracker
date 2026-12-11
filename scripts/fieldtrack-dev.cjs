const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const { createRequire } = require('node:module');
const path = require('node:path');
const { readJson, verifyExport } = require('./emulator-backup.cjs');
const { findSuite, requireService, startFirebase, stopFirebase } = require('./dev-firebase.cjs');
const { androidSdk, startExpo, stopExpo } = require('./dev-expo.cjs');
const { lock, savedWorker } = require('./dev-process.cjs');

const repo = path.resolve(__dirname, '..');
const defaultProject = 'fieldtrack-mostafa';

async function environment(root) {
  const variables = {};
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    try { Object.assign(variables, parseEnv(await fs.readFile(path.join(root, name), 'utf8'))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return { ...variables, ...process.env };
}

function toolchain() {
  const key = path.join(repo, 'node_modules/firebase-tools/package.json');
  const expo = path.join(repo, 'node_modules/expo/package.json');
  if (!existsSync(key) || !existsSync(expo)) throw new Error('Local Firebase CLI or Expo is missing. Run npm ci from fieldtrack-app.');
  const firebase = require(key);
  const expoPackage = require(expo);
  const semver = createRequire(key)('semver');
  for (const tool of [firebase, expoPackage]) {
    if (!semver.satisfies(process.version, tool.engines.node)) {
      throw new Error(`Node ${process.version} is unsupported by ${tool.name} ${tool.version}. Use Node 22 LTS satisfying ${tool.engines.node}.`);
    }
  }
  return {
    firebaseCli: path.join(path.dirname(key), firebase.bin.firebase),
    expoCli: path.join(path.dirname(expo), expoPackage.bin.expo),
    firestoreVersion: require('../node_modules/firebase-tools/lib/emulator/downloadableEmulatorInfo.json').firestore.version,
    cliVersion: firebase.version, expoVersion: expoPackage.version,
  };
}

function javaEnvironment() {
  const javaHome = process.env.FIELDTRACK_JAVA_HOME || process.env.JAVA_HOME;
  const candidates = [...(javaHome ? [path.join(javaHome, 'bin/java.exe')] : []), 'java.exe'];
  for (const candidate of candidates) {
    const output = spawnSync(candidate, ['-XshowSettings:properties', '-version'], { encoding: 'utf8', windowsHide: true, timeout: 12000 });
    if (output.status !== 0) continue;
    const home = output.stderr.match(/^\s*java\.home\s*=\s*(.+)$/m)?.[1]?.trim();
    const version = output.stderr.match(/^\s*java\.specification\.version\s*=\s*(\d+)/m)?.[1];
    if (home && Number(version) >= 21) return { home, version };
  }
  throw new Error('Java 21 or newer is required by the installed Firebase CLI. Set FIELDTRACK_JAVA_HOME to the JDK directory or put Java 21 on PATH.');
}

async function context({ root = repo, project = defaultProject, verifyApp = true } = {}) {
  const tools = toolchain();
  const configPath = path.join(root, 'firebase.json');
  const config = await readJson(configPath);
  const entry = config.functions?.find(value => value.codebase === 'default');
  if (!entry || !/^nodejs\d+$/.test(entry.runtime) || !entry.source) throw new Error('firebase.json must declare a default Node Functions codebase.');
  const fnPackage = await readJson(path.join(root, entry.source, 'package.json'));
  if (entry.runtime !== `nodejs${fnPackage.engines?.node}` || !existsSync(path.join(root, entry.source, fnPackage.main ?? 'index.js'))) {
    throw new Error('The Functions entry point or Node runtime does not match firebase.json.');
  }
  if (!existsSync(path.join(root, entry.source, 'node_modules/firebase-functions/package.json'))) throw new Error('Functions SDK is missing. Run npm --prefix functions ci.');
  const expected = { auth: 9099, firestore: 8080, functions: 5001, storage: 9199 };
  const ports = {};
  for (const [service, standardPort] of Object.entries(expected)) {
    const endpoint = config.emulators?.[service];
    if (!Number.isInteger(endpoint?.port) || !['0.0.0.0', '127.0.0.1', 'localhost'].includes(endpoint.host) ||
        (verifyApp && endpoint.port !== standardPort)) throw new Error(`firebase.json has an invalid ${service} emulator configuration. Expected localhost service on port ${standardPort}.`);
    ports[service] = endpoint.port;
  }
  const runtime = path.join(root, '.firebase');
  let app;
  let bucket = `${project}.appspot.com`;
  if (verifyApp) {
    const env = await environment(root);
    if (env.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== project) throw new Error(`Set EXPO_PUBLIC_FIREBASE_PROJECT_ID=${project} in .env. Auth and Firestore must use the same emulator project.`);
    for (const name of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID', 'APP_ID']) {
      if (!env[`EXPO_PUBLIC_FIREBASE_${name}`]?.trim()) throw new Error(`Set EXPO_PUBLIC_FIREBASE_${name} in .env using the existing FieldTrack public Firebase configuration.`);
    }
    bucket = env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET;
    if (![`${project}.appspot.com`, `${project}.firebasestorage.app`].includes(bucket)) throw new Error(`EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET must belong to ${project}.`);
    app = (await readJson(path.join(root, 'app.json'))).expo;
    if (!app?.android?.package || !app.slug) throw new Error('Expo app.json must declare the Android package and Expo slug.');
  }
  return {
    ...tools, root, project, configPath, ports, bucket, fnSource: entry.source, nodeRuntime: fnPackage.engines.node,
    hubPort: config.emulators?.hub?.port ?? 4400, state: path.join(runtime, 'dev'), backups: path.join(runtime, 'backups'),
    legacyBackups: ['next-session-export', 'emulator-data', 'recovered-export'].map(name => path.join(runtime, name)),
    androidPackage: app?.android.package, slug: app?.slug,
  };
}

async function resetAdmin(ctx) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run the reset command in an interactive PowerShell terminal.');
  const suite = await findSuite(ctx, await savedWorker(ctx.state, 'firebase'));
  if (!suite) throw new Error('Start the local FieldTrack Firebase emulators first.');
  requireService(ctx, suite, 'auth');
  requireService(ctx, suite, 'firestore');
  process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${ctx.ports.auth}`;
  process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${ctx.ports.firestore}`;
  const localRequire = createRequire(path.join(ctx.root, ctx.fnSource, 'package.json'));
  const { initializeApp, deleteApp } = localRequire('firebase-admin/app');
  const { getAuth } = localRequire('firebase-admin/auth');
  const { getFirestore } = localRequire('firebase-admin/firestore');
  const { createInterface } = require('node:readline/promises');
  const { Writable } = require('node:stream');
  const app = initializeApp({ projectId: ctx.project });
  const auth = getAuth(app);
  let hidden = false;
  const output = new Writable({ write(chunk, encoding, done) { if (!hidden) process.stdout.write(chunk, encoding); done(); } });
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  prompt.on('SIGINT', () => prompt.close());
  try {
    const email = (await prompt.question('Local admin email: ')).trim();
    const account = await auth.getUserByEmail(email).catch(error => { throw new Error(`Local Auth lookup failed (${error.code ?? 'unknown'}).`); });
    const profile = (await getFirestore(app).doc(`users/${account.uid}`).get()).data();
    if (account.disabled || profile?.role !== 'admin' || profile.active !== true || !profile.companyId?.trim()) {
      throw new Error('That local account has no active administrator profile.');
    }
    process.stdout.write('New local password (hidden): ');
    hidden = true;
    const password = await prompt.question('');
    process.stdout.write('\nConfirm the password (hidden): ');
    const confirmation = await prompt.question('');
    process.stdout.write('\n');
    if (password !== confirmation || password.length < 12 || password.length > 128) throw new Error('Use matching passwords between 12 and 128 characters.');
    await auth.updateUser(account.uid, { password }).catch(error => { throw new Error(`Local password update failed (${error.code ?? 'unknown'}).`); });
    console.log('Local administrator password updated. Sign in again with the new password.');
  } finally { prompt.close(); await deleteApp(app); }
}

async function main([action, argument, ...extra]) {
  if (!['start', 'firebase', 'stop', 'backup', 'verify-backup', 'reset-admin'].includes(action) || extra.length ||
      (action === 'start' && argument && !['go', 'dev-client'].includes(argument)) ||
      (action === 'verify-backup' ? !argument : !['start', 'firebase'].includes(action) && argument)) {
    throw new Error('Usage: START-FIELDTRACK.bat [go|dev-client], STOP-FIELDTRACK.bat, or node scripts/fieldtrack-dev.cjs backup|reset-admin|verify-backup <path>');
  }
  const ctx = await context({ verifyApp: action === 'start' });
  if (action === 'verify-backup') {
    console.log('Verified export files:', await verifyExport(path.resolve(argument), ctx.project));
    return;
  }
  await lock(ctx.root, async () => {
    if (action === 'start' || action === 'firebase') {
      const sdk = action === 'start' ? androidSdk() : undefined;
      const java = javaEnvironment();
      process.env.JAVA_HOME = java.home;
      console.log(`Node ${process.version} · Java ${java.version} · Firebase CLI ${ctx.cliVersion} · Expo ${ctx.expoVersion}`);
      if (process.versions.node.split('.')[0] !== ctx.nodeRuntime) console.log(`Functions use host Node ${process.versions.node} locally. Use Node ${ctx.nodeRuntime} LTS for production runtime parity.`);
      await startFirebase(ctx, action === 'firebase' && argument ? path.resolve(argument) : undefined);
      if (sdk) await startExpo(ctx, argument ?? 'go', sdk);
    } else if (action === 'stop') {
      await stopExpo(ctx);
      await stopFirebase(ctx);
    } else if (action === 'reset-admin') await resetAdmin(ctx);
    else await stopFirebase(ctx, { backupOnly: true });
  });
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(`FieldTrack: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { context, javaEnvironment };
