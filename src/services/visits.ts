import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, limit, onSnapshot, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId, isEmulator } from '../config/firebase';
import type { Profile } from '../types/account';
import type { StoreVisit, VisitDraft, VisitFields } from '../types/visit';
import { attendanceLocation } from './attendance';
import { resolveVisitPlace } from './visitLocation';
import { requireTransferProfile, singleTransfer, waitForTransfer } from './transfers';
import { optimizePhoto, persistPhoto, photoData, removePhoto, visitThumbnailData } from './photos';

export const maxPhotos = 4;

const draftKey = (profile: Profile) =>
  `@fieldtrack/visit/${JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost, profile.companyId, profile.uid])}`;

export async function loadVisitDraft(profile: Profile): Promise<VisitDraft | null> {
  await waitForTransfer(draftKey(profile));
  const stored = await AsyncStorage.getItem(draftKey(profile));
  return stored ? JSON.parse(stored) as VisitDraft : null;
}

function photoName(draft: VisitDraft, index: number) {
  return 'visit-' + draft.visitId + '-' + index;
}

function persisted(draft: VisitDraft, index: number) {
  return draft.photos[index].endsWith('/fieldtrack-' + photoName(draft, index) + '.jpg');
}

export async function clearVisitDraft(profile: Profile) {
  const key = draftKey(profile);
  const value = await AsyncStorage.getItem(key);
  const draft: VisitDraft | null = value ? JSON.parse(value) : null;
  await AsyncStorage.removeItem(key);
  draft?.photos.forEach((uri, i) => { if (persisted(draft, i)) removePhoto(uri); });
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

function visitCall<T>(profile: Profile, timeout = 60_000) {
  if (firebase!.auth.currentUser?.uid !== profile.uid) throw new Error('Sign in again to use store visits.');
  return httpsCallable<unknown, T>(firebase!.functions, 'storeVisit', { timeout });
}

type UploadReceipt = { saved: true } | { saved: false; photoKey: string | null };

type VisitProgress = (next: VisitDraft, message: string) => void;

export function submitVisit(profile: Profile, initial: VisitDraft, retry: boolean, update: VisitProgress) {
  return singleTransfer(draftKey(profile), () => resumeVisit(profile, initial, retry, update));
}

async function resumeVisit(profile: Profile, initial: VisitDraft, retry: boolean, update: VisitProgress) {
  let draft = initial;
  async function call<T>(action: 'recoverUpload' | 'upload' | 'submit', payload: object) {
    try {
      requireTransferProfile(profile);
      // Emulator worker startup is outside the handler's execution timeout.
      return (await visitCall<T>(profile, isEmulator ? 180_000 : 60_000)({
        ...payload, action, visitId: draft.visitId, shiftId: draft.shiftId,
      })).data;
    } catch (failure) {
      if (isEmulator) console.warn('[FieldTrack] Visit request failed', { action, code: (failure as { code?: string })?.code });
      throw failure;
    }
  }
  async function persist(next: VisitDraft, message: string) {
    await AsyncStorage.setItem(draftKey(profile), JSON.stringify(next));
    draft = next;
    update(next, message);
  }
  if (retry) {
    // Keep the most recent durable upload receipts on a remount.
    const stored = await AsyncStorage.getItem(draftKey(profile));
    if (!stored) throw new Error('Draft no longer available. Check visit history.');
    const saved: VisitDraft = JSON.parse(stored);
    if (saved.visitId !== initial.visitId) throw new Error('Draft changed. Reopen Visits.');
    draft = saved;
  } else {
    if (await AsyncStorage.getItem(draftKey(profile))) throw new Error('An unfinished visit exists. Reopen Visits to resume it.');
    const copies: string[] = [];
    try {
      for (const [i, uri] of draft.photos.entries()) {
        copies.push(await persistPhoto(uri, photoName(draft, i)));
      }
      await persist({ ...draft, photos: copies }, 'Preparing visit...');
    } catch (error) {
      copies.forEach(removePhoto);
      throw error;
    }
    initial.photos.forEach(removePhoto);
  }
  requireTransferProfile(profile);
  const { photos, storeName, address, notes } = draft;
  while (draft.photoKeys.length < photos.length) {
    const index = draft.photoKeys.length;
    let data: UploadReceipt = { saved: false, photoKey: null };
    if (retry) {
      update(draft, `Checking uploaded photo ${index + 1}…`);
      data = await call<UploadReceipt>('recoverUpload', { index });
    }
    if (!data.saved && !data.photoKey) {
      // Resume old drafts only after checking for an existing server receipt.
      if (!persisted(draft, index)) {
        const preview = await optimizePhoto(photos[index]);
        const next = [...photos];
        try { next[index] = await persistPhoto(preview, photoName(draft, index)); }
        finally { removePhoto(preview); }
        try { await persist({ ...draft, photos: next }, 'Review optimized photo'); }
        catch (error) { removePhoto(next[index]); throw error; }
        throw new Error('Check the optimized photo for readable labels, then retry this visit.');
      }
      update(draft, `Uploading photo ${index + 1} of ${photos.length}…`);
      const thumbnail = await visitThumbnailData(photos[index]);
      data = await call<UploadReceipt>('upload', { index, image: await photoData(photos[index]), thumbnail });
    }
    if (data.saved) {
      await clearVisitDraft(profile);
      return;
    }
    if (!data.photoKey) throw new Error('The server did not return a photo receipt. Retry this draft.');
    await persist({ ...draft, photoKeys: [...draft.photoKeys, data.photoKey] }, 'Preparing visit…');
  }
  if (!draft.location) {
    requireTransferProfile(profile);
    update(draft, 'Getting visit GPS…');
    const location = await attendanceLocation();
    if (location.accuracy < 0 || location.accuracy > 100) {
      throw new Error('GPS accuracy is worse than 100 m. Enable precise location and retry.');
    }
    // Persist the fix first. A resumed draft skips both the sensor and the
    // optional lookup, even after a timeout, crash or lost submit response.
    await persist({ ...draft, location }, 'Looking up the visit area…');
    requireTransferProfile(profile);
    const placeName = await resolveVisitPlace(location);
    if (placeName) {
      draft = { ...draft, placeName };
      // The GPS-only draft is already durable if caching the extra label fails.
      await AsyncStorage.setItem(draftKey(profile), JSON.stringify(draft)).catch(() => {});
    }
    update(draft, 'Saving visit…');
  }
  const result = await call<{ saved: true }>('submit', { storeName, address, notes, photoKeys: draft.photoKeys,
    location: draft.location, ...(draft.placeName && { placeName: draft.placeName }) });
  if (result.saved !== true) throw new Error('The server did not confirm the visit. Retry this draft.');
  await clearVisitDraft(profile);
}

export async function loadVisitPhoto(profile: Profile, visitId: string, index: number, action: 'photo' | 'thumbnail') {
  requireTransferProfile(profile);
  const { data } = await visitCall<{ image: string; contentType: string }>(profile, isEmulator ? 180_000 : 60_000)({ action, visitId, index });
  requireTransferProfile(profile);
  return `data:${data.contentType};base64,${data.image}`;
}

export function visitDateRange(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const utc = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return null;
  const start = utc - 6 * 60 * 60 * 1000;
  return [Timestamp.fromMillis(start), Timestamp.fromMillis(start + 86_400_000)] as const;
}

export function watchVisits(profile: Profile, employeeUid: string, day: string, count: number | null,
  receive: (visits: StoreVisit[], current: boolean) => void, fail: () => void) {
  const constraints = [where('companyId', '==', profile.companyId)];
  const uid = profile.role === 'employee' ? profile.uid : employeeUid;
  if (uid) constraints.push(where('employeeUid', '==', uid));
  const range = day ? visitDateRange(day) : null;
  if (range) constraints.push(where('createdAt', '>=', range[0]), where('createdAt', '<', range[1]));
  const records = query(collection(firebase!.db, 'visits'), ...constraints, orderBy('createdAt', 'desc'),
    ...(count === null ? [] : [limit(count)]));
  return onSnapshot(records, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id } as StoreVisit)), !snapshot.metadata.fromCache);
  }, fail);
}
