import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';
import type { ChatRoom } from '../types/chat';
import type { ChatNotification, FieldNotification } from '../types/notification';
import { chatRoomKey, watchGroups, watchPrivateChats } from './chat';
import { markNoticeRead, type useNotices } from './notices';

type ChatFeed = { items: ChatNotification[]; loading: boolean; error: boolean };
type Entry = {
  current: boolean;
  room: ChatRoom;
  records: ChatNotification[] | null;
  failed: boolean;
  stop: () => void;
};

function notificationItems(profile: Profile, kind: ChatRoom['kind'], roomId: string) {
  return collection(firebase!.db, 'companies', profile.companyId,
    kind === 'private' ? 'privateChats' : 'chatGroups', roomId, 'notificationReaders', profile.uid, 'items');
}

function watchChatNotifications(profile: Profile, receive: (feed: ChatFeed) => void) {
  const rooms: Record<ChatRoom['kind'], ChatRoom[] | null> = {
    group: null, private: profile.role === 'employee' ? null : [],
  };
  const failures = new Set<ChatRoom['kind']>();
  const entries = new Map<string, Entry>();
  let disposed = false;

  function emit() {
    if (disposed) return;
    const current = [...entries.values()];
    receive({
      items: current.flatMap(entry => (entry.records ?? []).map(item => ({
        ...item, detail: entry.room.kind === 'group' ? `Group message · ${entry.room.name}` : 'Private message',
      }))),
      loading: Object.entries(rooms).some(([kind, list]) => list === null && !failures.has(kind as ChatRoom['kind'])) ||
        current.some(entry => !entry.current && !entry.failed),
      error: failures.size > 0 || current.some(entry => entry.failed),
    });
  }

  function reconcile(kind: ChatRoom['kind'], next: ChatRoom[] | null) {
    if (disposed) return;
    rooms[kind] = next;
    const allowed = new Map([...(rooms.group ?? []), ...(rooms.private ?? [])]
      .filter(room => room.kind === 'private' || room.memberUids.includes(profile.uid))
      .map(room => [chatRoomKey(room), room]));
    for (const [key, entry] of entries) {
      if (!allowed.has(key)) {
        entries.delete(key);
        entry.stop();
      }
    }
    for (const [key, room] of allowed) {
      const existing = entries.get(key);
      if (existing) {
        existing.room = room;
        continue;
      }
      const entry: Entry = { room, records: null, current: false, failed: false, stop: () => {} };
      entries.set(key, entry);
      entry.stop = onSnapshot(notificationItems(profile, room.kind, room.id), { includeMetadataChanges: true }, snapshot => {
        if (disposed || entries.get(key) !== entry) return;
        entry.current = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
        if (!entry.current) { emit(); return; }
        entry.records = snapshot.docs.filter(record => record.get('senderUid') !== profile.uid).map(record => ({
          id: record.id, key: `${key}/${record.id}`, kind: room.kind, roomId: room.id,
          title: `Message from ${record.get('senderName')}`, detail: '',
          createdAt: record.get('createdAt'), read: record.get('readAt') !== null,
        }));
        emit();
      }, () => {
        if (disposed || entries.get(key) !== entry) return;
        entry.records = null;
        entry.failed = true;
        emit();
      });
    }
    emit();
  }

  function fail(kind: ChatRoom['kind']) {
    failures.add(kind);
    reconcile(kind, null);
  }

  emit();
  const stopGroups = watchGroups(profile, next => reconcile('group', next), () => fail('group'));
  const stopPrivate = profile.role === 'employee'
    ? watchPrivateChats(profile, next => reconcile('private', next), () => fail('private')) : undefined;
  return () => {
    disposed = true;
    stopGroups();
    stopPrivate?.();
    for (const entry of entries.values()) entry.stop();
  };
}

export function useNotifications(profile: Profile, notices: ReturnType<typeof useNotices>) {
  const [chat, setChat] = useState<ChatFeed>({ items: [], loading: true, error: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => watchChatNotifications(profile, setChat), [profile, attempt]);

  const items: FieldNotification[] = [...chat.items];
  if (notices.records && notices.readIds) {
    for (const notice of notices.records) {
      if (notice.status !== 'published' || !notice.publishedAt || notice.authorUid === profile.uid) continue;
      items.push({ kind: 'notice', id: notice.id, key: `notice/${notice.id}`, title: notice.title,
        detail: 'Company notice', createdAt: notice.publishedAt, read: notices.readIds.has(notice.id) });
    }
  }
  items.sort((left, right) => right.createdAt.toMillis() - left.createdAt.toMillis() || left.key.localeCompare(right.key));
  const unread = items.filter(item => !item.read);
  const loading = chat.loading || (!notices.error && !notices.current);
  return {
    items, unread: unread.length, latestUnread: loading ? undefined : unread[0],
    loading,
    error: chat.error || notices.error,
    retry: () => { setAttempt(value => value + 1); notices.retry(); },
  };
}

export async function markNotificationRead(profile: Profile, item: FieldNotification) {
  if (!firebase || firebase.auth.currentUser?.uid !== profile.uid) throw new Error('Sign in again to view notifications.');
  if (item.kind === 'notice') return markNoticeRead(profile, item.id);
  const ref = doc(notificationItems(profile, item.kind, item.roomId), item.id);
  await runTransaction(firebase.db, async tx => {
    const record = await tx.get(ref);
    if (record.exists() && record.get('readAt') === null) tx.update(ref, { readAt: serverTimestamp() });
  });
}
