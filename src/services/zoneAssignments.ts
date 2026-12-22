import { collection, doc, documentId, getDocFromServer, limit, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../config/firebase';
import type { AssignmentChanges, AssignmentScope, ZoneAssignment } from '../types/zoneAssignment';
import type { Zone } from '../types/zone';
import { readZone, type ZoneFeed } from './zones';

const data = (company: string, name: string) => collection(firebase!.db, 'companies', company, name);
const stamp = (value: Timestamp) => value.seconds + ':' + value.nanoseconds;

export function changesFor(scope: AssignmentScope, original: Map<string, string>, selected: Set<string>): AssignmentChanges {
  return { ...scope, add: [...selected].filter(id => !original.has(id)),
    remove: [...original].filter(([id]) => !selected.has(id)).map(([id, version]) => ({ id, version })) };
}

export async function saveAssignments(changes: AssignmentChanges) {
  const call = httpsCallable<AssignmentChanges, { changed: number }>(firebase!.functions, 'manageZoneAssignments');
  await call(changes);
}

export function watchAssignments({ companyId, side, id }: AssignmentScope,
  receive: (records: ZoneAssignment[] | null) => void, fail: () => void) {
  const field = side === 'employee' ? 'employeeUid' : 'zoneId';
  const source = query(data(companyId, 'zoneAssignments'), where(field, '==', id));
  return onSnapshot(source, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return receive(null);
    const links: ZoneAssignment[] = [];
    for (const record of snapshot.docs) {
      const value = record.data();
      const { employeeUid, zoneId, assignedBy, assignedAt } = value;
      if (value.companyId !== companyId || value[field] !== id || record.id !== employeeUid + '~' + zoneId ||
          !(assignedAt instanceof Timestamp)) return fail();
      links.push({ companyId, employeeUid, zoneId, assignedBy, version: stamp(assignedAt) });
    }
    receive(links);
  }, fail);
}

export function watchZoneCounts(company: string, receive: (counts: Map<string, number> | null) => void, fail: () => void) {
  return onSnapshot(data(company, 'zoneAssignmentStats'), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return receive(null);
    receive(new Map(snapshot.docs.map(item => [item.id, item.get('count') as number])));
  }, fail);
}

// Only mounted in My Work Zones. Query small status records in groups within
// the Firestore rule access budget. Fetch geometry only when its version changes.
export function watchMyZones(companyId: string, uid: string, receive: (feed: ZoneFeed) => void) {
  let stops: (() => void)[] = [];
  let generation = 0;
  const cache = new Map<string, { version: string; zone: Zone }>();
  let unsubscribe: () => void;
  let retried = false;
  function clear() {
    generation++;
    stops.forEach(stop => stop());
    stops = [];
  }
  function fail() {
    clear();
    cache.clear();
    receive({ state: 'error', records: [] });
  }
  function reconcile() {
    // Revocation can invalidate a status query before the membership listener
    // delivers the removal. Hide everything and reconfirm the links once.
    if (retried) return fail();
    retried = true;
    clear();
    unsubscribe();
    receive({ state: 'loading', records: [] });
    unsubscribe = subscribe();
  }
  const subscribe = () => watchAssignments({ companyId, side: 'employee', id: uid }, links => {
    clear();
    const current = generation;
    if (!links) {
      return receive({ state: 'offline', records: [] });
    }
    const ids = links.map(link => link.zoneId);
    const allowed = new Set(ids);
    for (const id of cache.keys()) if (!allowed.has(id)) cache.delete(id);
    if (!ids.length) {
      retried = false;
      return receive({ state: 'ready', records: [] });
    }
    receive({ state: 'loading', records: [] });
    const pending = new Set(ids);
    for (let offset = 0; offset < ids.length; offset += 8) {
      const group = ids.slice(offset, offset + 8);
      const source = query(data(companyId, 'zoneSignals'), where(documentId(), 'in', group), limit(8));
      let revision = 0;
      stops.push(onSnapshot(source, { includeMetadataChanges: true }, async snapshot => {
        if (generation !== current) return;
        const request = ++revision;
        group.forEach(id => pending.add(id));
        if (snapshot.metadata.fromCache) return receive({ state: 'offline', records: [] });
        if (snapshot.size !== group.length) return reconcile();
        try {
          const results = await Promise.all(snapshot.docs.map(async signal => {
            const id = signal.id;
            if (signal.get('active') !== true) return;
            const version = stamp(signal.get('updatedAt'));
            const cached = cache.get(id);
            if (cached?.version === version) return cached;
            const record = await getDocFromServer(doc(data(companyId, 'zones'), id));
            const zone = record.exists() && readZone(companyId, id, record.data());
            if (!zone || !zone.active) throw new Error('Zone unavailable.');
            return { version, zone };
          }));
          if (generation !== current || revision !== request) return;
          for (const id of group) { pending.delete(id); cache.delete(id); }
          for (const value of results) if (value) cache.set(value.zone.id, value);
          if (!pending.size) {
            retried = false;
            receive({ state: 'ready', records: [...cache.values()].map(item => item.zone)
              .sort((a, b) => a.name.localeCompare(b.name)) });
          }
        } catch {
          if (generation === current && revision === request) receive({ state: 'error', records: [] });
        }
      }, () => { if (generation === current) reconcile(); }));
    }
  }, fail);
  unsubscribe = subscribe();
  return () => { unsubscribe(); clear(); cache.clear(); };
}
