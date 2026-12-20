import { Directory } from 'expo-file-system';
import { collection, doc, documentId, getDocFromServer, getDocsFromServer, limit, query, startAfter, where,
  type QueryConstraint, type QueryDocumentSnapshot } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { Profile } from '../types/account';
import type { AttendanceShift } from '../types/attendance';
import { requireTransferProfile } from './transfers';
import { attendanceTables, reportDays } from './attendanceReport';
import { reportBytes } from './attendanceWorkbook';

const mime = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const accessError = 'Active Company Admin access is required. Refresh your session and try again.';
const pageSize = 250;

export function reportAccess(profile: Profile, cancelled: () => boolean) {
  const check = () => {
    if (cancelled() || profile.role !== 'admin' || !profile.active || !profile.companyId) throw new Error(accessError);
    requireTransferProfile(profile);
  };
  check();
  const db = firebase!.db;
  async function verifyAdmin() {
    check();
    const admin = await getDocFromServer(doc(db, 'users', profile.uid));
    check();
    if (admin.get('active') !== true || admin.get('role') !== 'admin' || admin.get('companyId') !== profile.companyId) {
      throw new Error(accessError);
    }
  }
  return { check, verifyAdmin, db };
}

export async function exportAttendance(profile: Profile, start: string, end: string, employeeUid: string,
  format: keyof typeof mime, progress: (message: string) => void, cancelled: () => boolean) {
  const days = reportDays(start, end);
  if (!days.length) throw new Error('Choose 1–90 calendar days, including both dates.');
  const { check, verifyAdmin, db } = reportAccess(profile, cancelled);
  async function pages(path: 'attendance' | 'users', filters: QueryConstraint[], visit: (row: QueryDocumentSnapshot) => void) {
    let last: QueryDocumentSnapshot | undefined;
    while (true) {
      check();
      const page = await getDocsFromServer(query(collection(db, path), where('companyId', '==', profile.companyId),
        ...filters, ...(last ? [startAfter(last)] : []), limit(pageSize)));
      check();
      for (const row of page.docs) {
        if (row.get('companyId') !== profile.companyId) throw new Error(accessError);
        visit(row);
      }
      if (page.size < pageSize) break;
      last = page.docs[page.size - 1];
    }
  }

  progress('Checking admin access…');
  await verifyAdmin();
  const roster: Profile[] = [];
  const shifts: AttendanceShift[] = [];
  await pages('users', [where('role', '==', 'employee'), ...(employeeUid ? [where(documentId(), '==', employeeUid)] : [])], row => {
    if (row.get('role') !== 'employee' || (employeeUid && row.id !== employeeUid)) throw new Error(accessError);
    roster.push({ ...row.data(), uid: row.id } as Profile);
  });
  if (employeeUid && !roster.length) throw new Error('This employee is no longer on the company roster. Refresh attendance.');
  // Firestore accepts at most 30 alternatives per IN query. Snapshot cursors
  // use document order, including when many shifts have the same date.
  for (let i = 0; i < days.length; i += 30) {
    const batch = days.slice(i, i + 30);
    progress(`Loading attendance through ${batch[batch.length - 1]}…`);
    await pages('attendance', [where('day', 'in', batch), ...(employeeUid ? [where('employeeUid', '==', employeeUid)] : [])], row => {
      const shift = row.data() as AttendanceShift;
      if (!batch.includes(shift.day) || !shift.employeeUid || (employeeUid && shift.employeeUid !== employeeUid)) throw new Error(accessError);
      shifts.push(shift);
    });
  }
  progress('Preparing attendance report…');
  const bytes = await reportBytes(attendanceTables(days, roster, shifts), format, check);
  return saveReport('Attendance', start, end, format, bytes, progress, check, verifyAdmin);
}

export async function saveReport(kind: 'Attendance' | 'Expenses', start: string, end: string, format: keyof typeof mime,
  bytes: Uint8Array, progress: (message: string) => void, check: () => void, verifyAdmin: () => Promise<void>) {
  check();
  progress('Choose a private folder for your report.');
  let folder: Directory;
  try { folder = await Directory.pickDirectoryAsync(); }
  catch (error) {
    if (/cancel/i.test((error as Error).message)) return null;
    throw new Error('Could not open the folder picker. Choose a writable Android folder and retry.');
  }
  // The picker can stay open across suspension, logout or a change of account.
  await verifyAdmin();
  progress('Saving report…');
  const name = `FieldTrack-${kind}-${start}-to-${end}-${Date.now()}.${format}`;
  try {
    const file = folder.createFile(name, mime[format]);
    try {
      await file.write(bytes);
      check();
    } catch (error) {
      try { file.delete(); } catch { /* Only remove this incomplete export. */ }
      throw error;
    }
  } catch {
    throw new Error('Report could not be saved. Check your session, folder permissions and free space, then retry.');
  }
  return name;
}

export function exportError(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if (code === 'unauthenticated' || code === 'permission-denied') return accessError;
  if (code === 'failed-precondition') return 'Report query unavailable. Ask your administrator to check Firestore indexes.';
  if (code) return 'Could not load the full report. Check your connection and retry.';
  return message || 'Could not create the report. Reconnect and try again.';
}
