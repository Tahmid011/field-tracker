import type { Expense, ExpenseFilter } from '../types/expense';
import { date, offsetDay, reportDays, timestamp, type ReportCell, type ReportTable } from './attendanceReport';

export function poisha(input: string) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return 0;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}
export function decimal(amount: number) {
  return Math.floor(amount / 100) + '.' + String(amount % 100).padStart(2, '0');
}
export const taka = (amount: number) => '৳' + decimal(amount).replace(/\B(?=(\d{3})+\.)/g, ',');
const money = (amount: number): ReportCell => ({ format: 'bdt', value: amount / 100, text: decimal(amount) });
export const validDay = (day: string, today: string) =>
  /^[1-9]/.test(day) && day <= today && reportDays(day, day).length === 1;
export const exportable = (filter: ExpenseFilter, today: string) =>
  filter.start >= offsetDay(today, -89) && filter.end <= today && !!reportDays(filter.start, filter.end).length;

type Total = { count: number; amount: number };
type EmployeeTotal = Total & { name: string; id: string; department: string };
export function newSummary() {
  return { count: 0, amount: 0, employees: new Map<string, EmployeeTotal>(),
    categories: new Map<string, Total>(), days: new Map<string, Total>() };
}
export type ExpenseSummary = ReturnType<typeof newSummary>;

export function accumulate(summary: ExpenseSummary, row: Expense) {
  const employee = summary.employees.get(row.employeeUid) || { count: 0, amount: 0, name: row.employeeName,
    id: row.employeeId || row.employeeUid, department: row.department };
  const category = summary.categories.get(row.category) || { count: 0, amount: 0 };
  const day = summary.days.get(row.day) || { count: 0, amount: 0 };
  for (const total of [summary, employee, category, day]) {
    total.count++;
    total.amount += row.amountPoisha;
    if (!Number.isSafeInteger(total.amount)) throw new Error('Total too large. Choose a smaller range.');
  }
  summary.employees.set(row.employeeUid, employee);
  summary.categories.set(row.category, category);
  summary.days.set(row.day, day);
}

export function expenseTables(filter: ExpenseFilter, records: Expense[]) {
  const totals = newSummary();
  records.forEach(item => accumulate(totals, item));
  const total = money(totals.amount);
  const byEmployee = Array.from(totals.employees.values()).sort((a, b) => a.name.localeCompare(b.name));
  const byCategory = Array.from(totals.categories.entries()).sort(([a], [b]) => a.localeCompare(b));
  const overall = filter.employeeUid || filter.category ? 'Filtered total' : 'Company total';
  function* details(): Generator<ReportCell[]> {
    for (const item of records) {
      yield [date(item.day), item.employeeName, item.employeeId || item.employeeUid, item.department, item.category,
        item.title, item.description, item.merchant, money(item.amountPoisha), timestamp(item.createdAt),
        timestamp(item.updatedAt), item.id];
    }
  }
  function* csv(): Generator<ReportCell[]> {
    yield* details();
    for (const person of byEmployee) {
      yield ['Employee total', person.name, person.id, person.department, '', '', '', '', money(person.amount), '', '', ''];
    }
    for (const [name, category] of byCategory) {
      yield ['Category total', '', '', '', name, '', '', '', money(category.amount), '', '', ''];
    }
  }
  const detail: ReportTable = {
    title: 'Expense Details',
    headings: ['Expense date', 'Employee name', 'Employee ID', 'Department', 'Category', 'Expense title', 'Description',
      'Merchant/vendor', 'Amount (BDT)', 'Submitted (Dhaka)', 'Last updated (Dhaka)', 'Expense reference ID'],
    widths: [17, 28, 21, 23, 20, 34, 55, 26, 21, 25, 25, 29],
    rows: details(), total: [overall, '', '', '', '', '', '', '', total, '', '', ''],
  };
  const tables: ReportTable[] = [
    { title: 'Report Overview', headings: ['Submitted expenses', 'Value'], widths: [34, 54], rows: [
      ['From', date(filter.start)], ['Through', date(filter.end)], ['Time zone', 'Asia/Dhaka'],
      ['Employee', filter.employeeUid ? byEmployee[0]?.id || filter.employeeUid : 'All employees'],
      ['Category', filter.category || 'All categories'], ['Submitted entries', totals.count],
      [overall + ' (BDT)', total], ['Status', 'Submitted only. Approval and payment are not tracked.'],
    ] },
    { title: 'Employee Summary', headings: ['Employee name', 'Employee ID', 'Department', 'Entries', 'Amount (BDT)'],
      widths: [30, 22, 26, 14, 22], rows: byEmployee.map(p => [p.name, p.id, p.department, p.count, money(p.amount)]),
      total: [overall, '', '', totals.count, total] },
    { title: 'Category Summary', headings: ['Category', 'Entries', 'Amount (BDT)'], widths: [28, 14, 22],
      rows: byCategory.map(([name, c]) => [name, c.count, money(c.amount)]), total: [overall, totals.count, total] },
    detail,
  ];
  return { tables, csv: { ...detail, rows: csv() } };
}
