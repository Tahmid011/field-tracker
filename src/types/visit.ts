import type { Timestamp } from 'firebase/firestore';
import type { AttendanceLocation } from './attendance';

export type VisitFields = { storeName: string; address: string; notes: string };
export type VisitDraft = VisitFields & {
  visitId: string;
  shiftId: string;
  photos: string[];
  photoKeys: string[];
  location?: AttendanceLocation;
  placeName?: string;
};
export type StoreVisit = VisitFields & {
  id: string;
  companyId: string;
  employeeUid: string;
  employeeName: string | null;
  employeeId: string | null;
  department: string | null;
  designation: string | null;
  createdAt: Timestamp;
  location: AttendanceLocation;
  placeName?: string;
  photoTypes: string[];
  photoThumbnails?: boolean[];
  photoFilenames?: string[];
};
