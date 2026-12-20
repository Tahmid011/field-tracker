import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, getAggregateFromServer, getDocsFromServer, limit, orderBy, query, startAfter, sum,
  where, type QueryDocumentSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseMode, firebaseProjectId, isEmulator } from '../config/firebase';
import type { Profile } from '../types/account';
import type { Expense, ExpenseFields, ExpenseFilter, ExpenseRequest } from '../types/expense';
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
    if (saved && JSON.parse(saved).requestId !== request.requestId) {
      throw new Error('Reopen Expenses to finish the pending submission.');
    }
    if (!saved) await AsyncStorage.setItem(key(profile), JSON.stringify(request));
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
    ...(filter.category ? [where('category', '==', filter.category)] : []),
    ...(filter.start ? [where('day', '>=', filter.start)] : []), where('day', '<=', filter.end),
    orderBy('day', 'desc'), orderBy('createdAt', 'desc'));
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
      (filter.category && row.category !== filter.category) || row.day < filter.start || row.day > filter.end ||
      !Number.isSafeInteger(row.amountPoisha) || row.amountPoisha <= 0)) throw new Error('Unexpected expense record.');
  return { rows, next: page.size === size ? page.docs[size - 1] : undefined };
}

export async function expenseHistory(profile: Profile, expense: Expense) {
  requireTransferProfile(profile);
  const history = await getDocsFromServer(query(collection(firebase!.db, 'expenses', expense.id, 'revisions'),
    where('companyId', '==', profile.companyId), where('employeeUid', '==', expense.employeeUid)));
  requireTransferProfile(profile);
  return history.docs.map(d => ({ ...d.data(), id: expense.id } as Expense)).sort((a, b) => b.version - a.version);
}
