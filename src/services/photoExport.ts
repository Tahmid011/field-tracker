import { Directory, File, Paths } from 'expo-file-system';
import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseProjectId, functionsEmulatorPort, functionsRegion, isEmulator } from '../config/firebase';
import type { Profile } from '../types/account';
import { requireTransferProfile } from './transfers';

export type PhotoJob = {
  id: string;
  state: 'running' | 'failed' | 'ready';
  start: string;
  end: string;
  employeeUid: string;
  visits: number;
  photos: number;
  missing: number;
  parts: number;
  bytes: number;
  expires: number;
  failures: number;
};

type Command = { action: 'status' } | { action: 'start'; start: string; end: string; employeeUid: string }
  | { action: 'cancel' | 'advance'; id: string };

// A killed Android process may miss the download's finally block. Only clean
// our own generated cache entries, never anything in a picked directory.
export function cleanPhotoCache() {
  try {
    const cutoff = Date.now() - 86_400_000;
    for (const file of Paths.cache.list()) {
      if (!(file instanceof File)) continue;
      const match = /^FieldTrack_StorePhotos_[\d-]{10}_[\d-]{10}_(\d{13})_part\d+\.zip$/.exec(file.name);
      if (match && Number(match[1]) < cutoff) file.delete();
    }
  } catch { /* Retry on the next admin session. */ }
}

export async function photoJob(profile: Profile, command: Command) {
  requireTransferProfile(profile);
  const call = httpsCallable<Command, PhotoJob | null>(firebase!.functions, 'storePhotoExport', { timeout: 310_000 });
  const result = await call(command);
  requireTransferProfile(profile);
  return result.data;
}

export async function savePhotoParts(profile: Profile, job: PhotoJob, first: number, last: number,
  signal: AbortSignal, progress: (part: number, message: string) => void) {
  const base = isEmulator
    ? `http://${emulatorHost}:${functionsEmulatorPort}/${firebaseProjectId}/${functionsRegion}`
    : `https://${functionsRegion}-${firebaseProjectId}.cloudfunctions.net`;
  const folder = await Directory.pickDirectoryAsync();
  const batch = Date.now();
  for (let part = first; part <= last; part++) {
    if (signal.aborted) return;
    requireTransferProfile(profile);
    progress(part, `Downloading part ${part} of ${job.parts}…`);
    const token = await firebase!.auth.currentUser!.getIdToken();
    requireTransferProfile(profile);
    const name = `FieldTrack_StorePhotos_${job.start}_${job.end}_${batch}_part${String(part).padStart(4, '0')}.zip`;
    const temp = new File(Paths.cache, name);
    try {
      // The native downloader streams to disk. SAF folders need a separate native copy.
      await File.downloadFileAsync(`${base}/downloadPhotoExport?id=${job.id}&part=${part}`, temp, {
        headers: { Authorization: 'Bearer ' + token }, signal,
        onProgress: ({ bytesWritten }) => progress(part, `Part ${part} of ${job.parts} · ${(bytesWritten / 1e6).toFixed(1)} MB`),
      });
      requireTransferProfile(profile);
      if (signal.aborted) return;
      await temp.copy(folder);
      progress(part + 1, `Saved part ${part} of ${job.parts}.`);
    } finally {
      if (temp.exists) temp.delete();
    }
  }
}
