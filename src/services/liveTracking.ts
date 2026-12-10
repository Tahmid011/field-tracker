import {
  collection, doc, onSnapshot, query, runTransaction, serverTimestamp, Timestamp, where,
} from 'firebase/firestore';
import { firebase } from '../config/firebase';

export const liveUpdateIntervalMs = 35_000;
export const liveStaleAfterMs = 120_000;
const liveRetentionMs = 24 * 60 * 60 * 1000;

export type LiveLocation = {
  employeeUid: string;
  companyId: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  updatedAt: Timestamp;
  expiresAt: Timestamp;
};

export function publishLiveLocation(
  uid: string, companyId: string, shiftId: string, latitude: number, longitude: number, accuracy: number,
  stillSharing: () => boolean,
) {
  const db = firebase!.db;
  const point = doc(db, 'liveLocations', uid);
  // A transaction fails offline instead of queuing an old GPS fix.
  return runTransaction(db, async transaction => {
    if (!stillSharing()) return;
    transaction.set(point, {
      companyId, shiftId,
      latitude: Math.round(latitude * 1000) / 1000,
      longitude: Math.round(longitude * 1000) / 1000,
      accuracy: Math.max(80, Math.round(accuracy)),
      updatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + liveRetentionMs),
    });
  }, { maxAttempts: 1 });
}

export function watchLiveLocations(
  companyId: string, receive: (locations: LiveLocation[], current: boolean) => void, fail: () => void,
) {
  const scoped = query(collection(firebase!.db, 'liveLocations'), where('companyId', '==', companyId));
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(point => ({ ...point.data(), employeeUid: point.id }) as LiveLocation), !snapshot.metadata.fromCache);
  }, fail);
}
