import assert from 'node:assert/strict';
import { assertFails } from '@firebase/rules-unit-testing';
import { collection, count, deleteDoc, doc, getAggregateFromServer, getDocFromServer, getDocsFromServer, limit, orderBy,
  query, setDoc, startAfter, sum, Timestamp, updateDoc, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

// Run with the isolated Auth, Firestore and Functions instances used by test:visits.
export async function checkExpenses(env, { worker, coworker, admin, other, inactive }) {
  const call = (user, data) => httpsCallable(getFunctions(user.auth.app), 'submitExpense', { timeout: 240000 })(data);
  const id = 'expense0000000000001';
  const day = '2026-01-01';
  const route = { kind: 'Transportation', from: 'Mirpur', to: 'Uttara', transportType: 'Bus' };
  const entry = { id, requestId: id, version: 0, day, amountPoisha: 1010, title: 'Mirpur → Uttara',
    description: 'Visit route', merchant: '', category: 'Transportation', details: route };
  const rejected = (user, changes, code) => assert.rejects(call(user, { ...entry, ...changes }), { code: 'functions/' + code });
  for (const data of [{ day: '2026-02-29' }, { day: '9999-12-31' }, { createdAt: 0 }, { employeeId: 'FAKE' },
    { companyId: 'beta' }, { employeeUid: coworker.uid }, { amountPoisha: 0 }, { amountPoisha: 1.2 },
    { amountPoisha: -1 }, { amountPoisha: 10000000000 }, { category: 'Unknown' }, { title: ' ' },
    { description: 'x'.repeat(1001) }, { merchant: 'x'.repeat(121) }, { details: { ...route, transportType: 'Taxi' } },
    { details: { ...route, location: 'unrelated' } }, { category: 'Fuel' }, { title: 'Different route' }]) {
    await rejected(worker, data, 'invalid-argument');
  }
  for (const user of [admin, inactive, other]) await rejected(user, {}, 'permission-denied');
  const record = user => doc(user.db, 'expenses', id);
  const revision = user => doc(record(user), 'revisions', id);
  await assertFails(setDoc(record(worker), entry));
  const started = Date.now();
  const saved = await Promise.all([call(worker, entry), call(worker, entry)]);
  assert.ok(saved.every(r => r.data.version === 1));
  const original = (await getDocFromServer(record(worker))).data();
  assert.equal(original.employeeUid, worker.uid);
  assert.equal(original.companyId, 'alpha');
  assert.equal(original.employeeName, 'Worker');
  assert.equal(original.employeeId, 'EMP-42');
  assert.equal(original.department, 'Sales');
  assert.deepEqual(original.details, route);
  assert.ok(original.createdAt.toMillis() >= started - 1000);
  assert.ok(original.createdAt.isEqual(original.updatedAt));
  await rejected(worker, { amountPoisha: 11 }, 'already-exists');
  await rejected(worker, { details: { ...route, transportType: 'Train' } }, 'already-exists');
  for (const [user, key, amount] of [[worker, 'b', 20], [coworker, 'c', 999]]) {
    const next = key.repeat(20);
    await call(user, { ...entry, id: next, requestId: next, amountPoisha: amount });
  }
  const scope = (user, mine = false) => query(collection(user.db, 'expenses'), where('companyId', '==', 'alpha'),
    ...(mine ? [where('employeeUid', '==', user.uid)] : []), where('day', '>=', day), where('day', '<=', day),
    orderBy('day', 'desc'), orderBy('createdAt', 'desc'));
  const mine = await getDocsFromServer(scope(worker, true));
  assert.equal(mine.size, 2);
  assert.equal((await getAggregateFromServer(scope(worker, true), { amount: sum('amountPoisha') })).data().amount, 1030);
  assert.equal(mine.docs.reduce((sum, row) => sum + row.get('amountPoisha'), 0), 1030);
  const first = await getDocsFromServer(query(scope(admin), limit(2)));
  assert.equal(first.size, 2);
  assert.equal((await getDocsFromServer(query(scope(admin), startAfter(first.docs[1])))).size, 1);
  await assertFails(getDocsFromServer(scope(worker)));
  await assertFails(getDocsFromServer(scope(other)));
  await assertFails(getDocFromServer(doc(env.unauthenticatedContext().firestore(), 'expenses', id)));
  for (const user of [coworker, other, inactive]) {
    await assertFails(getDocFromServer(record(user)));
    await assertFails(getDocFromServer(revision(user)));
  }
  for (const user of [worker, admin]) {
    await assertFails(updateDoc(record(user), { amountPoisha: 10 }));
    await assertFails(deleteDoc(record(user)));
    await assertFails(deleteDoc(revision(user)));
    await assertFails(setDoc(revision(user), entry));
  }
  const stay = { kind: 'Accommodation', location: 'Dhaka', checkIn: '2024-02-28', checkOut: '2024-03-01', nights: 2 };
  const change = { ...entry, version: 1, requestId: 'z'.repeat(20), amountPoisha: 1510,
    title: 'Hotel One', category: 'Accommodation', details: stay };
  await rejected(coworker, change, 'permission-denied');
  await rejected(worker, { ...change, details: { ...stay, nights: 1 } }, 'invalid-argument');
  await rejected(worker, { ...change, details: { ...stay, checkOut: stay.checkIn } }, 'invalid-argument');
  const { details, ...legacy } = entry;
  await assert.rejects(call(worker, { ...legacy, version: 1, requestId: change.requestId, category: 'Fuel' }),
    { code: 'functions/invalid-argument' });
  await call(worker, change);
  await call(worker, change);
  await call(worker, entry);
  await rejected(worker, { ...change, requestId: 'y'.repeat(20) }, 'aborted');
  const latest = (await getDocFromServer(record(admin))).data();
  assert.equal(latest.amountPoisha, 1510);
  assert.deepEqual(latest.details, stay);
  assert.ok(latest.createdAt.isEqual(original.createdAt));
  assert.ok(latest.updatedAt.toMillis() > original.updatedAt.toMillis());
  const history = await getDocsFromServer(query(collection(record(worker), 'revisions'),
    where('employeeUid', '==', worker.uid), where('companyId', '==', 'alpha')));
  assert.equal(history.size, 2);
  assert.equal((await getDocFromServer(revision(admin))).get('amountPoisha'), 1010);
  assert.deepEqual((await getDocFromServer(revision(admin))).get('details'), route);

  // An old unconfirmed submission can be reviewed and sent under its original ID.
  const pending = { ...legacy, category: 'Meals', title: 'Lunch', id: 'm'.repeat(20), requestId: 'm'.repeat(20) };
  await assert.rejects(call(worker, pending), e => e.code === 'functions/failed-precondition' &&
    e.details?.reason === 'expense-form-required');
  const reviewed = { ...pending, category: 'Other', details: { kind: 'Other' } };
  await call(worker, reviewed);
  await call(worker, reviewed);
  assert.deepEqual((await getDocFromServer(doc(admin.db, 'expenses', pending.id))).get('details'), reviewed.details);

  // Existing legacy receipts and corrections stay valid, including old categories.
  const oldId = 'l'.repeat(20);
  const old = { ...legacy, id: oldId, requestId: oldId, category: 'Fuel', title: 'Fuel', merchant: 'Vendor' };
  const { details: oldDetails, ...base } = original;
  await env.withSecurityRulesDisabled(async context => {
    const ref = doc(context.firestore(), 'expenses', oldId);
    const saved = { ...base, category: old.category, title: old.title, merchant: old.merchant };
    await setDoc(ref, saved);
    await setDoc(doc(ref, 'revisions', oldId), saved);
  });
  await call(worker, old);
  const correction = { ...old, version: 1, requestId: 'q'.repeat(20), amountPoisha: 501 };
  await call(worker, correction);
  await call(worker, correction);
  await call(worker, old);
  const fuel = await getDocsFromServer(query(scope(admin), where('employeeUid', '==', worker.uid), where('category', '==', 'Fuel')));
  assert.equal(fuel.size, 1);
  assert.equal(fuel.docs[0].get('amountPoisha'), 501);
  assert.equal(fuel.docs[0].get('version'), 2);
  const departmentReport = (user, department, category) => getAggregateFromServer(query(scope(user),
    where('employeeUid', '==', worker.uid), where('department', '==', department), where('category', '==', category)),
    { entries: count(), amount: sum('amountPoisha') });
  assert.deepEqual((await departmentReport(admin, 'Sales', 'Accommodation')).data(), { entries: 1, amount: 1510 });
  assert.deepEqual((await departmentReport(admin, 'Sales', 'Fuel')).data(), { entries: 1, amount: 501 });
  assert.deepEqual((await departmentReport(admin, 'Finance', 'Fuel')).data(), { entries: 0, amount: 0 });
  await assertFails(departmentReport(other, 'Sales', 'Fuel'));
  await assertFails(departmentReport(coworker, 'Sales', 'Fuel'));
  await assertFails(departmentReport(inactive, 'Sales', 'Fuel'));
  for (const change of [{ active: false }, { active: true, sessionsRevokedAt: Timestamp.now() }]) {
    await env.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(), 'users', worker.uid), change));
    await assertFails(getDocFromServer(record(worker)));
    await rejected(worker, entry, 'permission-denied');
  }
}
