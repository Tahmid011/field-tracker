import type { Profile } from '../types/account';
import type { Expense, ExpenseFilter } from '../types/expense';
import { attendanceDay } from './attendance';
import { reportBytes } from './attendanceWorkbook';
import { expenseTables, exportable } from './expenseReport';
import { scanExpenses } from './expenses';
import { reportAccess, saveReport } from './exportAttendance';

export async function exportExpenses(profile: Profile, filter: ExpenseFilter, format: 'xlsx' | 'csv',
  progress: (message: string) => void, cancelled: () => boolean) {
  if (!exportable(filter, attendanceDay())) throw new Error('Choose dates within the last 90 days.');
  const { verifyAdmin, check } = reportAccess(profile, cancelled);
  await verifyAdmin();
  const records: Expense[] = [];
  await scanExpenses(profile, filter, row => records.push(row), check,
    received => progress(`Loading submitted expenses… ${received} received`));
  check();
  progress('Preparing expense report…');
  const report = expenseTables(filter, records);
  const bytes = await reportBytes(report.tables, format, check, report.csv, 'expenses');
  return saveReport('Expenses', filter.start, filter.end, format, bytes, progress, check, verifyAdmin);
}
