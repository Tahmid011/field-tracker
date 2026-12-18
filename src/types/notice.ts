import type { Timestamp } from 'firebase/firestore';

export const noticePriorities = { normal: 'Normal', important: 'Important', urgent: 'Urgent' } as const;
export type NoticePriority = keyof typeof noticePriorities;
export type NoticeFields = { title: string; message: string; priority: NoticePriority };
export type Notice = NoticeFields & {
  id: string;
  authorUid: string;
  status: 'draft' | 'published' | 'archived';
  updatedAt: Timestamp;
  publishedAt?: Timestamp;
};
