import {
  collection, doc, onSnapshot, query, runTransaction, serverTimestamp, Timestamp, where,
} from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { LocationObject } from 'expo-location';

export const liveUpdateIntervalMs = 40_000;
export const backgroundIntervalMs = 60_000;
export const liveStaleAfterMs = 120_000;
const liveRetentionMs = 24 * 60 * 60 * 1000;
export type LiveShift = { uid: string; companyId: string; shiftId: string };

export type LiveLocation = {
  employeeUid: string;
  companyId: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  updatedAt: Timestamp;
  expiresAt: Timestamp;
};

export function isLivePoint(point: LiveLocation, now: number) {
  const age = now - point.updatedAt.toMillis();
  return age >= 0 && age < liveStaleAfterMs && point.expiresAt.toMillis() > now;
}

// Keep only the last confirmed, already rounded point in memory across mode changes.
type SentPoint = LiveShift & { latitude: number; longitude: number; accuracy: number; time: number; fixTime: number };
let lastSent: SentPoint | undefined;

export function clearLivePoint() {
  lastSent = undefined;
}

export function usableFix(fix: LocationObject, interval: number) {
  const { latitude, longitude, accuracy } = fix.coords;
  const age = Date.now() - fix.timestamp;
  return accuracy !== null && [latitude, longitude, accuracy].every(Number.isFinite) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && accuracy >= 0 && accuracy <= 10_000 &&
    age >= 0 && age <= interval;
}

// Compare with the published point, without retaining precise coordinates.
// A small drift across a rounding boundary need not cause a network write.
function nearby(previous: SentPoint, fix: LocationObject) {
  const north = fix.coords.latitude - previous.latitude;
  const east = (fix.coords.longitude - previous.longitude) * Math.cos(previous.latitude * Math.PI / 180);
  return Math.hypot(north, east) * 111_320 < 75;
}

export async function publishLiveLocation(
  session: LiveShift, fix: LocationObject, interval: number, stillSharing: () => boolean,
) {
  const { uid, companyId, shiftId } = session;
  const allowed = () => stillSharing() && firebase?.auth.currentUser?.uid === uid && usableFix(fix, interval);
  if (!firebase || !allowed()) return;
  const time = Date.now();
  const latitude = Math.round(fix.coords.latitude * 1000) / 1000;
  const longitude = Math.round(fix.coords.longitude * 1000) / 1000;
  const accuracy = Math.max(80, Math.round(fix.coords.accuracy!));
  if (lastSent?.uid === uid && lastSent.companyId === companyId && lastSent.shiftId === shiftId) {
    const elapsed = time - lastSent.time;
    // Leave headroom above the server's 30s floor and below the 2-minute stale cutoff.
    if (elapsed >= 0 && (elapsed < 32_000 || fix.timestamp <= lastSent.fixTime)) return;
    const unchanged = (latitude === lastSent.latitude && longitude === lastSent.longitude) || nearby(lastSent, fix);
    const improved = accuracy <= lastSent.accuracy * 0.7;
    if (elapsed >= 0 && unchanged && !improved && elapsed + interval < liveStaleAfterMs - 10_000) return;
  }
  const db = firebase.db;
  const point = doc(db, 'liveLocations', uid);
  // A transaction fails offline instead of queuing an old GPS fix.
  const saved = await runTransaction(db, async transaction => {
    if (!allowed()) return false;
    transaction.set(point, {
      companyId, shiftId, latitude, longitude, accuracy,
      updatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + liveRetentionMs),
    });
    return true;
  }, { maxAttempts: 1 });
  if (saved && stillSharing()) lastSent = { uid, companyId, shiftId, latitude, longitude, accuracy, time, fixTime: fix.timestamp };
  return saved && stillSharing() ? time : undefined;
}

export function watchLiveLocations(
  companyId: string, receive: (locations: LiveLocation[], current: boolean) => void, fail: () => void,
) {
  const scoped = query(collection(firebase!.db, 'liveLocations'), where('companyId', '==', companyId));
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(point => ({ ...point.data(), employeeUid: point.id }) as LiveLocation),
      !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites);
  }, fail);
}
