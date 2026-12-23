import type { Timestamp } from 'firebase/firestore';

export const categories = ['Transportation', 'Fuel', 'Meals', 'Accommodation', 'Parking', 'Other'] as const;
export type Category = typeof categories[number];
export const entryCategories = ['Transportation', 'Accommodation', 'Other'] as const;
export const transportTypes = ['Bus', 'Rickshaw', 'CNG', 'Train', 'Motorcycle', 'Ride Sharing', 'Other'] as const;
export type TransportType = typeof transportTypes[number];
export type ExpenseDetails =
  | { kind: 'Transportation'; from: string; to: string; transportType: TransportType }
  | { kind: 'Accommodation'; location: string; checkIn: string; checkOut: string; nights: number }
  | { kind: 'Other' };
export type ExpenseFields = {
  day: string;
  category: Category;
  amountPoisha: number;
  title: string;
  description: string;
  merchant: string;
  // Missing on legacy submissions and their original revisions.
  details?: ExpenseDetails;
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
// An omitted department means all, while '' selects entries without a department.
export type ExpenseFilter = { start: string; end: string; employeeUid: string; category: Category | ''; department?: string };
