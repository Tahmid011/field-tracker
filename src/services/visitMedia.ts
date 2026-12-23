import type { Profile } from '../types/account';
import type { StoreVisit } from '../types/visit';
import { requireTransferProfile } from './transfers';
import { loadVisitPhoto } from './visits';

type Kind = 'thumbnail' | 'photo';
type Entry = { uri: string; expires: number };
const maxCharacters = 8_000_000;
const maxEntries = 48;
const lifetime = 5 * 60_000;

// A verified profile object lasts one authorization session. Never persist
// gallery downloads to disk or share cache entries across reauthentication.
export function createVisitMedia(profile: Profile) {
  const saved = new Map<string, Entry>();
  const pending = new Map<string, Promise<string>>();
  let characters = 0;
  const key = (visit: StoreVisit, index: number, kind: Kind) => JSON.stringify([visit.id, index, kind]);
  function drop(id: string) {
    characters -= saved.get(id)?.uri.length ?? 0;
    saved.delete(id);
  }
  function invalidate(visit: StoreVisit, index: number, kind: Kind) {
    drop(key(visit, index, kind));
  }
  async function get(visit: StoreVisit, index: number, kind: Kind) {
    requireTransferProfile(profile);
    if (!profile.active || visit.companyId !== profile.companyId ||
        !(profile.role === 'admin' || (profile.role === 'employee' && visit.employeeUid === profile.uid)) ||
        !Number.isInteger(index) || index < 0 || index >= visit.photoTypes.length ||
        (kind === 'thumbnail' && visit.photoThumbnails?.[index] !== true)) {
      throw new Error('Photo unavailable.');
    }
    const id = key(visit, index, kind);
    const entry = saved.get(id);
    if (entry && entry.expires > Date.now()) {
      saved.delete(id);
      saved.set(id, entry);
      return entry.uri;
    }
    drop(id);
    const existing = pending.get(id);
    if (existing) return existing;
    const request = loadVisitPhoto(profile, visit.id, index, kind).then(uri => {
      requireTransferProfile(profile);
      if (pending.get(id) === request && uri.length <= maxCharacters) {
        while (saved.size >= maxEntries || characters + uri.length > maxCharacters) {
          drop(saved.keys().next().value!);
        }
        characters += uri.length;
        saved.set(id, { uri, expires: Date.now() + lifetime });
      }
      return uri;
    }).finally(() => { if (pending.get(id) === request) pending.delete(id); });
    pending.set(id, request);
    return request;
  }
  return { get, invalidate, clear() { saved.clear(); pending.clear(); characters = 0; } };
}

export type VisitMedia = ReturnType<typeof createVisitMedia>;
