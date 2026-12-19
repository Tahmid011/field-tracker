import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';

// AuthGate issues a new profile object only after a server snapshot. Old
// callbacks must not continue after logout, even if the same UID signs back in.
let verified: Profile | null = null;
export function setTransferProfile(profile: Profile | null) {
  verified = profile;
}

export function requireTransferProfile(profile: Profile) {
  if (verified !== profile || firebase?.auth.currentUser?.uid !== profile.uid) {
    throw new Error('Session changed. Reconnect and retry from the original account.');
  }
}

// Navigation can remount a form before the previous request completes.
const active = new Map<string, Promise<unknown>>();
export async function singleTransfer<T>(key: string, operation: () => Promise<T>) {
  if (active.has(key)) throw new Error('Still waiting for server confirmation. Please check again shortly.');
  const pending = Promise.resolve().then(operation);
  active.set(key, pending);
  try { return await pending; }
  finally { active.delete(key); }
}

export async function waitForTransfer(key: string) {
  await active.get(key)?.catch(() => {});
}

export async function confirmAttendance(shiftId: string | null, send: () => Promise<{ data: unknown }>) {
  const profile = verified;
  if (!profile) throw new Error('Reconnect before recording attendance.');
  return singleTransfer(`attendance/${profile.companyId}/${profile.uid}`, async () => {
    requireTransferProfile(profile);
    const { data } = await send();
    const confirmed = (data as { shiftId?: unknown } | null)?.shiftId;
    if (typeof confirmed !== 'string' || !confirmed || (shiftId && confirmed !== shiftId)) {
      throw new Error('Attendance not confirmed. Refresh before retrying.');
    }
  });
}
