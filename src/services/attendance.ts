import * as Location from 'expo-location';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { AppState } from 'react-native';
import { firebase } from '../config/firebase';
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
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const { coords } = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('GPS timed out')), 20000);
      }),
    ]);
    const { latitude, longitude, accuracy } = coords;
    if (accuracy === null || ![latitude, longitude, accuracy].every(Number.isFinite)) throw new Error('Missing accuracy');
    return { latitude, longitude, accuracy };
  } catch {
    throw new Error('No usable GPS reading. Try in an open area or set a location in Android Emulator extended controls.');
  } finally {
    clearTimeout(timeout);
  }
}

export async function submitAttendance(action: AttendanceAction, location: AttendanceLocation, shiftId: string | null) {
  const callable = httpsCallable(firebase!.functions, 'recordAttendance', { timeout: 60000 });
  await confirmAttendance(action === 'check-out' ? shiftId : null,
    () => callable(action === 'check-out' ? { action, location, shiftId } : { action, location }));
}

export function attendanceError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case 'functions/invalid-argument':
    case 'functions/failed-precondition': return message ?? 'Refresh attendance and try again.';
    case 'functions/unauthenticated': return 'Sign in again to record attendance.';
    case 'functions/permission-denied': return 'Your account cannot record employee attendance.';
    default: return 'The server did not confirm attendance. Check your connection and refresh attendance before retrying.';
  }
}
