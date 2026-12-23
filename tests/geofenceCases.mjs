import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import * as client from 'firebase/firestore';

const require = createRequire(new URL('../functions/index.js', import.meta.url));

export async function geofenceCases(t, { env, host, port, projectId }) {
  assert.equal(host, '127.0.0.1');
  assert.ok(port > 10000 && projectId.startsWith('demo-zones-'));
  const target = host + ':' + port;
  process.env.FIRESTORE_EMULATOR_HOST = target;
  process.env.METADATA_SERVER_DETECTION = 'none';
  const { FieldValue, Firestore, GeoPoint, Timestamp } = require('firebase-admin/firestore');
  const { reconcile, currentStatus, zoneChanged } = require('./geofenceStore');
  const db = new Firestore({ projectId, host: target, ssl: false });
  t.after(() => db.terminate());
  const company = db.doc('companies/a');
  const user = db.doc('users/driver'), shift = db.doc('attendanceState/driver');
  const live = db.doc('liveLocations/driver'), state = company.collection('geofenceStates').doc('driver');
  const incidents = company.collection('geofenceIncidents');
  const session = { employeeUid: 'driver', companyId: 'a', shiftId: 'work' };
  const zone = company.collection('zones').doc('yard'), link = company.collection('zoneAssignments').doc('driver~yard');
  const fields = { employeeUid: 'driver', companyId: 'a', zoneId: 'yard', assignedAt: FieldValue.serverTimestamp() };
  await db.batch().set(user, { role: 'employee', companyId: 'a', active: true }).set(shift, session)
    .set(zone, { active: true, latitude: 23, longitude: 90, radiusMeters: 900 })
    .set(link, fields).commit();
  const sync = version => reconcile(db, 'a', 'driver', version);
  const get = async () => (await state.get()).data();
  async function send(latitude, patch = {}, repeats = 1) {
    const result = await live.set({ companyId: 'a', shiftId: 'work', sharingId: 's1', latitude,
      longitude: 90, accuracy: 80, fixAt: Timestamp.now(), updatedAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000), ...patch });
    await Promise.all(Array.from({ length: repeats }, () => sync(result.writeTime)));
    return get();
  }
  const age = async () => {
    const past = Timestamp.fromMillis(Date.now() - 300000);
    await state.update({ sampleAt: past, fixAt: past, pendingAt: past });
    return past;
  };
  await t.test('client can supply a recent fix and a scoped stop only', async () => {
    const employee = env.authenticatedContext('driver').firestore();
    const ref = client.doc(employee, live.path);
    const point = { companyId: 'a', shiftId: 'work', latitude: 23.000123, longitude: 90.000456, accuracy: 4.375,
      permissionAccuracy: 'precise', coordinateDecimals: 6,
      updatedAt: client.serverTimestamp(), fixAt: client.Timestamp.now(), sharingId: 's1',
      expiresAt: client.Timestamp.fromMillis(Date.now() + 86400000) };
    for (const bad of [{ fixAt: client.Timestamp.fromMillis(0) }, { sharingId: 'bad/id' },
      { permissionAccuracy: 'fake' }, { coordinateDecimals: 3 }, { coordinateDecimals: '6' },
      { accuracy: -1 }, { latitude: 90.000001 },
      { fixAt: client.Timestamp.fromMillis(Date.now() + 120000) }, { shiftId: 'wrong' }]) {
      await assertFails(client.setDoc(ref, { ...point, ...bad }));
    }
    const { permissionAccuracy, coordinateDecimals, fixAt, sharingId, ...legacy } = point;
    await assertFails(client.setDoc(ref, { ...legacy, coordinateDecimals, fixAt, sharingId }));
    await assertSucceeds(client.setDoc(ref, point));
    const stored = (await live.get()).data();
    assert.equal(stored.coordinateDecimals, 6);
    assert.deepEqual([stored.latitude, stored.longitude, stored.accuracy, stored.permissionAccuracy],
      [23.000123, 90.000456, 4.375, 'precise']);
    await sync((await live.get()).updateTime);
    assert.equal((await get()).status, 'INSIDE');
    const stop = { sharingId: 's1', sharingStoppedAt: client.serverTimestamp() };
    await assertFails(client.updateDoc(ref, { ...stop, sharingId: 'other' }));
    await assertFails(client.updateDoc(ref, { ...stop, latitude: 27 }));
    await assertFails(client.updateDoc(client.doc(env.authenticatedContext('admin').firestore(), live.path), stop));
    await assertSucceeds(client.updateDoc(ref, stop));
    await sync((await live.get()).updateTime);
    assert.equal((await get()).status, 'NOT_TRACKING');
    // A separate shift can still publish a legacy record with no permission or fix metadata.
    await shift.update({ shiftId: 'legacy' });
    await assertFails(client.setDoc(ref, { ...legacy, shiftId: 'legacy', coordinateDecimals, permissionAccuracy }));
    await assertSucceeds(client.setDoc(ref, { ...legacy, shiftId: 'legacy', latitude: 23, longitude: 90, accuracy: 80 }));
    await shift.update({ shiftId: 'work' });
  });
  await t.test('parallel and out-of-order deliveries create one incident, uncertainty suspends, return resolves once', async () => {
    const pending = await send(24, {}, 3);
    assert.equal(pending.status, 'PENDING_EXIT');
    const oldVersion = (await live.get()).updateTime;
    assert.equal((await send(24, { fixAt: pending.fixAt })).sampleAt.isEqual(pending.sampleAt), true);
    await age();
    const outside = await send(24, {}, 3);
    assert.equal(outside.status, 'OUTSIDE');
    await sync(oldVersion);
    assert.equal((await send(24)).incidentId, outside.incidentId);
    assert.equal((await incidents.get()).size, 1);
    assert.equal(currentStatus(outside, outside.validUntil.toMillis()), 'UNKNOWN');
    assert.equal((await send(24, { accuracy: 900 })).status, 'UNKNOWN');
    assert.equal((await send(24)).status, 'PENDING_EXIT');
    await age();
    assert.equal((await send(24)).incidentId, outside.incidentId);
    const returned = await send(23);
    assert.equal(returned.status, 'INSIDE');
    assert.equal(returned.incidentId, null);
    const incident = (await incidents.doc(outside.incidentId).get()).data();
    assert.equal(incident.resolution, 'RETURNED');
    assert.equal(incident.durationMs, returned.sampleAt.toMillis() - outside.confirmedAt.toMillis());
    for (const doc of [returned, incident]) assert.ok(!('latitude' in doc || 'longitude' in doc || 'points' in doc));
  });
  await t.test('admin read only, employee, inactive, anonymous and cross-company access denied', async () => {
    for (const uid of ['admin', 'driver', 'disabled', 'other', null]) {
      const sdk = (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
      for (const path of [state.path, (await incidents.get()).docs[0].ref.path]) {
        const ref = client.doc(sdk, path);
        const check = uid === 'admin' ? assertSucceeds : assertFails;
        await check(client.getDoc(ref));
        await check(client.getDocs(ref.parent));
        await assertFails(client.setDoc(ref, { status: 'INSIDE' }));
        await assertFails(client.deleteDoc(ref));
      }
    }
  });
  await t.test('deactivation, reassignment, invalidation of cached boundaries, session changes and missing GPS', async () => {
    await send(24);
    await age();
    const second = await send(24);
    assert.equal((await incidents.get()).size, 2);
    await zone.update({ active: false });
    await zoneChanged(db, 'a', 'yard');
    assert.equal((await get()).status, 'UNASSIGNED');
    const ended = (await incidents.doc(second.incidentId).get()).data();
    assert.equal(ended.resolution, 'UNASSIGNED');
    assert.equal(ended.returnedAt, null);
    await zone.update({ active: true });
    await sync();
    assert.equal((await get()).status, 'UNKNOWN');
    assert.equal((await send(24)).status, 'PENDING_EXIT');
    await link.delete();
    await sync();
    assert.equal((await get()).status, 'UNASSIGNED');
    const unchanged = (await state.get()).updateTime;
    await send(24);
    assert.ok((await state.get()).updateTime.isEqual(unchanged));
    await zone.set({ active: true, type: 'polygon', points: [[23,89],[23,91],[25,91],[25,89]].map(p => new GeoPoint(...p)) });
    await link.set(fields);
    await sync();
    assert.equal((await get()).status, 'UNKNOWN');
    assert.equal((await send(24)).status, 'INSIDE');
    await zone.update({ points: [[23,89],[25,91],[25,89],[23,91]].map(p => new GeoPoint(...p)) });
    assert.equal((await send(24)).status, 'UNKNOWN');
    await zone.set({ active: true, latitude: 23, longitude: 90, radiusMeters: 900 });
    await send(24);
    await age();
    assert.equal((await send(24, { sharingId: 's2' })).status, 'PENDING_EXIT');
    assert.equal((await send(24, { fixAt: null })).status, 'UNKNOWN');
    assert.equal((await send(24, { sharingId: null })).status, 'NOT_TRACKING');
  });
  await t.test('skipped intermediate GPS event invalidates otherwise qualifying evidence', async () => {
    await send(24);
    await age();
    const missed = await live.update({ accuracy: 750, updatedAt: FieldValue.serverTimestamp() });
    const next = await live.update({ accuracy: 80, updatedAt: FieldValue.serverTimestamp(), fixAt: Timestamp.now() });
    await reconcile(db, 'a', 'driver', next.writeTime, missed.writeTime);
    assert.equal((await get()).status, 'PENDING_EXIT');
  });
  await t.test('mixed grids restart exit confirmation and reuse an open incident until reliable return', async () => {
    await zone.update({ radiusMeters: 50 });
    const precise = { permissionAccuracy: 'precise', coordinateDecimals: 6, accuracy: 5 };
    const count = (await incidents.get()).size;
    assert.equal((await send(24)).status, 'PENDING_EXIT');
    await age();
    const changed = await send(23.0009, precise);
    assert.equal(changed.precisionMode, 'precise6');
    assert.equal(changed.status, 'PENDING_EXIT');
    assert.equal(changed.incidentId, null);
    assert.equal((await incidents.get()).size, count);
    const firstPreciseAt = await age();
    const confirmed = await send(23.0009, precise);
    assert.equal(confirmed.status, 'OUTSIDE');
    assert.ok(confirmed.firstOutsideAt.isEqual(firstPreciseAt));
    const ref = incidents.doc(confirmed.incidentId);
    assert.equal((await send(23.00045, precise)).status, 'UNKNOWN');
    assert.equal((await send(23, { ...precise, permissionAccuracy: 'approximate' })).status, 'UNKNOWN');
    assert.equal((await ref.get()).get('resolution'), null);
    assert.equal((await send(23.0009, precise)).status, 'PENDING_EXIT');
    await age();
    assert.equal((await send(23.0009, precise)).incidentId, confirmed.incidentId);
    assert.equal((await incidents.get()).size, count + 1);
    assert.equal((await send(23, precise)).status, 'INSIDE');
    assert.equal((await ref.get()).get('resolution'), 'RETURNED');
  });
  await t.test('checkout, deactivation and company change never manufacture a return', async () => {
    for (const [reason, end] of [
      ['SHARING_ENDED', () => live.update({ sharingStoppedAt: FieldValue.serverTimestamp() })],
      ['CHECKED_OUT', () => shift.delete()], ['INACTIVE', () => user.update({ active: false })],
      ['MEMBERSHIP_ENDED', () => user.update({ companyId: 'b' })],
    ]) {
      await user.update({ active: true, companyId: 'a' });
      await shift.set(session);
      await send(24);
      await age();
      const outside = await send(24);
      await end();
      await sync();
      assert.equal((await get()).status, 'NOT_TRACKING');
      const stopped = (await incidents.doc(outside.incidentId).get()).data();
      assert.equal(stopped.resolution, reason);
      assert.equal(stopped.returnedAt, null);
      await sync((await live.get()).updateTime);
      assert.equal((await get()).status, 'NOT_TRACKING');
    }
    assert.equal((await db.doc('companies/b/geofenceStates/driver').get()).exists, false);
  });
}
