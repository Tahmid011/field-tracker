// Run with the Auth, Firestore and Functions emulators, never a real project.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
let app, auth, db;
const tokens = {};
before(async () => {
  assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST, 'Emulators required');
  app = initializeApp({ projectId: 'demo-fieldtrack' }); auth = getAuth(app); db = getFirestore(app);
  for (const [uid, role, companyId, active] of [
    ['owner', 'admin', 'a', true], ['otherOwner', 'admin', 'b', true],
    ['worker', 'employee', 'a', true], ['inactiveOwner', 'admin', 'a', false],
  ]) {
    const email = `${uid}@example.test`;
    await auth.createUser({ uid, email, password: 'Emulator-only-password-123!' });
    await db.doc(`users/${uid}`).set({ email, displayName: uid, role, companyId, active });
    const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Emulator-only-password-123!', returnSecureToken: true }),
    });
    tokens[uid] = (await response.json()).idToken;
    assert.ok(tokens[uid]);
  }
});
after(async () => { if (app) await deleteApp(app); });
async function call(uid, data, callable = 'manageEmployee') {
  const host = process.env.FIELDTRACK_TEST_FUNCTIONS_HOST ?? '127.0.0.1:5001';
  assert.match(host, /^127\.0\.0\.1:\d+$/, 'Functions emulator must be local');
  const response = await fetch(`http://${host}/demo-fieldtrack/us-central1/${callable}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(uid ? { Authorization: `Bearer ${tokens[uid]}` } : {}) },
    body: JSON.stringify({ data }),
  });
  return response.json();
}
test('callable enforces provisioning, scope and disable/re-enable lifecycle', async () => {
  const create = { action: 'create', displayName: 'New employee', email: 'new@example.test', phoneNumber: '+8801712345678', employeeId: 'EMP-001', department: 'Sales', designation: 'Field Representative', password: 'Emulator-only-password-123!' };
  for (const uid of [null, 'worker', 'inactiveOwner']) assert.ok((await call(uid, create)).error);
  assert.ok((await call('owner', { ...create, role: 'admin' })).error);
  assert.ok((await call('owner', { ...create, companyId: 'b' })).error);
  for (const change of [{ phoneNumber: 'bad' }, { employeeId: '' }, { department: '' }, { designation: '' }, { password: 'weak' }, { email: 'invalid' }]) {
    assert.equal((await call('owner', { ...create, ...change })).error.status, 'INVALID_ARGUMENT');
  }
  const created = await call('owner', create);
  assert.ok(created.result?.uid, JSON.stringify(created));
  const uid = created.result.uid;
  const profile = (await db.doc(`users/${uid}`).get()).data();
  assert.equal(profile.role, 'employee'); assert.equal(profile.companyId, 'a');
  for (const field of ['phoneNumber', 'employeeId', 'department', 'designation']) assert.equal(profile[field], create[field]);
  assert.equal('password' in profile, false);
  assert.equal((await auth.getUser(uid)).disabled, false);
  const login = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: create.email, password: create.password, returnSecureToken: true }),
  });
  const employeeSession = await login.json();
  assert.equal(employeeSession.localId, uid, JSON.stringify(employeeSession.error));
  tokens.newEmployee = employeeSession.idToken;
  assert.equal((await call('newEmployee', { ...create, email: 'unauthorized@example.test' })).error.status, 'PERMISSION_DENIED');
  assert.equal((await auth.getUser('owner')).disabled, false);
  assert.equal((await call('owner', create)).error.status, 'ALREADY_EXISTS', 'duplicate email rejected');
  const update = { action: 'update', uid, displayName: 'Renamed', active: false };
  assert.ok((await call('otherOwner', update)).error);
  assert.ok((await call('worker', update)).error);
  assert.ok((await call('owner', { ...update, uid: 'owner' })).error, 'cannot manage admins');
  assert.ok((await call('owner', update)).result);
  assert.equal((await db.doc(`users/${uid}`).get()).data().active, false);
  assert.equal((await auth.getUser(uid)).disabled, true);
  assert.ok((await call('owner', { ...update, active: true })).result);
  assert.equal((await db.doc(`users/${uid}`).get()).data().active, true);
  assert.equal((await auth.getUser(uid)).disabled, false);
  assert.ok((await db.doc(`users/${uid}`).get()).get('sessionsRevokedAt').toMillis() > 0);
  const oldSession = await call('newEmployee', { action: 'directory' }, 'chat');
  assert.ok(['UNAUTHENTICATED', 'PERMISSION_DENIED'].includes(oldSession.error?.status));
});

test('attendance validates scope, writes server times and prevents concurrent or stale transitions', async () => {
  const employeeDetails = { displayName: 'Test Worker', employeeId: 'EMP-002', department: 'Sales', designation: 'Representative' };
  await db.doc('users/worker').update(employeeDetails);
  const location = { latitude: 23.810321, longitude: 90.412501, accuracy: 18.4 };
  const checkIn = { action: 'check-in', location };
  const attendance = (uid, data) => call(uid, data, 'recordAttendance');
  assert.equal((await attendance(null, checkIn)).error.status, 'UNAUTHENTICATED');
  assert.equal((await attendance('owner', checkIn)).error.status, 'PERMISSION_DENIED');
  assert.equal((await attendance('worker', { ...checkIn, employeeUid: 'owner' })).error.status, 'INVALID_ARGUMENT');
  assert.equal((await attendance('worker', { ...checkIn, employeeId: 'forged' })).error.status, 'INVALID_ARGUMENT');
  assert.equal((await attendance('worker', { ...checkIn, location: { ...location, accuracy: null } })).error.status, 'INVALID_ARGUMENT');
  assert.equal((await attendance('worker', { action: 'check-out', location, shiftId: 'missing' })).error.status, 'FAILED_PRECONDITION');
  const attempts = await Promise.all([attendance('worker', checkIn), attendance('worker', checkIn)]);
  assert.equal(attempts.filter(response => response.result?.shiftId).length, 1);
  assert.equal(attempts.find(response => response.error)?.error.status, 'FAILED_PRECONDITION');
  const { shiftId } = attempts.find(response => response.result).result;
  const shiftRef = db.doc(`attendance/${shiftId}`);
  const opened = (await shiftRef.get()).data();
  assert.equal(opened.companyId, 'a');
  assert.equal(opened.employeeUid, 'worker');
  assert.equal(opened.employeeName, employeeDetails.displayName);
  for (const field of ['employeeId', 'department', 'designation']) assert.equal(opened[field], employeeDetails[field]);
  assert.equal(opened.checkOutAt, null);
  assert.match(opened.day, /^\d{4}-\d{2}-\d{2}$/);
  const point = (await db.doc(`attendanceLocations/${shiftId}_check-in`).get()).data();
  assert.equal(point.latitude, 23.8103);
  assert.equal(point.accuracy, 18);
  assert.equal(point.expiresAt.toMillis() - opened.checkInAt.toMillis(), 30 * 86400000);
  const checkout = { action: 'check-out', location, shiftId };
  assert.equal((await attendance('worker', { ...checkout, shiftId: 'stale' })).error.status, 'FAILED_PRECONDITION');
  await db.doc('users/worker').update({ displayName: 'Renamed Worker', employeeId: 'EMP-003', department: 'Operations', designation: 'Lead' });
  const latestLocation = db.doc('liveLocations/worker');
  await latestLocation.set({ companyId: 'a', shiftId });
  assert.equal((await attendance('worker', checkout)).result.shiftId, shiftId);
  assert.equal((await latestLocation.get()).exists, false);
  const closed = (await shiftRef.get()).data();
  for (const field of ['employeeId', 'employeeName', 'department', 'designation']) assert.equal(closed[field], opened[field]);
  assert.equal(closed.workedSeconds, Math.floor((closed.checkOutAt.toMillis() - closed.checkInAt.toMillis()) / 1000));
  assert.equal((await db.doc('attendanceState/worker').get()).exists, false);
  assert.equal((await attendance('worker', checkout)).error.status, 'FAILED_PRECONDITION');
  assert.equal((await attendance('worker', checkIn)).error.status, 'FAILED_PRECONDITION');
});
