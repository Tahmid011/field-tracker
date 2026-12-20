import type { Profile } from '../types/account';
import type { Expense, ExpenseFilter } from '../types/expense';
import { attendanceDay } from './attendance';
import { reportBytes } from './attendanceWorkbook';
import { expenseTables, exportable } from './expenseReport';
import { expensePage, type Cursor } from './expenses';
import { reportAccess, saveReport } from './exportAttendance';

export async function exportExpenses(profile: Profile, filter: ExpenseFilter, format: 'xlsx' | 'csv',
  progress: (message: string) => void, cancelled: () => boolean) {
  if (!exportable(filter, attendanceDay())) throw new Error('Choose dates within the last 90 days.');
  const { verifyAdmin, check } = reportAccess(profile, cancelled);
  await verifyAdmin();
  const records: Expense[] = [];
  const seen = new Set<string>();
  let cursor: Cursor;
  do {
    check();
    progress(`Loading submitted expenses… ${records.length} received`);
    const page = await expensePage(profile, filter, cursor, 250);
    for (const row of page.rows) {
      if (seen.has(row.id)) throw new Error('Expenses changed while loading. Retry the report.');
      seen.add(row.id);
      records.push(row);
    }
    cursor = page.next;
  } while (cursor);
  check();
  progress('Preparing expense report…');
  const report = expenseTables(filter, records);
  const bytes = await reportBytes(report.tables, format, check, report.csv);
  return saveReport('Expenses', filter.start, filter.end, format, bytes, progress, check, verifyAdmin);
}
