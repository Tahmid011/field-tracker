import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import * as Location from 'expo-location';
import { doc, getDocFromServer } from 'firebase/firestore';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId } from '../config/firebase';
import { backgroundIntervalMs, clearLivePoint, locationAccess, publishLiveLocation, sharingSession, signalStop,
  usableFix, type LiveShift, type PermissionAccuracy } from './liveTracking';

// Load and define the native task synchronously at app startup, including
// headless launches. The foreground-only Expo Go and web paths skip it.
const TaskManager = Platform.OS === 'android' && !isRunningInExpoGo()
  ? require('expo-task-manager') as typeof import('expo-task-manager')
  : null;
const taskName = 'fieldtrack-shift-location';
const sessionKey = 'fieldtrack:background-location';
// Older registrations disclosed a rounded position and cannot authorize this publisher.
const consentVersion = 2;
type BackgroundSession = LiveShift & { consentedAt: number; consentVersion: number; access: PermissionAccuracy };
const environment = JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost]);

// Serialize native registration and storage changes when the employee stops
// sharing or checks out while an Android service is being started.
let nativeOperation: Promise<unknown> = Promise.resolve();
let revision = 0;
let revoked = false;
let sending = false;
let lastFixTime = 0;

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = nativeOperation.then(operation);
  nativeOperation = result.catch(() => {});
  return result;
}

export function supportsBackgroundTracking() {
  return TaskManager ? TaskManager.isAvailableAsync() : Promise.resolve(false);
}

async function readConsent(): Promise<BackgroundSession | null> {
  const value = await AsyncStorage.getItem(sessionKey);
  if (!value) return null;
  try {
    const session = JSON.parse(value);
    if (session?.environment !== environment || session.interval !== backgroundIntervalMs ||
        !['uid', 'companyId', 'shiftId'].every(key => typeof session[key] === 'string' && session[key].length > 0)) return null;
    if (session.consentVersion !== consentVersion || !['precise', 'approximate', 'unknown'].includes(session.access) ||
        !Number.isFinite(session.consentedAt) ||
        session.consentedAt <= 0 || typeof session.sharingId !== 'string' || !session.sharingId) {
      signalStop(session);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function notificationsAllowed() {
  return Number(Platform.Version) < 33
    ? Promise.resolve(true)
    : PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
}

async function backgroundAccess() {
  const access = locationAccess(await Location.getForegroundPermissionsAsync());
  if (!access || !(await Location.getBackgroundPermissionsAsync()).granted || !await notificationsAllowed()) return;
  return access;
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

async function shiftIsActive(session: LiveShift) {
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
  lastFixTime = 0;
  clearLivePoint();
  return serialize(async () => {
    if (await supportsBackgroundTracking()) await clearRegistration();
  });
}

export function restoreBackgroundTracking(uid: string, companyId: string) {
  return serialize(async () => {
    if (!await supportsBackgroundTracking()) return null;
    const session = await readConsent();
    const access = session && await backgroundAccess();
    if (!revoked && session?.uid === uid && session.companyId === companyId &&
        access === session.access && await Location.hasServicesEnabledAsync() &&
        await Location.hasStartedLocationUpdatesAsync(taskName)) {
      sharingSession(session);
      return session;
    }
    if (session) signalStop(session);
    revision++;
    revoked = true;
    await clearRegistration();
    return null;
  });
}

export function startBackgroundTracking(session: LiveShift, stillConsenting: () => boolean) {
  const startingRevision = revision;
  const consentedAt = Date.now();
  const canStart = () => revision === startingRevision && stillConsenting() &&
    firebase?.auth.currentUser?.uid === session.uid && AppState.currentState === 'active';
  return serialize(async () => {
    if (!canStart()) return false;
    const access = await backgroundAccess();
    if (!access || !await Location.hasServicesEnabledAsync()) {
      throw new Error('Enable location services and the required Android permissions, then try again.');
    }
    if (!await shiftIsActive(session)) throw new Error('Background sharing requires a confirmed active shift.');
    if (!canStart()) return false;
    const current = await readConsent();
    if (!revoked && current?.uid === session.uid && current.companyId === session.companyId &&
        current.shiftId === session.shiftId && current.access === access && await Location.hasStartedLocationUpdatesAsync(taskName)) {
      return canStart();
    }
    if (!canStart()) return false;
    if (await Location.hasStartedLocationUpdatesAsync(taskName)) await clearRegistration();
    if (!canStart()) return false;
    await AsyncStorage.setItem(sessionKey, JSON.stringify({ ...sharingSession(session), environment, interval: backgroundIntervalMs,
      consentVersion, consentedAt, access }));
    try {
      if (!canStart()) {
        await clearRegistration();
        return false;
      }
      revoked = false;
      lastFixTime = 0;
      await Location.startLocationUpdatesAsync(taskName, {
        accuracy: access === 'precise' ? Location.Accuracy.High : Location.Accuracy.Balanced,
        timeInterval: backgroundIntervalMs,
        distanceInterval: 0,
        foregroundService: {
          notificationTitle: 'FieldTrack is sharing your location',
          notificationBody: 'Your shift location may be precise. Open FieldTrack to stop sharing.',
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
    if (session) sharingSession(session);
    // Never relabel a queued precise fix as approximate after a permission change.
    if (!session || error || !firebase || await backgroundAccess() !== session.access || !await Location.hasServicesEnabledAsync()) {
      if (stillSharing()) await stopBackgroundTracking();
      return;
    }
    // Consume the batch before network access. A failed shift read must not
    // allow the same fix to publish when connectivity returns.
    const latest = data?.locations?.reduce<Location.LocationObject | undefined>((newest, point) =>
      usableFix(point, backgroundIntervalMs) && point.timestamp >= session.consentedAt &&
      point.timestamp > (newest?.timestamp ?? lastFixTime) ? point : newest, undefined);
    if (latest) lastFixTime = latest.timestamp;
    // Check authorization independently of throttling, even for empty batches.
    await firebase.auth.authStateReady();
    if (!stillSharing()) return;
    if (!await shiftIsActive(session)) {
      if (stillSharing()) await stopBackgroundTracking();
      return;
    }
    if (!latest || !stillSharing()) return;
    const access = await backgroundAccess();
    if (access !== session.access) {
      if (stillSharing()) await stopBackgroundTracking();
      return;
    }
    try {
      await publishLiveLocation(session, latest, backgroundIntervalMs, stillSharing, access);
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
