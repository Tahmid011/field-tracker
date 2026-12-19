import { readFileSync } from 'node:fs';
import { before, after, test } from 'node:test';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, getDocsFromServer, limit, startAfter, query, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, deleteDoc, where } from 'firebase/firestore';
import { ref, uploadBytes, getBytes } from 'firebase/storage';
let env;
before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-fieldtrack',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
  await env.withSecurityRulesDisabled(async context => {
    for (const [uid, role, companyId, active] of [
      ['adminA', 'admin', 'a', true], ['adminB', 'admin', 'b', true],
      ['employeeA', 'employee', 'a', true], ['coworker', 'employee', 'a', true],
      ['employeeB', 'employee', 'b', true], ['disabled', 'employee', 'a', false],
      ['disabledAdmin', 'admin', 'a', false],
    ]) await setDoc(doc(context.firestore(), 'users', uid), { role, companyId, active });
  });
});
after(async () => { await env?.cleanup(); });
const db = uid => uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore();
test('reactivation requires a sign-in after the suspension, even for private reads', async () => {
  const uid = 'reactivated';
  await env.withSecurityRulesDisabled(async context => {
    const server = context.firestore();
    await setDoc(doc(server, 'users', uid), {
      role: 'employee', companyId: 'a', active: true, sessionsRevokedAt: Timestamp.fromMillis(100500),
    });
    await setDoc(doc(server, 'companies/a/privateChats/recent'), { participants: [uid, 'employeeA'] });
  });
  const session = auth_time => env.authenticatedContext(uid, { auth_time }).firestore();
  for (const path of ['users/reactivated', 'companies/a/privateChats/recent']) {
    await assertFails(getDoc(doc(session(99), path)));
    await assertFails(getDoc(doc(session(100), path)));
    await assertSucceeds(getDoc(doc(session(101), path)));
  }
});
test('employees read only their own membership', async () => {
  await assertSucceeds(getDoc(doc(db('employeeA'), 'users', 'employeeA')));
  for (const uid of ['coworker', 'employeeB', 'adminA']) await assertFails(getDoc(doc(db('employeeA'), 'users', uid)));
  await assertFails(getDocs(collection(db('employeeA'), 'users')));
});

test('attendance is company-scoped and only the backend can write it', async () => {
  const day = '2026-11-28';
  await env.withSecurityRulesDisabled(async context => {
    const server = context.firestore();
    await setDoc(doc(server, 'attendance/workerA'), { companyId: 'a', employeeUid: 'employeeA', day });
    await setDoc(doc(server, 'attendance/workerB'), { companyId: 'b', employeeUid: 'employeeB', day });
    await setDoc(doc(server, 'attendanceState/employeeA'), { companyId: 'a', shiftId: 'workerA' });
    await setDoc(doc(server, 'attendanceLocations/point'), { companyId: 'a', employeeUid: 'employeeA' });
  });
  const companyDay = uid => query(collection(db(uid), 'attendance'), where('companyId', '==', 'a'), where('day', '==', day));
  await assertSucceeds(getDocs(companyDay('adminA')));
  await assertFails(getDocs(companyDay('adminB')));
  await assertFails(getDocs(companyDay('employeeA')));
  await assertSucceeds(getDocs(query(collection(db('employeeA'), 'attendance'), where('companyId', '==', 'a'), where('employeeUid', '==', 'employeeA'))));
  for (const uid of [null, 'coworker', 'adminB', 'disabledAdmin']) await assertFails(getDoc(doc(db(uid), 'attendance/workerA')));
  await assertSucceeds(getDoc(doc(db('employeeA'), 'attendanceState/employeeA')));
  await assertSucceeds(getDoc(doc(db('coworker'), 'attendanceState/coworker')));
  await assertFails(getDoc(doc(db('coworker'), 'attendanceState/employeeA')));
  for (const uid of ['employeeA', 'adminA']) {
    await assertFails(updateDoc(doc(db(uid), 'attendance/workerA'), { day: '2026-01-01' }));
    await assertFails(setDoc(doc(db(uid), 'attendanceState/employeeA'), { companyId: 'a' }));
    await assertFails(getDoc(doc(db(uid), 'attendanceLocations/point')));
  }
});
test('attendance report pages require an active company admin across dates', async () => {
  const days = ['2026-12-01', '2026-12-02'];
  await env.withSecurityRulesDisabled(async context => {
    const server = context.firestore();
    for (const day of days) await setDoc(doc(server, 'attendance/report-' + day),
      { companyId: 'a', employeeUid: 'employeeA', day });
  });
  const history = uid => query(collection(db(uid), 'attendance'),
    where('companyId', '==', 'a'), where('day', 'in', days), limit(1));
  const first = await assertSucceeds(getDocsFromServer(history('adminA')));
  const next = await assertSucceeds(getDocsFromServer(query(history('adminA'), startAfter(first.docs[0]))));
  if (next.size !== 1 || next.docs[0].id === first.docs[0].id) throw new Error('Missing report page');
  for (const uid of ['employeeA', 'adminB', 'disabledAdmin', null]) await assertFails(getDocsFromServer(history(uid)));
  await assertSucceeds(getDocsFromServer(query(history('adminA'), where('employeeUid', '==', 'employeeA'))));
});

test('admins require a company-scoped query', async () => {
  await assertSucceeds(getDocs(query(collection(db('adminA'), 'users'), where('companyId', '==', 'a'), where('role', '==', 'employee'))));
  await assertSucceeds(getDoc(doc(db('adminA'), 'users', 'employeeA')));
  await assertFails(getDoc(doc(db('adminA'), 'users', 'employeeB')));
  await assertFails(getDocs(collection(db('adminA'), 'users')));
  await assertFails(getDocs(query(collection(db('adminA'), 'users'), where('companyId', '==', 'b'))));
});
test('live location requires a current own shift and is visible only to same-company admins', async () => {
  const employee = db('employeeA');
  const path = 'liveLocations/employeeA';
  const point = {
    companyId: 'a', shiftId: 'openShift',
    latitude: 23.811, longitude: 90.412, accuracy: 80,
    updatedAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
  };
  const state = 'attendanceState/employeeA';
  await assertFails(setDoc(doc(employee, path), point));
  await env.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), state), {
    companyId: 'a', employeeUid: 'employeeA', shiftId: 'openShift',
  }));
  for (const uid of [null, 'adminA', 'employeeB', 'coworker']) {
    await assertFails(setDoc(doc(db(uid), path), point));
  }
  for (const change of [
    { companyId: 'b' }, { shiftId: 'oldShift' }, { latitude: 91 }, { accuracy: -1 },
    { updatedAt: Timestamp.fromMillis(0) }, { expiresAt: Timestamp.fromMillis(0) }, { employeeName: 'Forged' },
  ]) await assertFails(setDoc(doc(employee, path), { ...point, ...change }));
  await assertSucceeds(runTransaction(employee, async transaction => {
    transaction.set(doc(employee, path), point);
  }, { maxAttempts: 1 }));
  await assertFails(setDoc(doc(employee, path), point)); // Server-enforced cadence.
  await assertFails(deleteDoc(doc(employee, path)));
  await assertSucceeds(getDoc(doc(db('adminA'), path)));
  for (const uid of [null, 'employeeA', 'adminB', 'disabledAdmin']) await assertFails(getDoc(doc(db(uid), path)));
  const companyLocations = (uid, company) => query(collection(db(uid), 'liveLocations'), where('companyId', '==', company));
  await assertSucceeds(getDocs(companyLocations('adminA', 'a')));
  await assertFails(getDocs(companyLocations('adminA', 'b')));
  await assertFails(getDocs(collection(db('adminA'), 'liveLocations')));
  await env.withSecurityRulesDisabled(async context => {
    const server = context.firestore();
    await deleteDoc(doc(server, state));
    await deleteDoc(doc(server, path));
  });
  await assertFails(setDoc(doc(employee, path), point));
});
test('unauthenticated, unprovisioned and disabled users have no data access', async () => {
  for (const uid of [null, 'stranger', 'disabled', 'disabledAdmin']) {
    await assertFails(getDoc(doc(db(uid), 'users', uid || 'employeeA')));
    await assertFails(getDoc(doc(db(uid), 'users', 'employeeA')));
  }
});
test('no client may create, promote, change company, reactivate or delete membership', async () => {
  for (const uid of ['employeeA', 'adminA', 'disabled', 'stranger']) {
    await assertFails(setDoc(doc(db(uid), 'users', 'newUser'), { role: 'admin', companyId: 'a', active: true }));
    for (const change of [{ role: 'admin' }, { companyId: 'b' }, { active: true }]) await assertFails(updateDoc(doc(db(uid), 'users', uid), change));
    await assertFails(deleteDoc(doc(db(uid), 'users', 'employeeA')));
  }
});
test('unknown collections and Storage stay closed even to admins', async () => {
  for (const uid of ['adminA', 'employeeA']) {
    await assertFails(setDoc(doc(db(uid), 'attendance', 'test'), { employeeUid: uid }));
    await assertFails(getDoc(doc(db(uid), 'visits', 'test')));
    const file = ref(env.authenticatedContext(uid).storage(), 'photos/test.jpg');
    await assertFails(uploadBytes(file, new Uint8Array([1])));
    await assertFails(getBytes(file));
  }
});
test('forged admin claims cannot override server membership', async () => {
  const forged = env.authenticatedContext('employeeA', { role: 'admin', companyId: 'a' }).firestore();
  await assertFails(getDoc(doc(forged, 'users', 'coworker')));
});
