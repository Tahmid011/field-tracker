import { collection, documentId, limit, onSnapshot, orderBy, query, startAfter, where,
  type QueryDocumentSnapshot, type Timestamp } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { Notice } from './returnNotices';
import type { Incident } from './geofenceMonitoring';
import type { TrackingRow } from './trackingRoster';

export type Outcome = Incident & { returnedAt?: Timestamp | null };
export type DeliveryFilter = 'ALL' | Notice['status'];
export type HistoryPage = { items: Notice[]; next?: QueryDocumentSnapshot };
const size = 20;

export function employeeMatches(rows: TrackingRow[], text: string) {
  const term = text.trim().toLowerCase();
  return term ? rows.filter(({ employee }) => employee.displayName.toLowerCase().includes(term) ||
    employee.employeeId?.toLowerCase().includes(term)).slice(0, 8) : [];
}

export function watchNoticePage(company: string, employeeUid: string, status: DeliveryFilter,
  cursor: QueryDocumentSnapshot | undefined, receive: (page?: HistoryPage) => void, fail: () => void) {
  const ref = collection(firebase!.db, 'companies', company, 'returnNotices');
  const page = query(ref, ...(employeeUid ? [where('employeeUid', '==', employeeUid)] : []),
    ...(status === 'ALL' ? [] : [where('status', '==', status)]), orderBy('sentAt', 'desc'),
    ...(cursor ? [startAfter(cursor)] : []), limit(size + 1));
  return onSnapshot(page, { includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return receive();
    const items = snap.docs.slice(0, size).map(d => ({ ...d.data(), id: d.id } as Notice))
      .filter(n => n.companyId === company && !!n.incidentId && !n.incidentId.includes('/') &&
        (!employeeUid || n.employeeUid === employeeUid) && (status === 'ALL' || n.status === status));
    receive({ items, next: snap.size > size ? snap.docs[size - 1] : undefined });
  }, fail);
}

export function watchOutcomes(company: string, ids: string[],
  receive: (outcomes?: Map<string, Outcome>) => void, fail: () => void) {
  const ref = collection(firebase!.db, 'companies', company, 'geofenceIncidents');
  return onSnapshot(query(ref, where(documentId(), 'in', ids)), { includeMetadataChanges: true }, snap => {
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return receive();
    const results = new Map<string, Outcome>();
    for (const doc of snap.docs) {
      const data = doc.data() as Outcome;
      if (data.companyId === company) results.set(doc.id, data);
    }
    receive(results);
  }, fail);
}

export function outcomeLabel(outcome: Outcome | undefined, item: Notice) {
  if (!outcome || outcome.employeeUid !== item.employeeUid || outcome.companyId !== item.companyId) return 'Unavailable';
  if (outcome.resolution === 'RETURNED') return 'Returned';
  return outcome.resolution === null ? 'Open' : 'Monitoring ended';
}
