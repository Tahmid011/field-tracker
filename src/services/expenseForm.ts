import { transportTypes, type Category, type ExpenseFields, type TransportType } from '../types/expense';
import { decimal, poisha, validDay } from './expenseReport';

export function blankExpense(day: string, category: Category = 'Transportation') {
  return { day, category, amount: '', description: '', title: '', merchant: '', legacy: false,
    from: '', to: '', transportType: '' as TransportType | '', location: '', checkIn: '', checkOut: '' };
}
export type ExpenseForm = ReturnType<typeof blankExpense>;

export function editExpense(item: ExpenseFields): ExpenseForm {
  const { day, category, title, description, merchant, details } = item;
  const form = { ...blankExpense(day, category), amount: decimal(item.amountPoisha), description };
  if (!details) return { ...form, legacy: true, title, merchant };
  if (details.kind === 'Transportation') {
    return { ...form, from: details.from, to: details.to, transportType: details.transportType };
  }
  if (details.kind === 'Accommodation') {
    return { ...form, title, location: details.location, checkIn: details.checkIn, checkOut: details.checkOut };
  }
  return { ...form, title };
}

export function switchCategory(form: ExpenseForm, category: Category): ExpenseForm {
  if (category === form.category || form.legacy) return { ...form, category };
  return { ...blankExpense(form.day, category), amount: form.amount, description: form.description };
}

export function reviewPending(item: ExpenseFields): ExpenseForm {
  const category = item.category === 'Transportation' || item.category === 'Accommodation' ? item.category : 'Other';
  return { ...blankExpense(item.day, category), amount: decimal(item.amountPoisha), description: item.description,
    title: category === 'Transportation' ? '' : item.title };
}

// UTC midnight differences count calendar nights even if the phone changes time zones.
export function stayNights(checkIn: string, checkOut: string) {
  if (!validDay(checkIn, '9999-12-31') || !validDay(checkOut, '9999-12-31') || checkOut <= checkIn) return 0;
  return (Date.parse(checkOut) - Date.parse(checkIn)) / 86400000;
}

const validLine = (value: string, max: number) => !!value.trim() && value.length <= max && !/[\x00-\x1f]/.test(value);
const validText = (value: string, max: number) => value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);

export function buildExpense(form: ExpenseForm, today: string): { fields: ExpenseFields } | { error: string } {
  const { day, category, transportType, checkIn, checkOut } = form;
  const title = form.title.trim();
  const amountPoisha = poisha(form.amount);
  const description = form.description.trim();
  if (!validDay(day, today)) return { error: 'Enter a valid expense date through today in Dhaka (YYYY-MM-DD).' };
  if (!amountPoisha) return { error: 'Enter ৳0.01 to ৳99,999,999.99 with at most two decimal places.' };
  if (!description || !validText(form.description, 1000)) return { error: 'Enter a description of up to 1,000 characters.' };
  const base = { day, category, amountPoisha, description, merchant: '' };
  if (form.legacy) {
    if (!title || !validText(form.title, 120)) return { error: 'Enter a title of up to 120 characters.' };
    if (!validText(form.merchant, 120)) return { error: 'Check the vendor name (up to 120 characters).' };
    return { fields: { ...base, title, merchant: form.merchant.trim() } };
  }
  if (category === 'Transportation') {
    if (!validLine(form.from, 58)) return { error: 'Enter a starting point in From (up to 58 characters).' };
    if (!validLine(form.to, 58)) return { error: 'Enter a destination in To (up to 58 characters).' };
    if (!transportType || !transportTypes.includes(transportType)) return { error: 'Select a transport type.' };
    const from = form.from.trim(), to = form.to.trim();
    return { fields: { ...base, title: from + ' → ' + to, details: { kind: category, from, to, transportType } } };
  }
  if (category === 'Accommodation') {
    if (!validLine(form.title, 120)) return { error: 'Enter the hotel or accommodation name.' };
    if (!validLine(form.location, 120)) return { error: 'Enter the accommodation location.' };
    const nights = stayNights(checkIn, checkOut);
    if (!nights) return { error: 'Enter valid stay dates (YYYY-MM-DD) with check-out after check-in.' };
    return { fields: { ...base, title, details: { kind: category, location: form.location.trim(), checkIn, checkOut, nights } } };
  }
  if (category !== 'Other') return { error: 'Choose a current expense category.' };
  if (!validLine(form.title, 120)) return { error: 'Enter an expense title.' };
  return { fields: { ...base, title, details: { kind: category } } };
}
