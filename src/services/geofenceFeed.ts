import { collection, doc, getDocFromServer, getDocsFromServer, limit, onSnapshot, orderBy, query,
  startAfter, Timestamp, where, type QueryDocumentSnapshot } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';
import { currentStatus, milliseconds, type Incident, type State } from './geofenceMonitoring';

const data = (company: string, name: string) => collection(firebase!.db, 'companies', company, name);

export function watchStates(companyId: string, receive: (states?: Map<string, State>) => void, fail: () => void) {
  const states = new Map<string, State>();
  return onSnapshot(data(companyId, 'geofenceStates'), { includeMetadataChanges: true }, snap => {
    for (const change of snap.docChanges()) {
      const id = change.doc.id, value = change.doc.data() as State;
      if (change.type === 'removed' || value.companyId !== companyId || value.employeeUid !== id) states.delete(id);
      else states.set(id, value);
    }
    receive(!snap.metadata.fromCache && !snap.metadata.hasPendingWrites ? new Map(states) : undefined);
  }, fail);
}

export function watchLatestAttendance(employee: Profile, receive: (label: string) => void) {
  return onSnapshot(query(collection(firebase!.db, 'attendance'), where('companyId', '==', employee.companyId),
    where('employeeUid', '==', employee.uid), orderBy('day', 'desc'), limit(1)),
  { includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return receive('Awaiting confirmation');
    const shift = snap.docs[0]?.data();
    receive(!shift ? 'No record' : shift.checkOutAt ? 'Checked out' : shift.checkInAt ? 'Checked in' : 'Unavailable');
  }, () => receive('Unavailable'));
}

export type HistoryFilter = 'Returned' | 'Monitoring ended' | 'Historical';
export type Page = { items: Incident[]; next?: QueryDocumentSnapshot };
const ended = ['CHECKED_OUT', 'SHARING_ENDED', 'INACTIVE', 'MEMBERSHIP_ENDED', 'SESSION_REVOKED',
  'SESSION_CHANGED', 'ZONES_CHANGED', 'UNASSIGNED'];
export async function incidentPage(company: string, filter: HistoryFilter, cursor?: QueryDocumentSnapshot): Promise<Page> {
  const size = 20;
  const condition = filter === 'Historical' ? where('resolvedAt', '>', Timestamp.fromMillis(0))
    : filter === 'Returned' ? where('resolution', '==', 'RETURNED') : where('resolution', 'in', ended);
  const page = await getDocsFromServer(query(data(company, 'geofenceIncidents'), condition,
    orderBy('resolvedAt', 'desc'), ...(cursor ? [startAfter(cursor)] : []), limit(size + 1)));
  const items = page.docs.slice(0, size).map(d => ({ ...d.data(), id: d.id } as Incident))
    .filter(i => i.companyId === company && i.resolution && Number.isFinite(milliseconds(i.resolvedAt)));
  return { items, next: page.size > size ? page.docs[size - 1] : undefined };
}

export type Banner = { id: string; uid: string; name: string; expires: number };

// Only open incidents are observed globally. The first server snapshot establishes
// a baseline. Validate each new item at display time, including after queue delays.
export function watchBanners(admin: Profile, show: (banner?: Banner) => void) {
  if (!admin.active || admin.role !== 'admin') return () => {};
  const { companyId } = admin;
  const seen = new Set<string>();
  let ready = false, disposed = false;
  let open = new Map<string, string>();
  let queue: string[] = [];
  let current = '', generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clear() {
    generation++;
    clearTimeout(timer);
    current = '';
    show(undefined);
  }
  async function advance() {
    if (disposed || current) return;
    while (queue.length) {
      const id = queue.shift()!;
      const uid = open.get(id);
      if (!uid) continue;
      current = id;
      const request = ++generation;
      try {
        const [stateDoc, user] = await Promise.all([
          getDocFromServer(doc(data(companyId, 'geofenceStates'), uid)),
          getDocFromServer(doc(firebase!.db, 'users', uid)),
        ]);
        if (request !== generation || disposed) return;
        const state = stateDoc.data() as State | undefined;
        const person = user.data();
        const now = Date.now();
        if (open.has(id) && person?.companyId === companyId && person.active === true && person.role === 'employee' &&
            state?.companyId === companyId && state.employeeUid === uid && state.incidentId === id &&
            currentStatus(state, now) === 'OUTSIDE') {
          const expires = Math.min(milliseconds(state.validUntil), milliseconds(state.sampleAt) + 480000, now + 8000);
          show({ id, uid, name: person.displayName, expires });
          timer = setTimeout(() => { clear(); void advance(); }, expires - now);
          return;
        }
      } catch {
        if (request !== generation || disposed) return;
      }
      current = '';
    }
  }
  function reset() {
    ready = false;
    queue = [];
    open.clear();
    clear();
  }
  const stop = onSnapshot(query(data(companyId, 'geofenceIncidents'), where('resolution', '==', null)),
    { includeMetadataChanges: true }, snap => {
      if (disposed) return;
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return reset();
      open = new Map();
      for (const d of snap.docs) {
        const i = d.data();
        if (i.companyId !== companyId || i.resolution !== null || !i.employeeUid) continue;
        open.set(d.id, i.employeeUid);
        if (ready && !seen.has(d.id)) queue.push(d.id);
        seen.add(d.id);
      }
      ready = true;
      if (current && !open.has(current)) clear();
      void advance();
    }, reset);
  return () => {
    disposed = true;
    generation++;
    clearTimeout(timer);
    stop();
    seen.clear();
    open.clear();
    queue = [];
  };
}
