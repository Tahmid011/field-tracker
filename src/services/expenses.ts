import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, count, doc, getAggregateFromServer, getDocsFromServer, limit, orderBy, query, startAfter, sum,
  where, type QueryDocumentSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId, isEmulator } from '../config/firebase';
import type { Profile } from '../types/account';
import { categories, type Expense, type ExpenseFields, type ExpenseFilter, type ExpenseRequest } from '../types/expense';
import { newSummary } from './expenseReport';
import { requireTransferProfile, singleTransfer, waitForTransfer } from './transfers';

const key = (p: Profile) => '@fieldtrack/expense/' +
  JSON.stringify([firebaseProjectId, firebaseMode, emulatorHost, p.companyId, p.uid]);

export async function pendingExpense(profile: Profile): Promise<ExpenseRequest | null> {
  await waitForTransfer(key(profile));
  requireTransferProfile(profile);
  const value = await AsyncStorage.getItem(key(profile));
  return value ? JSON.parse(value) : null;
}

export function expenseRequest(fields: ExpenseFields, original?: Expense): ExpenseRequest {
  const requestId = doc(collection(firebase!.db, 'expenses')).id;
  return { ...fields, id: original?.id ?? requestId, version: original?.version ?? 0, requestId };
}

export function sendExpense(profile: Profile, request: ExpenseRequest) {
  return singleTransfer(key(profile), async () => {
    requireTransferProfile(profile);
    const saved = await AsyncStorage.getItem(key(profile));
    const previous: ExpenseRequest | null = saved && JSON.parse(saved);
    if (previous && previous.requestId !== request.requestId) {
      throw new Error('Reopen Expenses to finish the pending submission.');
    }
    // After the callable confirms there is no legacy receipt, save the reviewed
    // replacement under the original ID before attempting the network again.
    if (!previous || (!previous.version && !previous.details && request.details)) {
      await AsyncStorage.setItem(key(profile), JSON.stringify(request));
    }
    requireTransferProfile(profile);
    try {
      const submit = httpsCallable<ExpenseRequest, { id: string; version: number }>(firebase!.functions,
        'submitExpense', { timeout: isEmulator ? 180000 : 60000 });
      const { data } = await submit(request);
      if (data.id !== request.id || data.version !== request.version + 1) throw new Error('Missing confirmation.');
    } catch (error) {
      // Keep ambiguous failures for exact replay, even after an app restart.
      if (['functions/invalid-argument', 'functions/aborted', 'functions/already-exists'].includes((error as { code: string }).code)) {
        await AsyncStorage.removeItem(key(profile));
      }
      throw error;
    }
    await AsyncStorage.removeItem(key(profile));
  });
}

function scoped(profile: Profile, filter: ExpenseFilter) {
  requireTransferProfile(profile);
  const uid = profile.role === 'employee' ? profile.uid : filter.employeeUid;
  return query(collection(firebase!.db, 'expenses'), where('companyId', '==', profile.companyId),
    ...(uid ? [where('employeeUid', '==', uid)] : []),
    ...(filter.department !== undefined ? [where('department', '==', filter.department)] : []),
    ...(filter.category ? [where('category', '==', filter.category)] : []),
    ...(filter.start ? [where('day', '>=', filter.start)] : []), where('day', '<=', filter.end),
    orderBy('day', 'desc'), orderBy('createdAt', 'desc'));
}

// Category partitions are disjoint and include the three historical categories.
// Each aggregate returns two numbers, regardless of the number of matching rows.
export async function categoryTotals(profile: Profile, filter: ExpenseFilter) {
  if (!profile.active || profile.role !== 'admin') throw new Error('Admin access required.');
  const selected = filter.category ? [filter.category] : categories;
  const totals = newSummary();
  const results = await Promise.all(selected.map(category => getAggregateFromServer(
    scoped(profile, { ...filter, category }), { entries: count(), amount: sum('amountPoisha') })));
  requireTransferProfile(profile);
  results.forEach((result, i) => {
    const { entries, amount } = result.data();
    if (!Number.isSafeInteger(entries) || entries < 0 || !Number.isSafeInteger(amount) ||
        amount < entries || !Number.isSafeInteger(totals.amount + amount)) throw new Error('Invalid expense total.');
    if (entries) totals.categories.set(selected[i], { count: entries, amount });
    totals.amount += amount;
    totals.count += entries;
  });
  return totals;
}

export async function todayTotal(profile: Profile, day: string) {
  const result = await getAggregateFromServer(scoped(profile, { start: day, end: day, employeeUid: profile.uid, category: '' }),
    { poisha: sum('amountPoisha') });
  requireTransferProfile(profile);
  return result.data().poisha;
}

export type Cursor = QueryDocumentSnapshot | undefined;
export async function expensePage(profile: Profile, filter: ExpenseFilter, cursor: Cursor, size = 20) {
  const page = await getDocsFromServer(query(scoped(profile, filter), ...(cursor ? [startAfter(cursor)] : []), limit(size)));
  requireTransferProfile(profile);
  const rows = page.docs.map(s => ({ ...s.data(), id: s.id } as Expense));
  const uid = profile.role === 'employee' ? profile.uid : filter.employeeUid;
  if (rows.some(row => row.companyId !== profile.companyId || (uid && row.employeeUid !== uid) ||
      (filter.department !== undefined && row.department !== filter.department) ||
      (filter.category && row.category !== filter.category) || row.day < filter.start || row.day > filter.end ||
      !Number.isSafeInteger(row.amountPoisha) || row.amountPoisha <= 0)) throw new Error('Unexpected expense record.');
  return { rows, next: page.size === size ? page.docs[size - 1] : undefined };
}

export async function scanExpenses(profile: Profile, filter: ExpenseFilter, visit: (row: Expense) => void,
  check: () => void, progress: (received: number) => void) {
  if (profile.role !== 'admin' || !profile.active) throw new Error('Admin access required.');
  const seen = new Set<string>();
  let cursor: Cursor;
  do {
    check();
    progress(seen.size);
    const page = await expensePage(profile, filter, cursor, 250);
    check();
    for (const item of page.rows) {
      if (seen.has(item.id)) throw new Error('Expenses changed while loading. Refresh and retry.');
      seen.add(item.id);
      visit(item);
    }
    cursor = page.next;
  } while (cursor);
}

export async function expenseHistory(profile: Profile, expense: Expense) {
  requireTransferProfile(profile);
  const history = await getDocsFromServer(query(collection(firebase!.db, 'expenses', expense.id, 'revisions'),
    where('companyId', '==', profile.companyId), where('employeeUid', '==', expense.employeeUid)));
  requireTransferProfile(profile);
  return history.docs.map(d => ({ ...d.data(), id: expense.id } as Expense)).sort((a, b) => b.version - a.version);
}
