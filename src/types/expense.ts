import type { Timestamp } from 'firebase/firestore';

export const categories = ['Transportation', 'Fuel', 'Meals', 'Accommodation', 'Parking', 'Other'] as const;
export type Category = typeof categories[number];
export type ExpenseFields = {
  day: string;
  category: Category;
  amountPoisha: number;
  title: string;
  description: string;
  merchant: string;
};
export type ExpenseRequest = ExpenseFields & { id: string; requestId: string; version: number };
export type Expense = ExpenseFields & {
  id: string;
  version: number;
  employeeUid: string;
  companyId: string;
  employeeName: string;
  employeeId: string;
  department: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};
export type ExpenseFilter = { start: string; end: string; employeeUid: string; category: Category | '' };
