import type { Timestamp } from 'firebase/firestore';

export type Coworker = { uid: string; displayName: string; employeeId: string | null };
export type GroupRole = 'companyAdmin' | 'groupAdmin' | 'member';
export type GroupFields = { name: string; description: string };
export type PrivateChat = { kind: 'private'; id: string; participants: string[]; createdAt: Timestamp };
export type ChatGroup = GroupFields & {
  kind: 'group';
  id: string;
  roles: Record<string, GroupRole>;
  memberUids: string[];
  ownerUid: string;
  createdAt: Timestamp;
  archivedAt: Timestamp | null;
};
export type ChatRoom = PrivateChat | ChatGroup;
export type ChatAttachment = { kind: 'photo' | 'voice'; contentType: string; size: number; durationMs?: number };
export type LocalChatAttachment = { kind: ChatAttachment['kind']; uri: string; durationMs?: number };
export type ChatMessage = {
  id: string;
  senderUid: string;
  senderName: string;
  text: string;
  sequence: number;
  createdAt: Timestamp;
  removedAt: Timestamp | null;
  attachment?: ChatAttachment;
};
export type ChatReceipt = { received: number; readThrough?: number; lastReceivedSequence: number };
export type PendingChatMessage = { id: string; text: string; attachment?: LocalChatAttachment };
