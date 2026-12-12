const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { backupEmulators, latestBackup, readJson, response, verifyExport } = require('./emulator-backup.cjs');
const { handleRequest, launch, listeningPorts, processExists, savedWorker, shutdown } = require('./dev-process.cjs');

const services = ['auth', 'firestore', 'functions', 'storage'];
const callables = ['manageEmployee', 'recordAttendance'];
const functionsStartupSeconds = 180;

async function findSuite(ctx, worker, listeners = listeningPorts()) {
  const locatorFile = path.join(os.tmpdir(), `hub-${ctx.project}.json`);
  let locator;
  try { locator = await readJson(locatorFile); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`Cannot read Firebase hub locator ${locatorFile}: ${error.message}`); }
  const origin = `http://127.0.0.1:${ctx.hubPort}`;
  const managed = worker && listeners.get(ctx.hubPort)?.has(worker.pid) && await handleRequest(worker, 'status');
  const supportedOwner = managed ? worker.pid : locator?.origins?.includes(origin) ? locator.pid : undefined;
  if (!supportedOwner || !listeners.get(ctx.hubPort)?.has(supportedOwner)) return undefined;

  const hub = await (await response(ctx.hubPort, '/')).json();
  if (hub.pid !== supportedOwner || !hub.origins?.includes(origin)) return undefined;
  const registry = await (await response(ctx.hubPort, '/emulators')).json();
  return { hub, registry, worker: managed ? worker : undefined };
}

function requireService(ctx, suite, service, listeners = listeningPorts()) {
  const port = ctx.ports[service];
  const owners = listeners.get(port);
  const registered = suite.registry[service];
  if (registered?.port !== port || !owners?.size) throw new Error(`Firebase ${service} is missing on port ${port}.`);
  const pid = service === 'firestore' ? registered.pid : suite.hub.pid;
  if (pid && (owners.size !== 1 || !owners.has(pid))) throw new Error(`Firebase ${service} port ${port} has a different owner (PID ${[...owners].join(', ')}).`);
}

async function checkCallable(ctx, name) {
  const port = ctx.ports.functions;
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/${ctx.project}/us-central1/${name}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}',
      signal: AbortSignal.timeout((functionsStartupSeconds + 10) * 1000), redirect: 'error',
    });
  } catch (error) { throw new Error(`${name} on ${port}: ${error.cause?.code ?? error.message}`); }
  const body = await res.text();
  if (res.status === 401) {
    const status = JSON.parse(body).error?.status;
    if (status === 'UNAUTHENTICATED') return;
  }
  throw new Error(`${name} in us-central1 returned HTTP ${res.status}: ${body.trim().slice(0, 240)}`);
}

async function verifySuite(ctx, suite) {
  const listeners = listeningPorts();
  for (const service of services) requireService(ctx, suite, service, listeners);
  const storageRoute = `/v0/b/${encodeURIComponent(ctx.bucket)}/o?maxResults=1`;
  const checks = [
    ['Auth', response(ctx.ports.auth, `/emulator/v1/projects/${ctx.project}/config`, { secret: true })],
    ['Firestore', response(ctx.ports.firestore, `/v1/projects/${ctx.project}/databases/(default)/documents/users?pageSize=1`, { secret: true })],
    ['Storage', response(ctx.ports.storage, storageRoute, { secret: true })],
    ...callables.map(name => [name, checkCallable(ctx, name)]),
  ];
  const results = await Promise.allSettled(checks.map(async ([, check]) => {
    const result = await check;
    if (result instanceof Response) await result.json();
  }));
  const errors = results.flatMap((result, index) => result.status === 'rejected' ? [`${checks[index][0]}: ${result.reason.message}`] : []);
  if (errors.length) throw new Error(errors.join('\n'));
}

function conflicts(ctx, listeners) {
  return Object.entries({ ...ctx.ports, hub: ctx.hubPort }).flatMap(([service, port]) => {
    const owners = listeners.get(port);
    return owners?.size ? [`${service} ${port} (PID ${[...owners].join(', ')})`] : [];
  });
}

async function verifyImport(ctx, suite) {
  const worker = suite.worker;
  if (!worker?.importedFrom) return;
  const marker = path.join(ctx.state, `${worker.token}.restored`);
  try { await fs.access(marker); return; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const listeners = listeningPorts();
  requireService(ctx, suite, 'auth', listeners);
  requireService(ctx, suite, 'firestore', listeners);
  const info = await readJson(path.join(worker.importedFrom, 'firebase-export-metadata.json'));
  const expected = await readJson(path.join(worker.importedFrom, info.auth.path, 'accounts.json'));
  const actual = await (await response(ctx.ports.auth, `/identitytoolkit.googleapis.com/v1/projects/${ctx.project}/accounts:batchGet?maxResults=-1`, { secret: true })).json();
  const restored = new Set(actual.users.map(user => user.localId));
  const profiles = await (await response(ctx.ports.firestore, `/v1/projects/${ctx.project}/databases/(default)/documents/users?pageSize=1`, { secret: true })).json();
  if (expected.users.some(user => !restored.has(user.localId)) || (expected.users.length && !profiles.documents?.length)) {
    throw new Error(`Restore did not load the expected Auth accounts or Firestore profiles from ${worker.importedFrom}. The source backup is preserved.`);
  }
  await fs.writeFile(marker, '', { flag: 'wx' });
}

async function waitForSuite(ctx, worker) {
  const deadline = Date.now() + 330_000;
  let lastError;
  do {
    try {
      const suite = await findSuite(ctx, worker);
      if (!suite?.worker) throw new Error('Waiting for the FieldTrack Firebase hub.');
      await verifyImport(ctx, suite);
      await verifySuite(ctx, suite);
      return suite;
    } catch (error) { lastError = error; }
    if (!processExists(worker.pid)) break;
    await delay(1500);
  } while (Date.now() < deadline);
  const log = await fs.readFile(worker.log, 'utf8').catch(() => '');
  const detail = log.split(/\r?\n/).filter(line => /error|failed|cannot|timeout|already in use|EPERM/i.test(line)).slice(-8).join('\n');
  throw new Error(`Firebase startup did not become healthy. ${lastError?.message}\n${detail}\nLog: ${worker.log}\nResolve the reported error, then run STOP-FIELDTRACK.bat and START-FIELDTRACK.bat.`);
}

async function startFirebase(ctx, restorePath) {
  const worker = await savedWorker(ctx.state, 'firebase');
  const listeners = listeningPorts();
  const suite = await findSuite(ctx, worker, listeners);
  if (suite) {
    if (restorePath) throw new Error('Firebase is already running. A backup can only be imported during a fresh start.');
    if (suite.worker) await waitForSuite(ctx, suite.worker);
    else {
      try { await verifySuite(ctx, suite); }
      catch (error) { throw new Error(`${error.message}\nFieldTrack is already running in another terminal. Run STOP-FIELDTRACK.bat to make a verified backup, then follow its shutdown instructions.`); }
    }
    console.log('Reusing Firebase Auth, Firestore, Functions and Storage. Both callables responded.');
    return suite;
  }
  if (worker && processExists(worker.pid) && await handleRequest(worker, 'status')) {
    if (restorePath) throw new Error('Firebase is already starting. A backup can only be imported during a fresh start.');
    return waitForSuite(ctx, worker);
  }
  const occupied = conflicts(ctx, listeners);
  if (occupied.length) throw new Error(`Firebase cannot start because these ports are occupied without a verified ${ctx.project} hub: ${occupied.join(', ')}. Identify each PID in Task Manager, then stop the owning terminal or application if appropriate.`);
  const snapshot = restorePath ?? await latestBackup(ctx.backups, ctx.project, ctx.legacyBackups);
  if (restorePath) await verifyExport(restorePath, ctx.project);
  await fs.mkdir(ctx.state, { recursive: true });
  // Firebase CLI stores Storage blobs under os.tmpdir() without a project identifier.
  const emulatorTemp = await fs.mkdtemp(path.join(ctx.state, 'firebase-temp-'));
  console.log(`Starting Firebase for ${ctx.project} from verified backup ${snapshot}`);
  const started = await launch(ctx.state, 'firebase', {
    node: process.execPath, cli: ctx.firebaseCli, cwd: ctx.root, importedFrom: snapshot,
    args: ['emulators:start', '--non-interactive', '--project', ctx.project, '--config', ctx.configPath, '--only', services.join(','), '--import', snapshot],
    env: {
      ...process.env, TEMP: emulatorTemp, TMP: emulatorTemp, FIREBASE_DEBUG_PATH: ctx.state, GCLOUD_PROJECT: ctx.project,
      STORAGE_BUCKET_URL: ctx.bucket,
      FUNCTIONS_DISCOVERY_TIMEOUT: String(functionsStartupSeconds),
      // The pinned CLI can discover the SDK manifest without a temporary HTTP listener.
      FIREBASE_FUNCTIONS_DISCOVERY_OUTPUT_PATH: 'true',
    },
  });
  console.log(`Firebase log: ${started.log}`);
  const ready = await waitForSuite(ctx, started);
  console.log('Firebase Auth, Firestore, Functions and Storage are healthy. Both callables responded.');
  return ready;
}

async function backupSuite(ctx, suite) {
  await verifyImport(ctx, suite);
  const ports = listeningPorts();
  for (const service of ['auth', 'firestore', 'storage']) requireService(ctx, suite, service, ports);
  console.log('Exporting Firebase. Allow the backup to finish before making further changes in the app.');
  const result = await backupEmulators({
    project: ctx.project, ports: ctx.ports, backupRoot: ctx.backups,
    cliVersion: suite.hub.version, firestoreVersion: ctx.firestoreVersion,
  });
  console.log(`Verified backup: ${result.destination} (${result.accounts} Auth accounts, ${result.firestoreShards} Firestore data files, ${result.storageObjects} Storage objects)`);
  return result;
}

async function stopFirebase(ctx, { backupOnly = false } = {}) {
  const listeners = listeningPorts();
  const worker = await savedWorker(ctx.state, 'firebase');
  const suite = await findSuite(ctx, worker, listeners);
  if (!suite) {
    const occupied = conflicts(ctx, listeners);
    if (occupied.length || (worker && await handleRequest(worker, 'status'))) {
      throw new Error(`Cannot identify a running FieldTrack Firebase suite for backup or shutdown. ${occupied.join(', ')}. Check its startup log or original terminal.`);
    }
    if (backupOnly) throw new Error('No running FieldTrack Firebase suite to back up.');
    console.log('FieldTrack Firebase is already stopped. Existing backups are available.');
    return;
  }
  const backup = await backupSuite(ctx, suite);
  if (backupOnly) return backup;
  if (!suite.worker) {
    throw new Error(`The verified backup is saved at ${backup.destination}. Firebase was started outside START-FIELDTRACK.bat. Press Ctrl+C once in its original terminal and wait for shutdown. If that terminal is unavailable, keep Firebase running until you can safely stop it.`);
  }
  await shutdown(suite.worker, 'Firebase', [...Object.values(ctx.ports), ctx.hubPort]);
  console.log('Firebase shut down after backup verification.');
  return backup;
}

module.exports = { findSuite, requireService, startFirebase, stopFirebase, verifySuite };
