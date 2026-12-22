import * as Location from 'expo-location';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { AppState } from 'react-native';
import { firebase, isEmulator } from '../config/firebase';
import type { Profile } from '../types/account';
import type { AttendanceAction, AttendanceLocation, AttendanceShift } from '../types/attendance';
import { confirmAttendance } from './transfers';

export const attendanceTimeZone = 'Asia/Dhaka';
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: attendanceTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
export const attendanceDay = () => dateFormat.format(new Date());

export function watchShifts(profile: Profile, day: string, receive: (shifts: AttendanceShift[], current: boolean) => void, fail: () => void) {
  const shifts = collection(firebase!.db, 'attendance');
  const company = where('companyId', '==', profile.companyId);
  const scoped = profile.role === 'admin'
    ? query(shifts, company, where('day', '==', day))
    : query(shifts, company, where('employeeUid', '==', profile.uid), orderBy('day', 'desc'), limit(31));
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id } as AttendanceShift)), !snapshot.metadata.fromCache);
  }, fail);
}

export function watchOpenShift(uid: string, receive: (shiftId: string | null, current: boolean) => void, fail: () => void) {
  return onSnapshot(doc(firebase!.db, 'attendanceState', uid), { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.get('shiftId') ?? null, !snapshot.metadata.fromCache);
  }, fail);
}

export function watchAttendanceEmployees(companyId: string, receive: (employees: Profile[], current: boolean) => void, fail: () => void) {
  const employees = query(collection(firebase!.db, 'users'), where('companyId', '==', companyId), where('role', '==', 'employee'));
  return onSnapshot(employees, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(record => ({ ...record.data(), uid: record.id } as Profile)), !snapshot.metadata.fromCache);
  }, fail);
}

export async function attendanceLocation(): Promise<AttendanceLocation> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error(permission.canAskAgain
    ? 'Allow location while using FieldTrack to record attendance.'
    : 'Enable location permission for FieldTrack or Expo Go in Android Settings, then try again.');
  if (!await Location.hasServicesEnabledAsync()) throw new Error('Turn on Android location services, then try again.');
  if (AppState.currentState !== 'active') throw new Error('Return to FieldTrack and try again.');
  const maxAge = 15_000;
  const requiredAccuracy = 100;

  function validate(position: Location.LocationObject | null): AttendanceLocation {
    if (!position?.coords) throw new Error('No GPS position was returned.');
    const { latitude, longitude, accuracy } = position.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw new Error('GPS returned invalid coordinates.');
    }
    const age = Date.now() - position.timestamp;
    if (!Number.isFinite(age) || age < 0) throw new Error('GPS returned an invalid timestamp.');
    if (age > maxAge) throw new Error('The GPS reading is stale. Try again for a fresh fix.');
    if (accuracy === null || !Number.isFinite(accuracy) || accuracy < 0) throw new Error('GPS accuracy is missing or invalid.');
    if (accuracy > requiredAccuracy) throw new Error('GPS accuracy is worse than 100 m. Try again with precise location enabled.');
    if (position.mocked && !__DEV__) throw new Error('GPS reported a simulated location.');
    return { latitude, longitude, accuracy };
  }

  async function requestPosition(request: Promise<Location.LocationObject | null>, waitMs: number, label: string) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        request.catch(error => {
          const detail = __DEV__ ? ` ${error?.code ?? ''} ${error?.message ?? String(error)}`.trimEnd() : '';
          if (error?.code === 'ERR_CURRENT_LOCATION_IS_UNAVAILABLE') {
            throw new Error(`No current GPS position was returned.${detail}`);
          }
          throw new Error(`${label} provider error.${detail}`);
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`${label} timed out after ${waitMs / 1000} seconds.`)), waitMs);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  let location: AttendanceLocation;
  try {
    // Request GNSS-capable accuracy even when Android has no network location fix.
    location = validate(await requestPosition(Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
      mayShowUserSettingsDialog: false,
    }), 20_000, 'Current GPS request'));
  } catch (currentError) {
    if (AppState.currentState !== 'active') throw new Error('Return to FieldTrack and try again.');
    try {
      const cached = await requestPosition(Location.getLastKnownPositionAsync({
        maxAge,
        requiredAccuracy,
      }), 3_000, 'Recent GPS lookup');
      if (!cached) throw new Error('No recent GPS fix within 100 m accuracy was available.');
      location = validate(cached);
    } catch (cacheError) {
      if (!__DEV__) throw currentError;
      const currentReason = currentError instanceof Error ? currentError.message : String(currentError);
      const cacheReason = cacheError instanceof Error ? cacheError.message : String(cacheError);
      throw new Error(`${currentReason} Recent GPS fallback failed. ${cacheReason}`);
    }
  }
  if (AppState.currentState !== 'active') throw new Error('Return to FieldTrack and try again.');
  return location;
}

export async function submitAttendance(action: AttendanceAction, location: AttendanceLocation, shiftId: string | null) {
  // Give the local Functions worker time to start before the callable runs.
  const callable = httpsCallable(firebase!.functions, 'recordAttendance', { timeout: isEmulator ? 120_000 : 60_000 });
  await confirmAttendance(action === 'check-out' ? shiftId : null,
    () => callable(action === 'check-out' ? { action, location, shiftId } : { action, location }));
}

export function isUnconfirmedAttendanceError(error: unknown): boolean {
  const { code } = (error ?? {}) as { code?: string };
  return code === undefined || ['functions/deadline-exceeded', 'functions/unavailable', 'functions/internal', 'functions/unknown'].includes(code);
}

export function attendanceError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case 'functions/invalid-argument':
    case 'functions/failed-precondition': return message ?? 'Refresh attendance and try again.';
    case 'functions/unauthenticated': return 'Sign in again to record attendance.';
    case 'functions/permission-denied': return 'Your account cannot record employee attendance.';
    case 'functions/deadline-exceeded': return 'The attendance server timed out. Refresh attendance before retrying.';
    case 'functions/unavailable': return 'The attendance server is unavailable. Refresh attendance before retrying.';
    default: return 'The server did not confirm attendance. Check your connection and refresh attendance before retrying.';
  }
}
