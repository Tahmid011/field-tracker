import { useEffect, useState } from 'react';
import { collection, documentId, onSnapshot, query, where, type Timestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../config/firebase';
import { currentStatus, milliseconds } from './geofenceMonitoring';
import type { TrackingRow } from './trackingRoster';

export type Notice = {
  id: string; companyId: string; employeeUid: string; incidentId: string; kind: 'INITIAL' | 'REMINDER';
  sequence: number; lastReminderSequence?: number; lastReminderAt?: Timestamp;
  message: string; senderName?: string; sentBy: string; employeeName?: string; employeeId?: string;
  status: 'SENT' | 'READ' | 'ACKNOWLEDGED';
  sentAt: Timestamp; readAt: Timestamp | null; acknowledgedAt: Timestamp | null;
};

export function canSendNotice(row: TrackingRow, now: number) {
  const { employee, zone, point } = row;
  const state = zone?.state;
  // The roster already reconciles GPS, sharing session and state snapshots.
  // Recheck the deadline at tap time, even between dashboard timer ticks.
  return employee.active && employee.role === 'employee' && !row.stopped && row.status === 'Live' &&
    zone?.status === 'OUTSIDE' && state?.companyId === employee.companyId && state.employeeUid === employee.uid &&
    point?.companyId === employee.companyId && point.employeeUid === employee.uid &&
    milliseconds(point.expiresAt) > now && currentStatus(state, now) === 'OUTSIDE';
}

type Request = { companyId: string; incidentId: string; message: string };
export async function sendReturnNotice(request: Request) {
  const send = httpsCallable<Request, { noticeId: string; status: 'SENT' }>(firebase!.functions, 'sendReturnNotice');
  await send(request);
}

export async function sendReturnReminder(companyId: string, incidentId: string, sequence: number) {
  const send = httpsCallable(firebase!.functions, 'sendReturnReminder');
  await send({ companyId, incidentId, sequence });
}

type Snapshot = { scope: string; records?: Map<string, Notice>; failed?: boolean };

// One query for a single employee or the visible active page (at most 20 IDs).
// Keep the subscription stable through timer ticks and changes in sort order.
export function useReturnNotices(companyId: string, ids: string[]) {
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const keys = JSON.stringify([...new Set(ids)].sort());
  const scope = JSON.stringify([companyId, keys, attempt]);
  useEffect(() => {
    setSnapshot(undefined);
    if (keys === '[]') return;
    const notices = collection(firebase!.db, 'companies', companyId, 'returnNotices');
    const request = query(notices, where(documentId(), 'in', JSON.parse(keys)));
    return onSnapshot(request, { includeMetadataChanges: true }, snap => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return setSnapshot(undefined);
      const records = new Map<string, Notice>();
      for (const doc of snap.docs) records.set(doc.id, { ...doc.data(), id: doc.id } as Notice);
      setSnapshot({ scope, records });
    }, () => setSnapshot({ scope, failed: true }));
  }, [companyId, keys, scope]);
  const current = snapshot?.scope === scope ? snapshot : undefined;
  return { companyId, records: current?.records, failed: current?.failed, retry: () => setAttempt(n => n + 1) };
}

export type NoticeFeed = ReturnType<typeof useReturnNotices>;
