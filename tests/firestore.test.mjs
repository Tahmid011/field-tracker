import { readFileSync } from 'node:fs';
import { before, after, test } from 'node:test';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, deleteDoc, where } from 'firebase/firestore';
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
test('admins require a company-scoped query', async () => {
  await assertSucceeds(getDocs(query(collection(db('adminA'), 'users'), where('companyId', '==', 'a'), where('role', '==', 'employee'))));
  await assertSucceeds(getDoc(doc(db('adminA'), 'users', 'employeeA')));
  await assertFails(getDoc(doc(db('adminA'), 'users', 'employeeB')));
  await assertFails(getDocs(collection(db('adminA'), 'users')));
  await assertFails(getDocs(query(collection(db('adminA'), 'users'), where('companyId', '==', 'b'))));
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
