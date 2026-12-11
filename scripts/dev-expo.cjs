const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const { handleRequest, launch, listeningPorts, processExists, savedWorker, shutdown } = require('./dev-process.cjs');

function androidSdk() {
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean);
  const sdk = roots.find(root => existsSync(path.join(root, 'platform-tools', 'adb.exe')) && existsSync(path.join(root, 'emulator', 'emulator.exe')));
  if (!sdk) throw new Error('Android SDK Platform-Tools or Android Emulator is missing. Install them in Android Studio > SDK Manager and set ANDROID_HOME to that SDK directory.');
  return sdk;
}

function adb(sdk, args) {
  return execFileSync(path.join(sdk, 'platform-tools', 'adb.exe'), args, { encoding: 'utf8', windowsHide: true, timeout: 12000 }).trim();
}

function pixelDevice(sdk) {
  const devices = adb(sdk, ['devices']).split(/\r?\n/).map(line => line.match(/^(emulator-\d+)\s+device$/)?.[1]).filter(Boolean);
  for (const serial of devices) {
    const avd = adb(sdk, ['-s', serial, 'shell', 'getprop', 'ro.boot.qemu.avd_name']);
    if (/pixel[ _-]*7(?:[^a-z0-9]|$)/i.test(avd)) return serial;
  }
  return undefined;
}

function openAndroid(ctx, sdk, device, port, mode) {
  if (!device) {
    console.log('Pixel 7 is offline. Boot it in Android Studio > Device Manager, then run START-FIELDTRACK.bat again to open the app.');
    return;
  }
  const go = mode === 'go';
  const app = go ? 'host.exp.exponent' : ctx.androidPackage;
  let installed;
  try { installed = adb(sdk, ['-s', device, 'shell', 'pm', 'path', app]); }
  catch { installed = ''; }
  if (!installed.startsWith('package:')) {
    const action = go ? 'Install the matching Expo Go SDK version.' : 'Install your existing FieldTrack development APK or run START-FIELDTRACK.bat go.';
    throw new Error(`${app} is missing on Pixel 7. ${action} Metro is available on ${port}.`);
  }
  const permissions = adb(sdk, ['-s', device, 'shell', 'dumpsys', 'package', app]);
  if (/android\.permission\.ACCESS_LOCAL_NETWORK:\s+granted=false/.test(permissions)) {
    throw new Error(`Local Network is denied for ${app}. On Pixel 7, open Settings > Apps > ${go ? 'Expo Go' : 'FieldTrack'} > Permissions, allow Local Network and run START-FIELDTRACK.bat again.`);
  }
  const url = go ? `exp://10.0.2.2:${port}` : `exp+${ctx.slug}://expo-development-client/?url=${encodeURIComponent(`http://10.0.2.2:${port}`)}`;
  const result = adb(sdk, ['-s', device, 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', url, app]);
  if (/Error:|Exception|unable to resolve/i.test(result)) throw new Error(`Pixel 7 could not open ${app}: ${result}`);
  console.log(`Opened ${go ? 'Expo Go' : 'the installed development build'} on Pixel 7 (${device}). Firebase host is 10.0.2.2.`);
}

async function isMetro(ctx, port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1800), redirect: 'error' });
    const root = res.headers.get('x-react-native-project-root');
    return !!root && res.ok && (await res.text()).trim() === 'packager-status:running' &&
      path.resolve(decodeURIComponent(root)).toLowerCase() === ctx.root.toLowerCase();
  } catch { return false; }
}

async function startExpo(ctx, mode, sdk) {
  const device = pixelDevice(sdk);
  const existing = await savedWorker(ctx.state, 'expo');
  const listeners = listeningPorts();
  let worker = existing && await handleRequest(existing, 'status') ? existing : undefined;
  if (worker && worker.mode !== mode) throw new Error(`FieldTrack Metro is running in ${worker.mode} mode. Run STOP-FIELDTRACK.bat before switching to ${mode}.`);
  if (!worker) {
    for (let port = 8081; port <= 8091; port++) {
      if (listeners.has(port) && await isMetro(ctx, port)) {
        throw new Error(`A separately started FieldTrack Metro already occupies port ${port}. Its Firebase mode cannot be verified. Press Ctrl+C in its original Expo terminal and run START-FIELDTRACK.bat again.`);
      }
    }
    const port = Array.from({ length: 11 }, (_, index) => 8081 + index).find(candidate => !listeners.has(candidate));
    if (!port) throw new Error('Metro ports 8081–8091 are occupied. Close the app holding a port or its development terminal, then retry.');
    const env = {
      ...process.env, EXPO_OFFLINE: '1', EXPO_PUBLIC_FIREBASE_MODE: 'emulator', EXPO_PUBLIC_FIREBASE_PROJECT_ID: ctx.project,
      EXPO_PUBLIC_FIREBASE_EMULATOR_HOST: '10.0.2.2',
    };
    delete env.CI;
    worker = await launch(ctx.state, 'expo', {
      node: process.execPath, cli: ctx.expoCli, cwd: ctx.root, port, mode,
      args: ['start', '--localhost', '--port', String(port), mode === 'go' ? '--go' : '--dev-client'],
      env,
    });
    console.log(`Starting Metro on ${port} in ${mode} mode. Log: ${worker.log}`);
  }
  const deadline = Date.now() + 180_000;
  do {
    if (listeningPorts().get(worker.port)?.has(worker.pid) && await isMetro(ctx, worker.port)) {
      console.log(`FieldTrack Metro is ready on ${worker.port} in ${mode} mode.`);
      openAndroid(ctx, sdk, device, worker.port, mode);
      return;
    }
    if (!processExists(worker.pid)) break;
    await delay(1000);
  } while (Date.now() < deadline);
  const log = await fs.readFile(worker.log, 'utf8').catch(() => '');
  const reason = log.trim().split(/\r?\n/).slice(-6).join('\n');
  throw new Error(`Metro did not become ready. ${reason}\nCheck ${worker.log}, then rerun START-FIELDTRACK.bat.`);
}

async function stopExpo(ctx) {
  const worker = await savedWorker(ctx.state, 'expo');
  if (worker && await handleRequest(worker, 'status')) {
    await shutdown(worker, 'Expo', [worker.port]);
    console.log('FieldTrack Metro shut down.');
    return;
  }
  for (const port of listeningPorts().keys()) {
    if (port >= 8081 && port <= 8091 && await isMetro(ctx, port)) {
      console.log(`FieldTrack Metro on ${port} was started separately. Press Ctrl+C in its original Expo terminal.`);
      return;
    }
  }
  console.log('FieldTrack Metro is already stopped.');
}

module.exports = { androidSdk, startExpo, stopExpo };
