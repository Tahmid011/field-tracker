import type { Timestamp } from 'firebase/firestore';

type NotificationFields = {
  id: string;
  key: string;
  title: string;
  detail: string;
  createdAt: Timestamp;
  read: boolean;
};

export type ChatNotification = NotificationFields & {
  kind: 'private' | 'group';
  roomId: string;
};

export type FieldNotification = ChatNotification | (NotificationFields & { kind: 'notice' });
