import assert from 'node:assert/strict';
import { assertFails } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getAggregateFromServer, getDocFromServer, getDocsFromServer, limit, orderBy,
  query, setDoc, startAfter, sum, Timestamp, updateDoc, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

// Run with the isolated Auth, Firestore and Functions instances used by test:visits.
export async function checkExpenses(env, { worker, coworker, admin, other, inactive }) {
  const call = (user, data) => httpsCallable(getFunctions(user.auth.app), 'submitExpense', { timeout: 240000 })(data);
  const id = 'expense0000000000001';
  const day = '2026-01-01';
  const entry = { id, requestId: id, version: 0, day, amountPoisha: 1010, title: 'Bus',
    description: 'Visit route', merchant: '', category: 'Transportation' };
  const rejected = (user, changes, code) => assert.rejects(call(user, { ...entry, ...changes }), { code: 'functions/' + code });
  for (const data of [{ day: '2026-02-29' }, { day: '9999-12-31' }, { createdAt: 0 }, { employeeId: 'FAKE' },
    { companyId: 'beta' }, { employeeUid: coworker.uid }, { amountPoisha: 0 }, { amountPoisha: 1.2 },
    { amountPoisha: -1 }, { amountPoisha: 10000000000 }, { category: 'Unknown' }, { title: ' ' },
    { description: 'x'.repeat(1001) }, { merchant: 'x'.repeat(121) }]) {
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
  assert.ok(original.createdAt.toMillis() >= started - 1000);
  assert.ok(original.createdAt.isEqual(original.updatedAt));
  await rejected(worker, { amountPoisha: 11 }, 'already-exists');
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
  const change = { ...entry, version: 1, requestId: 'z'.repeat(20), amountPoisha: 1510, category: 'Fuel' };
  await rejected(coworker, change, 'permission-denied');
  await call(worker, change);
  await call(worker, change);
  await call(worker, entry);
  await rejected(worker, { ...change, requestId: 'y'.repeat(20) }, 'aborted');
  const latest = (await getDocFromServer(record(admin))).data();
  assert.equal(latest.amountPoisha, 1510);
  const fuel = query(scope(admin), where('employeeUid', '==', worker.uid), where('category', '==', 'Fuel'));
  assert.equal((await getDocsFromServer(fuel)).size, 1);
  assert.ok(latest.createdAt.isEqual(original.createdAt));
  assert.ok(latest.updatedAt.toMillis() > original.updatedAt.toMillis());
  const history = await getDocsFromServer(query(collection(record(worker), 'revisions'),
    where('employeeUid', '==', worker.uid), where('companyId', '==', 'alpha')));
  assert.equal(history.size, 2);
  assert.equal((await getDocFromServer(revision(admin))).get('amountPoisha'), 1010);
  for (const change of [{ active: false }, { active: true, sessionsRevokedAt: Timestamp.now() }]) {
    await env.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(), 'users', worker.uid), change));
    await assertFails(getDocFromServer(record(worker)));
    await rejected(worker, entry, 'permission-denied');
  }
}
