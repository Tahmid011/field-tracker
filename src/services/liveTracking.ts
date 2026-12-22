import {
  collection, doc, onSnapshot, query, runTransaction, serverTimestamp, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { LocationObject } from 'expo-location';

// Reporting cadence is independent of one-shot attendance and visit fixes.
export const liveUpdateIntervalMs = 300_000;
export const backgroundIntervalMs = 300_000;
export const liveStaleAfterMs = 480_000;
const maxFixAgeMs = 40_000;
const liveRetentionMs = 24 * 60 * 60 * 1000;
export type LiveShift = { uid: string; companyId: string; shiftId: string; sharingId?: string };

export type LiveLocation = {
  sharingStoppedAt?: Timestamp;
  sharingId?: string;
  shiftId?: string;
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

// Keep timing only, never a route. Failed fixes cannot be resubmitted on reconnect.
type Attempt = LiveShift & { fixTime: number; sentAt?: number };
let lastAttempt: Attempt | undefined;
let current: LiveShift | undefined;

// An opaque correlation label, never an authorization credential. Keep it across
// the foreground-to-background handoff, including a headless Android restart.
export function sharingSession(session: LiveShift) {
  const same = current?.uid === session.uid && current.companyId === session.companyId &&
    current.shiftId === session.shiftId;
  const sharingId = session.sharingId ?? (same ? current?.sharingId : undefined) ??
    (Date.now().toString(36) + '_' + Math.random().toString(36).slice(2));
  current = { ...session, sharingId };
  return current;
}

export function signalStop(session = current) {
  if (!session?.sharingId) return;
  if (current?.sharingId === session.sharingId) current = undefined;
  if (!firebase || firebase.auth.currentUser?.uid !== session.uid) return;
  // A delayed stop cannot change a different session's ID under Firestore rules.
  // Checkout may already have deleted the document. Never delay local revocation.
  void updateDoc(doc(firebase.db, 'liveLocations', session.uid), {
    sharingId: session.sharingId, sharingStoppedAt: serverTimestamp(),
  }).catch(() => {});
}

export function clearLivePoint() {
  lastAttempt = undefined;
  signalStop();
}

export function usableFix(fix: LocationObject, interval: number) {
  const { latitude, longitude, accuracy } = fix.coords;
  const age = Date.now() - fix.timestamp;
  return accuracy !== null && [latitude, longitude, accuracy].every(Number.isFinite) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && accuracy >= 0 && accuracy <= 10_000 &&
    age >= 0 && age <= Math.min(interval, maxFixAgeMs);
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
  const previous = lastAttempt?.uid === uid && lastAttempt.companyId === companyId &&
    lastAttempt.shiftId === shiftId ? lastAttempt : undefined;
  if (previous && fix.timestamp <= previous.fixTime) return;
  // Allow small scheduling jitter. A stationary employee still needs each heartbeat.
  if (previous?.sentAt !== undefined && time >= previous.sentAt &&
      Math.max(time - previous.sentAt, fix.timestamp - previous.fixTime) < Math.max(32_000, interval - 5_000)) return;
  const attempt: Attempt = { uid, companyId, shiftId, fixTime: fix.timestamp, sentAt: previous?.sentAt };
  lastAttempt = attempt;
  const db = firebase.db;
  const point = doc(db, 'liveLocations', uid);
  const { sharingId } = sharingSession(session);
  // A transaction fails offline instead of queuing an old GPS fix.
  const saved = await runTransaction(db, async transaction => {
    if (!allowed()) return false;
    transaction.set(point, {
      companyId, shiftId, latitude, longitude, accuracy,
      sharingId, fixAt: Timestamp.fromMillis(Math.floor(fix.timestamp)),
      updatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + liveRetentionMs),
    });
    return true;
  }, { maxAttempts: 1 });
  if (saved && current?.sharingId !== sharingId) signalStop({ ...session, sharingId });
  if (saved && stillSharing()) attempt.sentAt = time;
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
