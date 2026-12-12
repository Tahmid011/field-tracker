import { collection, doc, onSnapshot, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';
import type { Notice, NoticeFields } from '../types/notice';

const notices = (companyId: string) => collection(firebase!.db, 'companies', companyId, 'notices');
const receipts = (companyId: string, uid: string) => collection(firebase!.db, 'companies', companyId, 'noticeReaders', uid, 'reads');

export const noticeLimits = { title: 120, message: 4000 };

export function useNotices(profile: Profile, visible: boolean) {
  const [records, setRecords] = useState<Notice[] | null>(null);
  const [readIds, setReadIds] = useState<ReadonlySet<string> | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { companyId, role, uid } = profile;
  const enabled = role === 'employee' || visible;

  useEffect(() => {
    if (!enabled) return;
    setError(false);
    const source = notices(companyId);
    const scoped = role === 'employee' ? query(source, where('status', '==', 'published')) : source;
    const stopNotices = onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) return;
      const next = snapshot.docs.map(record => ({ ...record.data(), id: record.id } as Notice));
      next.sort((left, right) => {
        const date = (notice: Notice) => (notice.publishedAt ?? notice.updatedAt).toMillis();
        return date(right) - date(left);
      });
      setRecords(next);
    }, () => { setRecords(null); setError(true); });
    const stopReceipts = role === 'employee' ? onSnapshot(receipts(companyId, uid), { includeMetadataChanges: true }, snapshot => {
      if (!snapshot.metadata.fromCache) setReadIds(new Set(snapshot.docs.map(record => record.id)));
    }, () => { setReadIds(null); setError(true); }) : undefined;
    return () => { stopNotices(); stopReceipts?.(); };
  }, [companyId, role, uid, enabled, attempt]);

  const unread = records && readIds && records.reduce((count, notice) => count + Number(!readIds.has(notice.id)), 0);
  return { records, readIds, unread, error, retry: () => setAttempt(value => value + 1) };
}

export async function saveNotice(profile: Profile, fields: NoticeFields, id?: string) {
  const title = fields.title.trim();
  const message = fields.message.trim();
  if (!title || !message) throw new Error('Enter a title and message.');
  if (title.length > noticeLimits.title || message.length > noticeLimits.message) {
    throw new Error('Use up to 120 characters for the title and 4,000 for the message.');
  }
  const source = notices(profile.companyId);
  const record = id ? doc(source, id) : doc(source);
  const change = { title, message, priority: fields.priority, updatedAt: serverTimestamp() };
  await runTransaction(firebase!.db, async transaction => {
    if (id) transaction.update(record, change);
    else transaction.set(record, {
      ...change, status: 'draft', authorUid: profile.uid, createdAt: serverTimestamp(),
    });
  });
}

export async function changeNoticeStatus(profile: Profile, id: string, status: 'published' | 'archived') {
  const record = doc(notices(profile.companyId), id);
  await runTransaction(firebase!.db, async transaction => {
    const current = await transaction.get(record);
    if (current.get('status') === status) return;
    transaction.update(record, {
      status, updatedAt: serverTimestamp(),
      [status === 'published' ? 'publishedAt' : 'archivedAt']: serverTimestamp(),
    });
  });
}

export async function markNoticeRead(profile: Profile, id: string) {
  const receipt = doc(receipts(profile.companyId, profile.uid), id);
  await runTransaction(firebase!.db, async transaction => {
    if (!(await transaction.get(receipt)).exists()) transaction.set(receipt, { readAt: serverTimestamp() });
  });
}
