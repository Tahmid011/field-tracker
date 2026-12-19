import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, getReactNativePersistence, initializeAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import { Platform } from 'react-native';

const config = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};
export type FirebaseMode = 'production' | 'development' | 'emulator' | 'usb';
const requestedMode = process.env.EXPO_PUBLIC_FIREBASE_MODE;
const localMode = requestedMode === 'emulator' || requestedMode === 'development' || requestedMode === 'usb'
  ? requestedMode
  : undefined;
export const firebaseMode: FirebaseMode = localMode ?? 'production';
export const emulatorHost = firebaseMode === 'usb' ? '127.0.0.1' : process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST?.trim();
export const isEmulator = localMode !== undefined;
export const functionsRegion = 'us-central1';
export const functionsEmulatorPort = 5001;
export const firebaseProjectId = config.projectId;
export const configured = Object.values(config).every(Boolean);
function initialize() {
  // Separate app names make the Auth persistence namespace distinct when a
  // developer switches between live and local sessions.
  if (isEmulator && !emulatorHost) throw new Error('Set the Windows Wi-Fi IPv4 address and restart Expo with start-expo-emulator.bat.');
  const appName = `fieldtrack-${firebaseMode}`;
  const appExists = getApps().some(candidate => candidate.name === appName);
  const app = appExists ? getApp(appName) : initializeApp(config, appName);
  const auth = appExists || Platform.OS === 'web' ? getAuth(app) : initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
  const db = getFirestore(app);
  const functions = getFunctions(app, functionsRegion);
  const storage = getStorage(app);
  if (isEmulator && emulatorHost) {
    // Expo Fast Refresh can re-evaluate this module while Firebase keeps the
    // named app alive. Keep the emulator wiring idempotent across refreshes.
    const runtime = globalThis as typeof globalThis & { __fieldtrackEmulatorHosts?: WeakMap<ReturnType<typeof getApp>, string | null> };
    const connections = runtime.__fieldtrackEmulatorHosts ?? (runtime.__fieldtrackEmulatorHosts = new WeakMap());
    const connectedHost = connections.get(app);
    if (connectedHost === undefined) {
      // A failed connection leaves this app unavailable until a full reload.
      connections.set(app, null);
      connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(db, emulatorHost, 8080);
      connectFunctionsEmulator(functions, emulatorHost, functionsEmulatorPort);
      connectStorageEmulator(storage, emulatorHost, 9199);
      connections.set(app, emulatorHost);
    } else if (connectedHost !== emulatorHost) {
      throw new Error('Firebase emulator settings changed or initialization failed. Fully reload the app in Expo Go.');
    }
  }
  return { auth, db, functions, storage };
}
export const firebaseStartup = isEmulator
  ? `Firebase ${firebaseMode} | ${config.projectId || 'missing project ID'} | ${emulatorHost || 'missing host'} | Auth 9099, Firestore 8080, Functions 5001, Storage 9199`
  : 'Firebase production';

function startFirebase() {
  try {
    // Also enforce this for release bundles produced outside EAS.
    if (!__DEV__) {
      const { assertReleaseFirebase } = require('./release.cjs');
      assertReleaseFirebase(requestedMode, emulatorHost, config);
    }
    if (requestedMode && requestedMode !== 'production' && !localMode) {
      throw new Error('Unknown EXPO_PUBLIC_FIREBASE_MODE. Check the Expo launcher and .env.');
    }
    if (!configured) throw new Error('Firebase configuration is incomplete. Check .env and restart Expo.');
    const client = initialize();
    if (isEmulator) console.info(`[FieldTrack] ${firebaseStartup}`);
    return { client, error: '' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[FieldTrack] ${firebaseStartup}: ${detail}`);
    return { client: null, error: `Firebase startup failed. ${detail}` };
  }
}

const startup = startFirebase();
export const firebase = startup.client;
export const firebaseStartupError = startup.error;
