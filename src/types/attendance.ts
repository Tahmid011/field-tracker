import type { Timestamp } from 'firebase/firestore';

export type AttendanceLocation = { latitude: number; longitude: number; accuracy: number };
export type AttendanceAction = 'check-in' | 'check-out';
export type AttendanceShift = {
  id: string;
  employeeUid: string;
  companyId: string;
  employeeId?: string | null;
  employeeName?: string | null;
  department?: string | null;
  designation?: string | null;
  day: string;
  checkInAt: Timestamp;
  checkOutAt: Timestamp | null;
  workedSeconds: number | null;
};
