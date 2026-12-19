import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import * as Location from 'expo-location';
import { doc, getDocFromServer } from 'firebase/firestore';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId } from '../config/firebase';
import { publishLiveLocation } from './liveTracking';

// Load and define the native task synchronously at app startup, including
// headless launches. The foreground-only Expo Go and web paths skip it.
const TaskManager = Platform.OS === 'android' && !isRunningInExpoGo()
  ? require('expo-task-manager') as typeof import('expo-task-manager')
  : null;
const taskName = 'fieldtrack-shift-location';
const sessionKey = 'fieldtrack:background-location';
const environment = JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost]);
const updateIntervalMs = 60_000;

export type BackgroundShift = { uid: string; companyId: string; shiftId: string };

// Serialize native registration and storage changes when the employee stops
// sharing or checks out while an Android service is being started.
let nativeOperation: Promise<unknown> = Promise.resolve();
let revision = 0;
let revoked = false;
let lastAttempt = 0;
let sending = false;

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = nativeOperation.then(operation);
  nativeOperation = result.catch(() => {});
  return result;
}

export function supportsBackgroundTracking() {
  return TaskManager ? TaskManager.isAvailableAsync() : Promise.resolve(false);
}

async function readConsent(): Promise<BackgroundShift | null> {
  const value = await AsyncStorage.getItem(sessionKey);
  if (!value) return null;
  try {
    const session = JSON.parse(value);
    return session?.environment === environment && ['uid', 'companyId', 'shiftId'].every(key =>
      typeof session[key] === 'string' && session[key].length > 0) ? session : null;
  } catch {
    return null;
  }
}

function notificationsAllowed() {
  return Number(Platform.Version) < 33
    ? Promise.resolve(true)
    : PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
}

async function permissionsStillGranted() {
  return (await Location.getForegroundPermissionsAsync()).granted &&
    (await Location.getBackgroundPermissionsAsync()).granted && await notificationsAllowed();
}

export async function requestBackgroundTrackingPermissions() {
  if (!(await Location.requestForegroundPermissionsAsync()).granted) {
    throw new Error('Allow location while using FieldTrack to start background sharing.');
  }
  if (!(await Location.requestBackgroundPermissionsAsync()).granted) {
    throw new Error('Select Allow all the time in Android location settings to enable background sharing.');
  }
  if (!await notificationsAllowed() &&
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Enable FieldTrack notifications in Android settings to use background sharing.');
  }
}

async function shiftIsActive(session: BackgroundShift) {
  if (!firebase || firebase.auth.currentUser?.uid !== session.uid) return false;
  const state = await getDocFromServer(doc(firebase.db, 'attendanceState', session.uid));
  const shift = state.data();
  return firebase.auth.currentUser?.uid === session.uid &&
    shift?.employeeUid === session.uid && shift.companyId === session.companyId && shift.shiftId === session.shiftId;
}

async function clearRegistration() {
  // Clear consent first so even an in-flight or orphaned callback cannot publish.
  try {
    await AsyncStorage.removeItem(sessionKey);
  } finally {
    if (await Location.hasStartedLocationUpdatesAsync(taskName)) await Location.stopLocationUpdatesAsync(taskName);
  }
}

export function stopBackgroundTracking() {
  revision++;
  revoked = true;
  return serialize(async () => {
    if (await supportsBackgroundTracking()) await clearRegistration();
  });
}

export function restoreBackgroundTracking(uid: string, companyId: string) {
  return serialize(async () => {
    if (!await supportsBackgroundTracking()) return null;
    const session = await readConsent();
    if (!revoked && session?.uid === uid && session.companyId === companyId &&
        await permissionsStillGranted() && await Location.hasServicesEnabledAsync() &&
        await Location.hasStartedLocationUpdatesAsync(taskName)) return session;
    revision++;
    revoked = true;
    await clearRegistration();
    return null;
  });
}

export function startBackgroundTracking(session: BackgroundShift, stillConsenting: () => boolean) {
  const startingRevision = revision;
  const canStart = () => revision === startingRevision && stillConsenting() &&
    firebase?.auth.currentUser?.uid === session.uid && AppState.currentState === 'active';
  return serialize(async () => {
    if (!canStart()) return false;
    if (!await permissionsStillGranted() || !await Location.hasServicesEnabledAsync()) {
      throw new Error('Enable location services and the required Android permissions, then try again.');
    }
    if (!await shiftIsActive(session)) throw new Error('Background sharing requires a confirmed active shift.');
    if (!canStart()) return false;
    await AsyncStorage.setItem(sessionKey, JSON.stringify({ ...session, environment }));
    try {
      if (!canStart()) {
        await clearRegistration();
        return false;
      }
      revoked = false;
      await Location.startLocationUpdatesAsync(taskName, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: updateIntervalMs,
        distanceInterval: 0,
        foregroundService: {
          notificationTitle: 'FieldTrack is sharing your location',
          notificationBody: 'Your active shift is being tracked. Open FieldTrack to stop sharing.',
          killServiceOnDestroy: true,
        },
      });
      if (canStart()) return true;
      await clearRegistration();
      return false;
    } catch (error) {
      revision++;
      revoked = true;
      await clearRegistration();
      throw error;
    }
  });
}

TaskManager?.defineTask<{ locations: Location.LocationObject[] }>(taskName, async ({ data, error }) => {
  if (sending || revoked) return;
  sending = true;
  const currentRevision = revision;
  const stillSharing = () => !revoked && revision === currentRevision;
  try {
    const session = await readConsent();
    if (!stillSharing()) return;
    if (!session || error || !firebase || !await permissionsStillGranted() || !await Location.hasServicesEnabledAsync()) {
      if (stillSharing()) await stopBackgroundTracking();
      return;
    }
    if (!stillSharing() || Date.now() - lastAttempt < updateIntervalMs) return;
    lastAttempt = Date.now();
    await firebase.auth.authStateReady();
    if (!stillSharing()) return;
    if (!await shiftIsActive(session)) {
      if (stillSharing()) await stopBackgroundTracking();
      return;
    }
    const latest = data?.locations.reduce<Location.LocationObject | undefined>(
      (newest, point) => !newest || point.timestamp > newest.timestamp ? point : newest, undefined);
    if (!latest || !stillSharing() || Date.now() - latest.timestamp > updateIntervalMs) return;
    const { latitude, longitude, accuracy } = latest.coords;
    if (accuracy === null || ![latitude, longitude, accuracy].every(Number.isFinite) || accuracy < 0 || accuracy > 10_000) return;
    try {
      await publishLiveLocation(session.uid, session.companyId, session.shiftId, latitude, longitude, accuracy,
        () => stillSharing() && firebase?.auth.currentUser?.uid === session.uid);
    } catch (failure) {
      // Firestore also uses permission-denied to enforce its write cadence.
      // The next callback rechecks authorization through the shift document.
      if ((failure as { code?: string } | null)?.code !== 'permission-denied') throw failure;
    }
  } catch (failure) {
    // An offline read or write leaves the last point to age out. No positions
    // are queued for replay, and revoked access to shift state stops the service.
    const { code } = (failure ?? {}) as { code?: string };
    if (stillSharing() && (code === 'permission-denied' || code === 'unauthenticated')) {
      await stopBackgroundTracking().catch(() => {});
    }
  } finally {
    sending = false;
  }
});
