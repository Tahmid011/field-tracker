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
    id: row.employeeId || row.employeeUid, department: row.department || '' };
  if (employee.department !== (row.department || '')) employee.department = 'Multiple departments';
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

export function departmentLabel(value?: string) {
  return value === undefined ? 'All departments' : value || 'Unspecified';
}

// Build each row only while writing that sheet. All sheets use the same latest records.
type Column = [heading: string, width: number, read: (item: Expense) => ReportCell];
const common: Column[] = [
  ['Expense date', 18, r => date(r.day)], ['Employee name', 29, r => r.employeeName],
  ['Employee ID', 22, r => r.employeeId || r.employeeUid], ['Department', 23, r => r.department || ''],
  ['Category', 22, r => r.category], ['Expense title', 36, r => r.title],
  ['Description', 52, r => r.description], ['Merchant/vendor', 26, r => r.merchant || ''],
  ['Amount (BDT)', 24, r => money(r.amountPoisha)],
];
const transport: Column[] = [
  ['From', 26, r => r.details?.kind === 'Transportation' ? r.details.from : ''],
  ['To', 26, r => r.details?.kind === 'Transportation' ? r.details.to : ''],
  ['Transport type', 22, r => r.details?.kind === 'Transportation' ? r.details.transportType : ''],
];
const stay: Column[] = [
  ['Hotel or accommodation', 34, r => r.details?.kind === 'Accommodation' ? r.title : ''],
  ['Location', 30, r => r.details?.kind === 'Accommodation' ? r.details.location : ''],
  ['Check-in', 17, r => r.details?.kind === 'Accommodation' ? date(r.details.checkIn) : ''],
  ['Check-out', 17, r => r.details?.kind === 'Accommodation' ? date(r.details.checkOut) : ''],
  ['Total nights', 17, r => r.details?.kind === 'Accommodation' ? r.details.nights : ''],
];
const audit: Column[] = [
  ['Submitted (Dhaka)', 25, r => timestamp(r.createdAt)], ['Last updated (Dhaka)', 26, r => timestamp(r.updatedAt)],
  ['Expense reference ID', 32, r => r.id], ['Version', 14, r => r.version],
];

export function expenseTables(filter: ExpenseFilter, records: Expense[]) {
  const totals = newSummary();
  records.forEach(item => accumulate(totals, item));
  const total = money(totals.amount);
  const byEmployee = Array.from(totals.employees.values()).sort((a, b) => a.name.localeCompare(b.name));
  const byCategory = Array.from(totals.categories.entries()).sort(([a], [b]) => a.localeCompare(b));
  const overall = filter.employeeUid || filter.category || filter.department !== undefined ? 'Filtered total' : 'Company total';
  function detail(title: string, extra: Column[], category?: Expense['category']): ReportTable {
    const columns = [...common, ...extra, ...audit];
    function* rows() {
      for (const item of records) {
        if (!category || item.category === category) yield columns.map(([, , read]) => read(item));
      }
    }
    const subtotal = category ? money(totals.categories.get(category)?.amount ?? 0) : total;
    const footer: ReportCell[] = Array(columns.length).fill('');
    footer[0] = category ? 'Subtotal' : overall;
    footer[common.length - 1] = subtotal;
    return { title, headings: columns.map(c => c[0]), widths: columns.map(c => c[1]), rows: rows(), total: footer };
  }
  const all = () => detail('All Expenses', [...transport, ...stay]);
  const tables: ReportTable[] = [
    { title: 'Report Overview', headings: ['Submitted expenses', 'Selection and totals'], widths: [34, 66], rows: [
      ['From', date(filter.start)], ['Through', date(filter.end)], ['Time zone', 'Asia/Dhaka'],
      ['Employee', filter.employeeUid ? byEmployee[0]?.id || filter.employeeUid : 'All employees'],
      ['Department', departmentLabel(filter.department)], ['Category', filter.category || 'All categories'],
      ['Submitted entries', totals.count], ['Status', 'Submitted only. Approval and reimbursement are not tracked.'],
      ['Historical categories', 'Fuel, Meals and Parking are included in summaries and All Expenses.'],
    ], total: [overall + ' (BDT)', total] },
    { title: 'Employee Summary', headings: ['Employee name', 'Employee ID', 'Department', 'Entries', 'Amount (BDT)'],
      widths: [32, 24, 28, 14, 24], rows: byEmployee.map(p => [p.name, p.id, p.department, p.count, money(p.amount)]),
      total: [overall, '', '', totals.count, total] },
    { title: 'Category Summary', headings: ['Category', 'Entries', 'Amount (BDT)'], widths: [30, 14, 24],
      rows: byCategory.map(([name, c]) => [name, c.count, money(c.amount)]), total: [overall, totals.count, total] },
    all(), detail('Transportation', transport, 'Transportation'), detail('Accommodation', stay, 'Accommodation'),
    detail('Other Expenses', [], 'Other'),
  ];
  // Retain the existing CSV totals, with a row type for safe data imports.
  const csvDetail = all();
  function* csv(): Generator<ReportCell[]> {
    for (const row of csvDetail.rows) yield [...row, 'Submitted expense'];
    for (const person of byEmployee) {
      const row = Array(csvDetail.headings.length).fill('');
      row.splice(0, 4, 'Employee total', person.name, person.id, person.department);
      row[common.length - 1] = money(person.amount);
      yield [...row, 'Employee total'];
    }
    for (const [name, category] of byCategory) {
      const row = Array(csvDetail.headings.length).fill('');
      row[0] = 'Category total';
      row[4] = name;
      row[common.length - 1] = money(category.amount);
      yield [...row, 'Category total'];
    }
  }
  return { tables, csv: { ...csvDetail, headings: [...csvDetail.headings, 'Row type'], widths: [...csvDetail.widths, 24],
    rows: csv(), total: [...csvDetail.total!, overall] } };
}
