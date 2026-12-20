import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, orderBy, query, setDoc, Timestamp, where } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { getBytes, ref, uploadBytes } from 'firebase/storage';

const projectId = 'demo-fieldtrack-visits';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const port = Number(process.env.FIELDTRACK_VISITS_FUNCTIONS_PORT ?? 15001);
const password = 'test-password-not-for-deployment';
const bucket = `${projectId}.appspot.com`;
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLZ0AAAAASUVORK5CYII=';
const pngKey = createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex');
const visitId = 'phase4Visit000000001';
const apps = [];
let env;
const users = {};
let shiftId;

async function session(name, role, companyId, active = true) {
  const email = `${name}@example.test`;
  const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const { localId: uid } = await response.json();
  await env.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), 'users', uid), {
    role, companyId, active, employeeId: 'EMP-42', displayName: name, department: 'Sales',
  }));
  const app = initializeApp({ projectId, apiKey: 'fake-key', storageBucket: bucket }, name);
  apps.push(app);
  initializeAuth(app, { persistence: inMemoryPersistence });
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, password);
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, '127.0.0.1', port);
  return { uid, call: httpsCallable(functions, 'storeVisit'), db: env.authenticatedContext(uid).firestore() };
}

before(async () => {
  assert.ok(authHost && process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    'Use the isolated demo-fieldtrack-visits emulator suite.');
  env = await initializeTestEnvironment({ projectId });
  users.worker = await session('Worker', 'employee', 'alpha');
  users.coworker = await session('Coworker', 'employee', 'alpha');
  users.admin = await session('Admin', 'admin', 'alpha');
  users.other = await session('Other', 'admin', 'beta');
  users.inactive = await session('Inactive', 'admin', 'alpha', false);
  shiftId = `${users.worker.uid}_2026-12-12`;
});

after(async () => {
  await env?.cleanup();
  await Promise.all(apps.map(deleteApp));
});

const upload = (index, image = png) => ({ action: 'upload', visitId, shiftId, index, image });
const submit = (extra = {}) => ({
  action: 'submit', visitId, shiftId, photoKeys: [pngKey, pngKey], storeName: '  Mirpur Market ',
  address: 'Mirpur, Dhaka', notes: 'Follow up next week',
  location: { latitude: 23.81, longitude: 90.36, accuracy: 5 },
  ...extra,
});
const rejected = (call, input, code) => assert.rejects(call(input), error => error.code === `functions/${code}`);

test('visit requires an open shift, validates photos, and finalizes once across retries', async () => {
  const { call, uid, db } = users.worker;
  await rejected(call, upload(0), 'failed-precondition');
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'attendanceState', uid), { companyId: 'alpha', employeeUid: uid, shiftId });
    await setDoc(doc(context.firestore(), 'attendance', shiftId), { companyId: 'alpha', employeeUid: uid, checkOutAt: null });
  });
  await rejected(call, upload(0, 'bm90IGFuIGltYWdl'), 'invalid-argument');
  await rejected(call, upload(0, Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(500_000 - Buffer.from(png, 'base64').length)]).toString('base64')), 'invalid-argument');
  await rejected(call, upload(4), 'invalid-argument');
  await rejected(call, submit({ address: ' ' }), 'invalid-argument');
  await rejected(call, submit({ location: { latitude: 91, longitude: 0, accuracy: 5 } }), 'invalid-argument');
  const recover = { action: 'recoverUpload', visitId, shiftId, index: 0 };
  assert.deepEqual((await call(recover)).data, { saved: false, photoKey: null });
  assert.equal((await call(upload(0))).data.photoKey, pngKey);
  assert.deepEqual((await call(recover)).data, { saved: false, photoKey: pngKey });
  assert.equal((await call(upload(0))).data.photoKey, pngKey);
  // A retry after a lost response cannot replace the earlier bytes.
  assert.notEqual((await call(upload(0, Buffer.concat([Buffer.from(png, 'base64'), Buffer.from('retry')]).toString('base64')))).data.photoKey, pngKey);
  await rejected(call, submit(), 'failed-precondition');
  await call(upload(1));
  const started = Date.now();
  const results = await Promise.all([1, 2].map(() => call(submit({
    employeeId: 'Spoof', photoFilenames: ['fake.jpg'], createdAt: 0,
  }))));
  assert.ok(results.every(result => result.data.saved));
  const visit = (await getDoc(doc(db, 'visits', visitId))).data();
  assert.equal(visit.storeName, 'Mirpur Market');
  assert.equal(visit.companyId, 'alpha');
  assert.equal(visit.employeeUid, uid);
  assert.equal(visit.employeeId, 'EMP-42');
  assert.equal(visit.employeeName, 'Worker');
  assert.equal(visit.shiftId, shiftId);
  assert.ok(visit.createdAt.toMillis() >= started - 1000);
  assert.deepEqual(visit.photoTypes, ['image/png', 'image/png']);
  assert.match(visit.photoFilenames[0], /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_EMP-42_MirpurMarket_phase4Visit000000001_01\.png$/);
  assert.equal(visit.photoFilenames[1], visit.photoFilenames[0].replace('_01.', '_02.'));
  await env.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), 'attendance', shiftId), {
    companyId: 'alpha', employeeUid: uid, checkOutAt: new Date(),
  }));
  assert.equal((await call(submit({ storeName: 'Changed' }))).data.saved, true);
  assert.deepEqual((await getDoc(doc(db, 'visits', visitId))).data().photoFilenames, visit.photoFilenames);
  assert.deepEqual((await call(recover)).data, { saved: true });
  await rejected(call, { ...upload(0), visitId: 'phase4Visit000000002' }, 'failed-precondition');
  assert.equal((await getDocs(query(collection(db, 'visits'), where('companyId', '==', 'alpha'), where('employeeUid', '==', uid)))).size, 1);
});

test('visit records and photos are visible only to their owner and active company admins', async () => {
  const photo = { action: 'photo', visitId, index: 0 };
  for (const user of [users.worker, users.admin]) {
    const result = await user.call(photo);
    assert.equal(result.data.image, png);
    assert.equal(result.data.contentType, 'image/png');
    assert.equal(result.data.filename, (await getDoc(doc(user.db, 'visits', visitId))).data().photoFilenames[0]);
    await assertFails(setDoc(doc(user.db, 'visits', visitId), { companyId: 'alpha' }));
  }
  const queryFor = db => query(collection(db, 'visits'), where('companyId', '==', 'alpha'));
  assert.equal((await getDocs(queryFor(users.admin.db))).size, 1);
  const now = Date.now();
  assert.equal((await getDocs(query(queryFor(users.admin.db),
    where('employeeUid', '==', users.worker.uid),
    where('createdAt', '>=', Timestamp.fromMillis(now - 60_000)),
    where('createdAt', '<', Timestamp.fromMillis(now + 60_000)),
    orderBy('createdAt', 'desc')))).size, 1);
  await assertFails(getDocs(queryFor(users.worker.db)));
  for (const user of [users.coworker, users.other, users.inactive]) {
    await rejected(user.call, photo, 'permission-denied');
    await assertFails(getDoc(doc(user.db, 'visits', visitId)));
  }
  const anonymous = env.unauthenticatedContext();
  await assertFails(getDoc(doc(anonymous.firestore(), 'visits', visitId)));
  for (const context of [anonymous, env.authenticatedContext(users.admin.uid), env.authenticatedContext(users.worker.uid)]) {
    const file = ref(context.storage(`gs://${bucket}`), `visitPhotos/alpha/${users.worker.uid}/${visitId}/0-${pngKey}`);
    await assertFails(getBytes(file));
    await assertFails(uploadBytes(file, Buffer.from(png, 'base64'), { contentType: 'image/png' }));
  }
});
