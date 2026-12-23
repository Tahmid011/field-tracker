// Invoked only by geofence.emulators.mjs. No direct calls to trigger handlers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
const { FENCE_PROJECT: projectId, FENCE_TARGET: host } = process.env;
assert.match(projectId, /^demo-fence-[0-9a-f]{8}$/);
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.match(host, /^127\.0\.0\.1:[1-9]\d{4}$/);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, host);
const require = createRequire(new URL('../functions/index.js', import.meta.url));
const { FieldValue, Firestore, Timestamp } = require('firebase-admin/firestore');
const db = new Firestore({ projectId, host, ssl: false });
const server = FieldValue.serverTimestamp;
const company = db.doc('companies/a');
const user = db.doc('users/worker'), attendance = db.doc('attendanceState/worker');
const zone = company.collection('zones').doc('dock');
const link = company.collection('zoneAssignments').doc('worker~dock');
const signal = company.collection('zoneSignals').doc('dock');
const stats = company.collection('zoneAssignmentStats').doc('dock');
const live = db.doc('liveLocations/worker'), state = company.collection('geofenceStates').doc('worker');
const session = { companyId: 'a', employeeUid: 'worker', shiftId: 'today' };
async function expect(ref, check, label) {
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const data = (await ref.get()).data();
    if (check(data)) { console.log('PASS', label); return data; }
    await wait(400);
  }
  assert.fail('No trigger result for ' + label);
}
const status = value => expect(state, data => data?.status === value, value);

async function checkReturnNotices(incidentId) {
  const { FENCE_AUTH, FENCE_FUNCTIONS } = process.env;
  for (const address of [FENCE_AUTH, FENCE_FUNCTIONS]) assert.match(address, /^127\.0\.0\.1:[1-9]\d{4}$/);
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, FENCE_AUTH);
  const app = require('firebase-admin/app').initializeApp({ projectId });
  const auth = require('firebase-admin/auth').getAuth(app);
  async function signIn(uid) {
    const email = uid + '@example.test', password = randomUUID();
    await auth.createUser({ uid, email, password });
    const response = await fetch('http://' + FENCE_AUTH +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(response.status, 200);
    const { idToken } = await response.json();
    assert.ok(idToken);
    return idToken;
  }
  const admin = await signIn('admin'), employee = await signIn('worker');
  await db.doc('users/admin').set({ active: true, role: 'admin', companyId: 'a', displayName: 'Test Admin' });
  async function call(token, name, fields) {
    const response = await fetch('http://' + FENCE_FUNCTIONS + '/' + projectId + '/us-central1/' + name, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ data: { companyId: 'a', ...fields } }),
    });
    const body = await response.json();
    return body.result?.status ?? body.error?.status;
  }
  const ref = { noticeId: incidentId };
  assert.equal(await call(employee, 'sendReturnNotice', { incidentId }), 'PERMISSION_DENIED');
  const message = 'অনুগ্রহ করে যোগাযোগ করুন।';
  assert.equal(await call(admin, 'sendReturnNotice', { incidentId, message }), 'SENT');
  const notice = company.collection('returnNotices').doc(incidentId);
  const sent = await notice.get();
  assert.equal(sent.get('message'), message);
  assert.equal(sent.get('senderName'), 'Test Admin');
  assert.equal(await call(admin, 'sendReturnNotice', { incidentId }), 'ALREADY_EXISTS');
  assert.equal(await call(employee, 'acknowledgeReturnNotice', ref), 'FAILED_PRECONDITION');
  assert.equal(await call(employee, 'markReturnNoticeRead', ref), 'READ');
  assert.equal((await notice.get()).get('status'), 'READ');
  assert.equal(await call(employee, 'acknowledgeReturnNotice', ref), 'ACKNOWLEDGED');
  assert.equal((await notice.get()).get('status'), 'ACKNOWLEDGED');
  const reminder = { incidentId, sequence: 1 };
  assert.equal(await call(employee, 'sendReturnReminder', reminder), 'PERMISSION_DENIED');
  assert.equal(await call(admin, 'sendReturnReminder', reminder), 'RESOURCE_EXHAUSTED');
  // Only synthetic send timestamps are aged. The actual GPS evidence stays fresh.
  await notice.update({ sentAt: Timestamp.fromMillis(Date.now() - 1801000) });
  const results = await Promise.all([1, 2].map(() => call(admin, 'sendReturnReminder', reminder)));
  assert.equal(results.filter(r => r === 'SENT').length, 1);
  const next = { noticeId: incidentId + '~1' };
  assert.equal(await call(admin, 'sendReturnReminder', { incidentId, sequence: 2 }), 'RESOURCE_EXHAUSTED');
  assert.equal(await call(employee, 'markReturnNoticeRead', next), 'READ');
  assert.equal(await call(employee, 'acknowledgeReturnNotice', next), 'ACKNOWLEDGED');
  assert.equal((await notice.parent.doc(next.noticeId).get()).get('status'), 'ACKNOWLEDGED');
  assert.equal((await notice.get()).get('status'), 'ACKNOWLEDGED');
  console.log('PASS manual reminder cooldown, concurrent send and independent receipts');
  assert.equal((await state.get()).get('status'), 'OUTSIDE');
  assert.equal((await company.collection('geofenceIncidents').doc(incidentId).get()).get('resolution'), null);
  console.log('PASS authenticated return notice callables and independent geofence status');
  await send(23.00045); // At the edge of the 50 m circle.
  await status('UNKNOWN');
  assert.equal(await call(admin, 'sendReturnReminder', { incidentId, sequence: 2 }), 'FAILED_PRECONDITION');
  assert.equal((await state.get()).get('incidentId'), incidentId);
  console.log('PASS boundary uncertainty suspends reminders without inventing a return');
}
const send = (latitude, sharingId = 'one') => live.set({
  companyId: 'a', shiftId: 'today', sharingId, latitude, longitude: 90, accuracy: 5.25,
  permissionAccuracy: 'precise', coordinateDecimals: 6,
  fixAt: Timestamp.now(), updatedAt: server(), expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
});
try {
  await db.batch().set(user, { role: 'employee', active: true, companyId: 'a' })
    .set(attendance, session)
    .set(zone, { active: true, latitude: 23, longitude: 90, radiusMeters: 50, updatedAt: server() })
    .set(stats, { count: 1 }).set(signal, { active: true, updatedAt: server() })
    .set(link, { companyId: 'a', employeeUid: 'worker', zoneId: 'dock', assignedAt: server() }).commit();
  await send(23);
  await status('INSIDE');
  await db.batch().delete(link).delete(stats).delete(signal).commit();
  await status('UNASSIGNED');
  await db.batch().set(link, { companyId: 'a', employeeUid: 'worker', zoneId: 'dock', assignedAt: server() })
    .set(stats, { count: 1 }).set(signal, { active: true, updatedAt: server() }).commit();
  await status('UNKNOWN');
  await send(23.0009);
  await status('PENDING_EXIT');
  // Move the synthetic evidence clock back five minutes, without faking trigger delivery.
  const past = Timestamp.fromMillis(Date.now() - 300000);
  await state.update({ pendingAt: past, sampleAt: past, fixAt: past });
  await send(23.0009);
  const outside = await status('OUTSIDE');
  assert.equal(outside.precisionMode, 'precise6');
  const incident = company.collection('geofenceIncidents').doc(outside.incidentId);
  await checkReturnNotices(outside.incidentId);
  await send(23);
  await status('INSIDE');
  await expect(incident, i => i?.resolution === 'RETURNED', 'return closes incident');
  await zone.update({ active: false, updatedAt: server() });
  await expect(signal, s => s?.active === false, '2B-2 zone signal');
  await status('UNASSIGNED');
  await zone.update({ active: true, updatedAt: server() });
  await status('UNKNOWN');
  await send(23);
  await status('INSIDE');
  await live.update({ sharingStoppedAt: server() });
  await status('NOT_TRACKING');
  await send(24, 'two');
  await status('PENDING_EXIT');
  await user.update({ active: false });
  await status('NOT_TRACKING');
  await user.update({ active: true });
  await send(23, 'three');
  await status('INSIDE');
  await attendance.delete();
  await status('NOT_TRACKING');
  await user.update({ companyId: 'b' });
  await expect(link, data => !data, '2B-2 transfer cleanup');
  assert.equal((await stats.get()).exists, false);
  assert.equal((await signal.get()).exists, false);
} finally {
  await db.terminate();
}
