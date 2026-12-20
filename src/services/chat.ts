import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection, doc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { requireTransferProfile, singleTransfer, waitForTransfer } from './transfers';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId, isEmulator } from '../config/firebase';
import { encodeChatAttachment, persistChatAttachment, removeLocalChatFile, upgradePendingPhoto, uploadChatMedia } from './chatMedia';
import type { Profile } from '../types/account';
import type {
  ChatGroup, ChatMessage, ChatReceipt, ChatRoom, Coworker, GroupFields, GroupRole, LocalChatAttachment, PendingChatMessage, PrivateChat,
} from '../types/chat';

export const chatLimits = { message: 2000, name: 80, description: 500, groupMembers: 40 };
export const chatPageSize = 25;
export const chatRoomKey = (room: ChatRoom) => `${room.kind}-${room.id}`;
export const unreadMessages = (receipt?: ChatReceipt) => receipt ? receipt.received - (receipt.readThrough ?? 0) : 0;

const groups = (profile: Profile) => collection(firebase!.db, 'companies', profile.companyId, 'chatGroups');
const privateChats = (profile: Profile) => collection(firebase!.db, 'companies', profile.companyId, 'privateChats');
const messages = (profile: Profile, room: ChatRoom) =>
  collection(room.kind === 'group' ? doc(groups(profile), room.id) : doc(privateChats(profile), room.id), 'messages');
const receipts = (profile: Profile) => collection(firebase!.db, 'companies', profile.companyId, 'chatReaders', profile.uid, 'rooms');

function client(profile: Profile) {
  if (!firebase || firebase.auth.currentUser?.uid !== profile.uid) throw new Error('Sign in again to use chat.');
  return firebase;
}

async function callChat<T>(profile: Profile, payload: object) {
  const { data } = await httpsCallable<object, T>(client(profile).functions, 'chat', { timeout: isEmulator ? 180_000 : 60_000 })(payload);
  return data;
}

export async function loadCoworkers(profile: Profile) {
  return (await callChat<{ coworkers: Coworker[] }>(profile, { action: 'directory' })).coworkers
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
}

export function openPrivateChat(profile: Profile, peerUid: string) {
  return callChat<{ id: string }>(profile, { action: 'openPrivate', peerUid });
}

export function watchGroups(profile: Profile, receive: (rooms: ChatGroup[]) => void, fail: () => void) {
  const source = groups(profile);
  const scoped = profile.role === 'admin' ? source : query(source, where('memberUids', 'array-contains', profile.uid));
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id, kind: 'group' } as ChatGroup)));
  }, fail);
}

export function watchPrivateChats(profile: Profile, receive: (rooms: PrivateChat[]) => void, fail: () => void) {
  const scoped = query(privateChats(profile), where('participants', 'array-contains', profile.uid));
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id, kind: 'private' } as PrivateChat)));
  }, fail);
}

export function watchChatReceipts(profile: Profile, receive: (records: Record<string, ChatReceipt>) => void, fail: () => void) {
  return onSnapshot(receipts(profile), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) receive(Object.fromEntries(snapshot.docs.map(record => [record.id, record.data() as ChatReceipt])));
  }, fail);
}

export function watchMessages(profile: Profile, room: ChatRoom, count: number,
  receive: (records: ChatMessage[], current: boolean) => void, fail: () => void) {
  const page = query(messages(profile, room), orderBy('sequence', 'desc'), limit(count));
  return onSnapshot(page, { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.map(record => ({ ...record.data({ serverTimestamps: 'estimate' }), id: record.id } as ChatMessage)),
      !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites);
  }, fail);
}

export async function markChatRead(profile: Profile, room: ChatRoom, received: number) {
  const receipt = doc(receipts(profile), chatRoomKey(room));
  await runTransaction(client(profile).db, async tx => {
    const snapshot = await tx.get(receipt);
    if (snapshot.exists() && (snapshot.get('readThrough') ?? 0) < received) tx.update(receipt, { readThrough: received });
  });
}

export function confirmPrivateReads(profile: Profile, room: PrivateChat, receipt: ChatReceipt) {
  return callChat<{ saved: boolean }>(profile, {
    action: 'readPrivate', kind: room.kind, roomId: room.id, received: receipt.received, sequence: receipt.lastReceivedSequence,
  });
}

export function watchPrivateReadPositions(profile: Profile, room: PrivateChat, receive: (positions: Record<string, number>) => void) {
  return onSnapshot(collection(doc(privateChats(profile), room.id), 'readReceipts'), { includeMetadataChanges: true },
    snapshot => {
      if (!snapshot.metadata.fromCache) receive(Object.fromEntries(snapshot.docs.map(record => [record.id, record.get('throughSequence')])));
    }, () => receive({}));
}

export function fetchChatAttachment(profile: Profile, room: ChatRoom, messageId: string) {
  return callChat<{ data: string; contentType: string }>(profile, { action: 'attachment', kind: room.kind, roomId: room.id, messageId });
}

export async function saveGroup(profile: Profile, fields: GroupFields, id?: string) {
  const name = fields.name.trim();
  const description = fields.description.trim();
  if (!name || name.length > chatLimits.name || description.length > chatLimits.description) {
    throw new Error('Enter a group name up to 80 characters and a description up to 500 characters.');
  }
  const record = id ? doc(groups(profile), id) : doc(groups(profile));
  const settings = { name, description, updatedAt: serverTimestamp() };
  await runTransaction(client(profile).db, async tx => {
    if (id) tx.update(record, settings);
    else tx.set(record, {
      ...settings, ownerUid: profile.uid, roles: { [profile.uid]: 'companyAdmin' }, memberUids: [profile.uid],
      createdAt: serverTimestamp(), archivedAt: null, memberChangeUid: null,
    });
  });
  return record.id;
}

export async function changeGroupMember(profile: Profile, id: string, uid: string, expected: GroupRole | null, next: GroupRole | null) {
  const ref = doc(groups(profile), id);
  await runTransaction(client(profile).db, async tx => {
    const record = await tx.get(ref);
    if (!record.exists()) throw new Error('This group is unavailable.');
    const roles = { ...record.get('roles') } as Record<string, GroupRole>;
    const role = Object.hasOwn(roles, uid) ? roles[uid] : null;
    if (role === next) return;
    if (role !== expected) throw new Error('Membership changed. Check the current member list and try again.');
    if (!next) delete roles[uid];
    const updated = next ? { ...roles, [uid]: next } : roles;
    tx.update(ref, { roles: updated, memberUids: Object.keys(updated), memberChangeUid: uid, updatedAt: serverTimestamp() });
  });
}

export async function archiveGroup(profile: Profile, id: string) {
  const ref = doc(groups(profile), id);
  await runTransaction(client(profile).db, async tx => {
    if ((await tx.get(ref)).get('archivedAt') === null) {
      tx.update(ref, { archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
  });
}

export async function removeGroupMessage(profile: Profile, room: ChatGroup, id: string) {
  const ref = doc(messages(profile, room), id);
  await runTransaction(client(profile).db, async tx => {
    if ((await tx.get(ref)).get('removedAt') === null) tx.update(ref, { text: '', removedAt: serverTimestamp() });
  });
}

function outboxKey(profile: Profile, room: ChatRoom) {
  return `@fieldtrack/chat/${JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost, profile.companyId, profile.uid, chatRoomKey(room)])}`;
}

const outboxWrites = new Map<string, Promise<unknown>>();

function changeOutbox<T>(key: string, modify: () => Promise<T>): Promise<T> {
  const prior = outboxWrites.get(key) ?? Promise.resolve();
  const next = prior.catch(() => {}).then(modify);
  outboxWrites.set(key, next);
  return next.finally(() => {
    if (outboxWrites.get(key) === next) outboxWrites.delete(key);
  });
}

async function readOutbox(key: string): Promise<PendingChatMessage | null> {
  const saved = await AsyncStorage.getItem(key);
  return saved ? JSON.parse(saved) as PendingChatMessage : null;
}

export async function loadPendingMessage(profile: Profile, room: ChatRoom) {
  const key = outboxKey(profile, room);
  await waitForTransfer(key);
  return changeOutbox(key, async () => {
    const pending = await readOutbox(key);
    const file = pending?.attachment;
    if (!pending || file?.kind !== 'photo' || !file.uri.endsWith('.img')) return pending;
    // Keep the original outbox accessible for recovery or explicit discard.
    const uri = await upgradePendingPhoto(file.uri, pending.id).catch(() => null);
    if (!uri) return pending;
    const updated = { ...pending, attachment: { ...file, uri } };
    try {
      await AsyncStorage.setItem(key, JSON.stringify(updated));
    } catch (error) {
      removeLocalChatFile(uri);
      throw error;
    }
    removeLocalChatFile(file.uri);
    return updated;
  });
}

export async function queueChatMessage(profile: Profile, room: ChatRoom, input: string, attachment?: LocalChatAttachment) {
  const text = input.trim();
  if ((!text && !attachment) || text.length > chatLimits.message) throw new Error('Enter a message of up to 2,000 characters or attach a file.');
  const key = outboxKey(profile, room);
  return changeOutbox(key, async () => {
    const saved = await readOutbox(key);
    if (saved) return saved;
    const id = doc(messages(profile, room)).id;
    const pending: PendingChatMessage = { id, text, ...(attachment && { attachment: await persistChatAttachment(attachment, id) }) };
    try {
      await AsyncStorage.setItem(key, JSON.stringify(pending));
    } catch (error) {
      if (pending.attachment) removeLocalChatFile(pending.attachment.uri);
      throw error;
    }
    return pending;
  });
}

export function discardPendingMessage(profile: Profile, room: ChatRoom, id: string) {
  const key = outboxKey(profile, room);
  return changeOutbox(key, async () => {
    const pending = await readOutbox(key);
    if (pending?.id !== id) return;
    await AsyncStorage.removeItem(key);
    if (pending.attachment) removeLocalChatFile(pending.attachment.uri);
  });
}

export function sendChatMessage(profile: Profile, room: ChatRoom, pending: PendingChatMessage, progress: (value: number) => void) {
  const key = outboxKey(profile, room);
  return singleTransfer(key, async () => {
    const saved = await changeOutbox(key, () => readOutbox(key));
    if (!saved || saved.id !== pending.id) throw new Error('The outbox changed. Reopen this conversation.');
    requireTransferProfile(profile);
    const payload = { action: 'send', kind: room.kind, roomId: room.id, messageId: saved.id, text: saved.text };
    const attachment = saved.attachment && { kind: saved.attachment.kind, data: await encodeChatAttachment(saved.attachment) };
    requireTransferProfile(profile);
    const result = attachment ? await uploadChatMedia(profile.uid, { ...payload, attachment }, progress, () => requireTransferProfile(profile))
      : await callChat<{ id: string }>(profile, payload);
    if (!result.id) throw new Error('The server did not confirm this message. Retry it from this conversation.');
    await discardPendingMessage(profile, room, saved.id);
  });
}
