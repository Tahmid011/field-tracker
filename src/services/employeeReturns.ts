import { useEffect, useRef, useState } from 'react';
import { collection, getDocsFromServer, limit, onSnapshot, orderBy, query, startAfter, where,
  type QueryDocumentSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';
import type { Notice } from './returnNotices';
import { milliseconds } from './geofenceMonitoring';

type Action = 'read' | 'acknowledge';
type Receipt = { noticeId: string; status: 'READ' | 'ACKNOWLEDGED'; senderName?: string };
type Session = {
  seen?: Set<string>;
  pending: Map<string, Action>;
  requests: Map<string, Promise<Receipt>>;
};

// AuthGate can unmount the entire application during an outage. Keep IDs and
// explicit receipt intents in memory for the same Auth user, never message text.
const sessions = new WeakMap<object, Map<string, Session>>();
function sessionFor(profile: Profile) {
  const user = firebase?.auth.currentUser;
  if (!user || user.uid !== profile.uid || !profile.active || profile.role !== 'employee') return;
  const companies = sessions.get(user) ?? new Map<string, Session>();
  sessions.set(user, companies);
  if (!companies.has(profile.companyId)) companies.set(profile.companyId, { pending: new Map(), requests: new Map() });
  return companies.get(profile.companyId)!;
}

function source(profile: Profile) {
  return query(collection(firebase!.db, 'companies', profile.companyId, 'returnNotices'),
    where('employeeUid', '==', profile.uid));
}

function records(profile: Profile, docs: QueryDocumentSnapshot[]) {
  return docs.flatMap(doc => {
    const item = doc.data() as Notice;
    const belongs = item.kind === 'INITIAL' ? item.incidentId === doc.id :
      item.kind === 'REMINDER' && Number.isSafeInteger(item.sequence) && item.sequence > 0 &&
      doc.id === item.incidentId + '~' + item.sequence;
    return belongs && item.companyId === profile.companyId && item.employeeUid === profile.uid &&
      typeof item.message === 'string' && Number.isFinite(milliseconds(item.sentAt))
      ? [{ ...item, id: doc.id }] : [];
  });
}

export async function previousReturns(profile: Profile, cursor?: QueryDocumentSnapshot) {
  const session = sessionFor(profile);
  if (!session) throw new Error('Employee access required.');
  const page = await getDocsFromServer(query(source(profile), where('status', 'in', ['READ', 'ACKNOWLEDGED']),
    orderBy('sentAt', 'desc'), ...(cursor ? [startAfter(cursor)] : []), limit(21)));
  if (sessionFor(profile) !== session) throw new Error('Session changed.');
  return { items: records(profile, page.docs.slice(0, 20)).filter(n => n.status === 'READ' || n.status === 'ACKNOWLEDGED'),
    next: page.size > 20 ? page.docs[19] : undefined };
}

type Feed = { unread: Notice[]; current: boolean; failed?: boolean; banner?: Notice };
const empty: Feed = { unread: [], current: false };

export function watchUnread(profile: Profile, receive: (feed: Feed) => void) {
  const session = sessionFor(profile);
  if (!session) return () => {};
  let disposed = false;
  const stop = onSnapshot(query(source(profile), where('status', '==', 'SENT')),
    { includeMetadataChanges: true }, snapshot => {
      if (disposed || sessionFor(profile) !== session) return;
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return receive(empty);
      const unread = records(profile, snapshot.docs).filter(n => n.status === 'SENT')
        .sort((a, b) => milliseconds(b.sentAt) - milliseconds(a.sentAt));
      // Establish a baseline at login. Coalesce a burst into one banner.
      const seen = session.seen;
      const banner = seen && unread.find(n => !seen.has(n.id));
      session.seen ??= new Set<string>();
      for (const item of unread) session.seen.add(item.id);
      receive({ current: true, unread, banner });
    }, () => { if (!disposed) receive({ ...empty, failed: true }); });
  return () => { disposed = true; stop(); };
}

async function deliver(companyId: string, noticeId: string, action: Action) {
  const name = action === 'read' ? 'markReturnNoticeRead' : 'acknowledgeReturnNotice';
  const call = httpsCallable<{ companyId: string; noticeId: string }, Receipt>(firebase!.functions, name);
  const { data } = await call({ companyId, noticeId });
  if (data.noticeId !== noticeId || !(data.status === 'ACKNOWLEDGED' || action === 'read' && data.status === 'READ')) {
    throw new Error('Unconfirmed receipt.');
  }
  return data;
}

type Progress = { status?: Receipt['status']; senderName?: string; busy?: boolean; failed?: boolean };

export function useEmployeeReturns(profile: Profile, foreground: boolean) {
  const [feed, setFeed] = useState<Feed>(empty);
  const [banner, setBanner] = useState<Notice>();
  const [attempt, setAttempt] = useState(0);
  const [receipts, update] = useState(new Map<string, Progress>());
  const pump = useRef<() => void>(() => {});
  const { uid, companyId, role, active } = profile;

  useEffect(() => {
    setFeed(empty);
    setBanner(undefined);
    if (!foreground || role !== 'employee' || !active) return;
    return watchUnread(profile, next => {
      setFeed(next);
      setBanner(old => next.banner ?? next.unread.find(n => n.id === old?.id));
    });
  }, [uid, companyId, role, active, foreground, attempt]);

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(undefined), 8000);
    return () => clearTimeout(timer);
  }, [banner?.id]);

  useEffect(() => {
    const session = sessionFor(profile);
    if (!session || !foreground || !feed.current) return;
    let disposed = false;
    const running = new Set<string>();
    function progress(id: string, patch: Progress) {
      update(previous => new Map(previous).set(id, { ...previous.get(id), ...patch }));
    }
    pump.current = () => {
      for (const [id, action] of session.pending) {
        if (running.has(id) || sessionFor(profile) !== session) continue;
        running.add(id);
        progress(id, { busy: true, failed: false });
        const task = session.requests.get(id) ?? deliver(companyId, id, action);
        session.requests.set(id, task);
        task.then(result => {
          if (disposed) return;
          if (session.pending.get(id) === action) session.pending.delete(id);
          progress(id, { ...result, busy: false });
        }, () => {
          if (!disposed) progress(id, { busy: false, failed: true });
        }).finally(() => {
          if (session.requests.get(id) === task) session.requests.delete(id);
          running.delete(id);
        });
      }
    };
    pump.current();
    return () => { disposed = true; pump.current = () => {}; };
  }, [uid, companyId, role, active, foreground, feed.current, attempt]);

  function request(item: Notice, action: Action) {
    const session = sessionFor(profile);
    if (!session || item.companyId !== companyId || item.employeeUid !== uid) return;
    const id = item.id;
    const status = receipts.get(id)?.status ?? item.status;
    if (action === 'acknowledge' && status !== 'READ') return;
    if (action === 'read' && session.pending.get(id) === 'acknowledge') return;
    session.pending.set(id, action);
    pump.current();
  }
  return { ...feed, banner, receipts, request, dismiss: () => setBanner(undefined),
    retry: () => setAttempt(n => n + 1), retryReceipts: () => pump.current() };
}

export type EmployeeReturns = ReturnType<typeof useEmployeeReturns>;
