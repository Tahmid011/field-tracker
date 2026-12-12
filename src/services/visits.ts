import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, limit, onSnapshot, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId } from '../config/firebase';
import type { Profile } from '../types/account';
import type { StoreVisit, VisitDraft, VisitFields } from '../types/visit';
import { attendanceLocation } from './attendance';

export const maxPhotoBytes = 5 * 1024 * 1024;
export const maxPhotos = 4;

const draftKey = (profile: Profile) =>
  `@fieldtrack/visit/${JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost, profile.companyId, profile.uid])}`;

export async function loadVisitDraft(profile: Profile): Promise<VisitDraft | null> {
  const stored = await AsyncStorage.getItem(draftKey(profile));
  return stored ? JSON.parse(stored) as VisitDraft : null;
}

export function clearVisitDraft(profile: Profile) {
  return AsyncStorage.removeItem(draftKey(profile));
}

export function createVisitDraft(fields: VisitFields, photos: string[], shiftId: string): VisitDraft {
  const { storeName, address, notes } = fields;
  if (!storeName.trim() || !address.trim()) throw new Error('Enter the store name and address.');
  if (!photos.length || photos.length > maxPhotos) throw new Error('Add one to four store photos.');
  return {
    storeName: storeName.trim(), address: address.trim(), notes: notes.trim(),
    visitId: doc(collection(firebase!.db, 'visits')).id, shiftId, photos, photoKeys: [],
  };
}

export async function visitPhotoData(uri: string): Promise<string> {
  let file: Blob;
  try {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('Photo unavailable.');
    file = await response.blob();
  } catch {
    throw new Error('The photo is unavailable on this device. Retake it and try again.');
  }
  try {
    if (file.size < 1 || file.size > maxPhotoBytes) throw new Error('Each photo must be 5 MB or smaller.');
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const url = typeof reader.result === 'string' ? reader.result : '';
        const encoded = url.slice(url.indexOf(',') + 1);
        if (!encoded.startsWith('/9j/') && !encoded.startsWith('iVBORw0KGgo')) {
          reject(new Error('Choose a JPEG or PNG photo.'));
        } else {
          resolve(encoded);
        }
      };
      reader.onerror = () => reject(new Error('The photo could not be read.'));
      reader.readAsDataURL(file);
    });
  } finally {
    (file as Blob & { close?: () => void }).close?.();
  }
}

function visitCall<T>(profile: Profile) {
  if (firebase!.auth.currentUser?.uid !== profile.uid) throw new Error('Sign in again to use store visits.');
  return httpsCallable<unknown, T>(firebase!.functions, 'storeVisit', { timeout: 60_000 });
}

export async function submitVisit(profile: Profile, initial: VisitDraft, update: (next: VisitDraft, message: string) => void) {
  let draft = initial;
  async function persist(next: VisitDraft, message: string) {
    await AsyncStorage.setItem(draftKey(profile), JSON.stringify(next));
    draft = next;
    update(next, message);
  }
  await persist(draft, 'Preparing visit…');
  const { visitId, shiftId, photos, storeName, address, notes } = draft;
  while (draft.photoKeys.length < photos.length) {
    const index = draft.photoKeys.length;
    update(draft, `Uploading photo ${index + 1} of ${photos.length}…`);
    const image = await visitPhotoData(photos[index]);
    const { data } = await visitCall<{ saved: true } | { saved: false; photoKey: string }>(profile)({
      action: 'upload', visitId, shiftId, index, image,
    });
    if (data.saved) {
      await clearVisitDraft(profile);
      return;
    }
    await persist({ ...draft, photoKeys: [...draft.photoKeys, data.photoKey] }, 'Preparing visit…');
  }
  if (!draft.location) {
    update(draft, 'Getting visit GPS…');
    const location = await attendanceLocation();
    if (location.accuracy < 0 || location.accuracy > 100) {
      throw new Error('GPS accuracy is worse than 100 m. Enable precise location and retry.');
    }
    await persist({ ...draft, location }, 'Saving visit…');
  }
  await visitCall<{ saved: true }>(profile)({
    action: 'submit', visitId, shiftId, storeName, address, notes, photoKeys: draft.photoKeys, location: draft.location,
  });
  await clearVisitDraft(profile);
}

export async function loadVisitPhoto(profile: Profile, visitId: string, index: number) {
  const { data } = await visitCall<{ image: string; contentType: string }>(profile)({ action: 'photo', visitId, index });
  return `data:${data.contentType};base64,${data.image}`;
}

export function visitDateRange(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const utc = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return null;
  const start = utc - 6 * 60 * 60 * 1000;
  return [Timestamp.fromMillis(start), Timestamp.fromMillis(start + 86_400_000)] as const;
}

export function watchVisits(profile: Profile, employeeUid: string, day: string, count: number,
  receive: (visits: StoreVisit[], current: boolean) => void, fail: () => void) {
  const constraints = [where('companyId', '==', profile.companyId)];
  const uid = profile.role === 'employee' ? profile.uid : employeeUid;
  if (uid) constraints.push(where('employeeUid', '==', uid));
  const range = day ? visitDateRange(day) : null;
  if (range) constraints.push(where('createdAt', '>=', range[0]), where('createdAt', '<', range[1]));
  const records = query(collection(firebase!.db, 'visits'), ...constraints, orderBy('createdAt', 'desc'), limit(count));
  return onSnapshot(records, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id } as StoreVisit)), !snapshot.metadata.fromCache);
  }, fail);
}
