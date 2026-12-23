import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';

const require = createRequire(new URL('../functions/index.js', import.meta.url));

export async function returnNoticeCases(t, { env, host, port, projectId }, service) {
  assert.equal(host, '127.0.0.1');
  assert.ok(port > 10000 && projectId.startsWith('demo-zones-'));
  const target = host + ':' + port;
  process.env.FIRESTORE_EMULATOR_HOST = target;
  process.env.METADATA_SERVER_DETECTION = 'none';
  const { FieldValue, Firestore, Timestamp } = require('firebase-admin/firestore');
  const { reconcile } = require('./geofenceStore');
  const { handleReturnNotice } = require('./returnNotices');
  const db = new Firestore({ projectId, host: target, ssl: false });
  t.after(() => db.terminate());
  const companyId = 'delivery', company = db.doc('companies/' + companyId);
  const notices = company.collection('returnNotices');
  const auth = { getUser: async uid => ({ disabled: uid === 'blocked' }) };
  const call = (uid, action, id, extra = {}) => handleReturnNotice({ db, auth, action, request: {
    auth: uid ? { uid, token: { auth_time: 1000 } } : undefined,
    data: { companyId, [action === 'send' || action === 'remind' ? 'incidentId' : 'noticeId']: id, ...extra },
  } });
  const profile = (uid, role, extra = {}) => db.doc('users/' + uid).set({ companyId, role, active: true, ...extra });
  await Promise.all([profile('boss', 'admin', { displayName: 'Amina' }), profile('backup', 'admin', { displayName: 'Arif' }), profile('peer', 'employee'),
    profile('blocked', 'admin'), profile('inactive', 'admin', { active: false }),
    profile('revoked', 'admin', { sessionsRevokedAt: Timestamp.now() })]);

  async function outside(uid) {
    const member = db.doc('users/' + uid), live = db.doc('liveLocations/' + uid);
    const shift = db.doc('attendanceState/' + uid);
    const state = company.collection('geofenceStates').doc(uid);
    const zone = company.collection('zones').doc(uid);
    const link = company.collection('zoneAssignments').doc(uid + '~' + uid);
    const session = { companyId, employeeUid: uid, shiftId: 'shift' };
    await db.batch().set(member, { companyId, active: true, role: 'employee' })
      .set(shift, session).set(zone, { active: true, latitude: 23, longitude: 90, radiusMeters: 500 })
      .set(link, { companyId, employeeUid: uid, zoneId: uid, assignedAt: FieldValue.serverTimestamp() }).commit();
    async function publish() {
      const written = await live.set({ companyId, shiftId: 'shift', sharingId: 'session', latitude: 24, longitude: 90,
        accuracy: 80, updatedAt: FieldValue.serverTimestamp(), fixAt: Timestamp.now(),
        expiresAt: Timestamp.fromMillis(Date.now() + 86400000) });
      await reconcile(db, companyId, uid, written.writeTime);
    }
    await publish();
    const past = Timestamp.fromMillis(Date.now() - 300000);
    await state.update({ sampleAt: past, pendingAt: past, fixAt: past });
    await publish();
    const data = (await state.get()).data();
    assert.equal(data.status, 'OUTSIDE');
    return { state, live, member, shift, zone, link, id: data.incidentId,
      incident: company.collection('geofenceIncidents').doc(data.incidentId) };
  }

  const { id, incident, state } = await outside('courier');
  const ref = notices.doc(id);
  await t.test('active same-company admins only, verified identity and strict inputs', async () => {
    await assert.rejects(call(null, 'send', id), { code: 'unauthenticated' });
    for (const uid of ['courier', 'peer', 'admin', 'inactive', 'blocked', 'revoked']) {
      await assert.rejects(call(uid, 'send', id), { code: 'permission-denied' });
    }
    await assert.rejects(call('boss', 'send', id, { companyId: 'a' }), { code: 'permission-denied' });
    for (const extra of [{ sentBy: 'fake' }, { senderName: 'fake' }, { employeeUid: 'peer' }, { status: 'READ' },
      { incidentId: 'bad/path' }, { message: '  ' }, { message: null }, { message: 'x'.repeat(501) }, { sequence: 1 }]) {
      await assert.rejects(call('boss', 'send', id, extra), { code: 'invalid-argument' });
    }
    assert.equal((await ref.get()).exists, false);
  });

  await t.test('two simultaneous senders produce exactly one private initial notice', async () => {
    const results = await Promise.allSettled(['boss','backup'].map(uid => call(uid, 'send', id)));
    assert.equal(results.filter(x => x.status === 'fulfilled' && x.value.status === 'SENT').length, 1);
    assert.equal(results.filter(x => x.reason?.code === 'already-exists').length, 1);
    const item = (await ref.get()).data();
    assert.equal(item.sentBy, results[0].status === 'fulfilled' ? 'boss' : 'backup');
    assert.equal(item.senderName, item.sentBy === 'boss' ? 'Amina' : 'Arif');
    assert.equal(item.employeeUid, 'courier');
    assert.equal(item.message, require('./returnNoticeMessage').defaultMessage);
    assert.equal(item.incidentId, id);
    assert.ok(item.sentAt instanceof Timestamp && item.sentAt.isEqual(item.updatedAt));
    assert.equal(item.readAt, null);
    assert.equal(item.acknowledgedAt, null);
    assert.deepEqual(Object.keys(item).sort(), ['acknowledgedAt','companyId','employeeId','employeeName','employeeUid','incidentId','kind',
      'message','readAt','senderName','sentAt','sentBy','sequence','status','updatedAt']);
  });

  await t.test('private delivery query, cross-company denial and immutable client access', async () => {
    for (const uid of ['courier','peer','inactive','boss','admin',null]) {
      const client = (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
      const notice = sdk.doc(client, ref.path);
      const check = uid === 'boss' || uid === 'courier' ? assertSucceeds : assertFails;
      await check(sdk.getDoc(notice));
      const inbox = sdk.query(notice.parent, sdk.where('employeeUid','==','courier'), sdk.orderBy('sentAt','desc'), sdk.limit(20));
      const page = await check(sdk.getDocs(inbox));
      const unread = sdk.query(notice.parent, sdk.where('employeeUid','==','courier'), sdk.where('status','==','SENT'));
      const unreadPage = await check(sdk.getDocs(unread));
      if (uid === 'courier') assert.deepEqual(unreadPage.docs.map(d => d.id), [id]);
      if (uid === 'boss') {
        const statuses = sdk.query(notice.parent, sdk.where(sdk.documentId(), 'in', [id, 'other']));
        assert.deepEqual((await assertSucceeds(sdk.getDocs(statuses))).docs.map(d => d.id), [id]);
      }
      if (uid === 'courier') {
        assert.equal(page.docs[0].id, id);
        await assertFails(sdk.getDocs(notice.parent));
      }
      await assertFails(sdk.updateDoc(notice, { status: 'ACKNOWLEDGED', acknowledgedAt: sdk.serverTimestamp() }));
      await assertFails(sdk.deleteDoc(notice));
      await assertFails(sdk.setDoc(sdk.doc(notice.parent, 'forged'), { employeeUid: 'courier' }));
    }
  });

  await t.test('recipient-only ordered receipts, stable retry timestamps and independent incident', async () => {
    for (const uid of ['peer', 'boss', 'admin']) for (const action of ['read', 'acknowledge']) {
      await assert.rejects(call(uid, action, id), { code: 'permission-denied' });
    }
    await assert.rejects(call('courier', 'acknowledge', id), { code: 'failed-precondition' });
    await assert.rejects(call('courier', 'read', id, { readAt: 123 }), { code: 'invalid-argument' });
    assert.equal((await call('courier', 'read', id)).status, 'READ');
    const read = await ref.get();
    await call('courier', 'read', id);
    assert.ok((await ref.get()).updateTime.isEqual(read.updateTime));
    assert.equal((await call('courier', 'acknowledge', id)).status, 'ACKNOWLEDGED');
    const ack = await ref.get();
    assert.ok(ack.get('readAt').isEqual(read.get('readAt')));
    assert.ok(ack.get('acknowledgedAt').toMillis() >= read.get('readAt').toMillis());
    for (const action of ['acknowledge','read']) assert.equal((await call('courier', action, id)).status, 'ACKNOWLEDGED');
    assert.ok((await ref.get()).updateTime.isEqual(ack.updateTime));
    assert.equal((await state.get()).get('status'), 'OUTSIDE');
    assert.equal((await incident.get()).get('resolution'), null);
    const client = env.authenticatedContext('courier').firestore();
    const previous = sdk.query(sdk.doc(client, ref.path).parent, sdk.where('employeeUid','==','courier'),
      sdk.where('status','in',['READ','ACKNOWLEDGED']), sdk.orderBy('sentAt','desc'), sdk.limit(21));
    assert.deepEqual((await assertSucceeds(sdk.getDocs(previous))).docs.map(d => d.id), [id]);
    await assert.rejects(call('boss', 'send', id), { code: 'already-exists' });
  });

  await t.test('stale, suspended, resolved and changed evidence fail closed before trigger reconciliation', async () => {
    const invalid = [
      x => x.state.update({ validUntil: Timestamp.now() }),
      x => x.state.update({ precisionMode: FieldValue.delete() }),
      x => x.state.update({ status: 'PENDING_EXIT' }),
      x => x.state.update({ status: 'UNKNOWN' }),
      x => x.state.update({ incidentId: 'another' }),
      x => x.incident.update({ resolution: 'RETURNED', resolvedAt: Timestamp.now() }),
      x => x.live.update({ sharingStoppedAt: Timestamp.now() }),
      x => x.live.update({ latitude: 23 }),
      x => x.shift.delete(),
      x => x.member.update({ active: false }),
      x => x.member.update({ companyId: 'b' }),
      x => x.zone.update({ active: false }),
      x => x.link.delete(),
    ];
    for (const [i, change] of invalid.entries()) {
      const x = await outside('recipient' + i);
      await change(x);
      await assert.rejects(call('boss', 'send', x.id), { code: 'failed-precondition' });
    }
    assert.equal((await notices.get()).size, 1);
  });

  await t.test('manual reminders serialize concurrent admins, enforce cooldown, and isolate each receipt', async () => {
    const x = await outside('runner');
    const initial = notices.doc(x.id);
    const remind = (uid, sequence, extra = {}) => call(uid, 'remind', x.id, { sequence, ...extra });
    const past = Timestamp.fromMillis(Date.now() - 1801000);
    await assert.rejects(remind('boss', 1), { code: 'failed-precondition' });
    await call('boss', 'send', x.id, { message: 'Please contact the supervisor.' });
    for (const uid of ['runner','inactive','blocked','admin']) {
      await assert.rejects(remind(uid, 1), { code: 'permission-denied' });
    }
    await assert.rejects(remind('boss', 1, { companyId: 'b' }), { code: 'permission-denied' });
    for (const sequence of [0, -1, 1.5, '1', null]) await assert.rejects(remind('boss', sequence), { code: 'invalid-argument' });
    await assert.rejects(remind('boss', 1, { message: 'replace' }), { code: 'invalid-argument' });
    await assert.rejects(remind('boss', 1), { code: 'resource-exhausted' });
    await initial.update({ sentAt: past });
    const race = await Promise.allSettled(['boss', 'backup'].map(uid => remind(uid, 1)));
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    const first = notices.doc(x.id + '~1');
    const item = (await first.get()).data();
    assert.equal(item.kind, 'REMINDER');
    assert.equal(item.incidentId, x.id);
    assert.equal(item.message, 'Please contact the supervisor.');
    assert.equal((await initial.get()).get('lastReminderAt').isEqual(item.sentAt), true);
    await assert.rejects(remind('boss', 2), { code: 'resource-exhausted' });
    await assert.rejects(call('peer', 'read', first.id), { code: 'permission-denied' });
    await call('runner', 'read', first.id);
    await call('runner', 'acknowledge', first.id);
    assert.equal((await initial.get()).get('status'), 'SENT');
    assert.equal((await x.incident.get()).get('resolution'), null);
    await initial.update({ lastReminderAt: past });
    await assert.rejects(remind('boss', 1), { code: 'aborted' });
    assert.equal((await remind('backup', 2)).noticeId, x.id + '~2');
    await initial.update({ lastReminderAt: past });
    await x.state.update({ validUntil: Timestamp.now() });
    await assert.rejects(remind('boss', 3), { code: 'failed-precondition' });
    assert.equal((await notices.doc(x.id + '~3').get()).exists, false);
  });

  await t.test('admin history and employee inbox synchronize real reminder receipts', { timeout: 30000 }, async t => {
    const uid = 'sync';
    const x = await outside(uid);
    const profile = { companyId, uid, role: 'employee', active: true };
    const client = user => ({ 'firebase/firestore': sdk, './geofenceMonitoring': service('geofenceMonitoring'),
      '../config/firebase': { firebase: { db: env.authenticatedContext(user).firestore(), auth: { currentUser: { uid: user } } } } });
    const { watchNoticePage } = service('returnHistory', client('boss'));
    const { watchUnread } = service('employeeReturns', client(uid));
    let inbox, history;
    const events = [];
    const waitFor = async condition => {
      const end = Date.now() + 5000;
      while (!condition() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 25));
      assert.ok(condition(), 'Expected verified snapshot');
    };
    const stopInbox = watchUnread(profile, feed => {
      if (feed.current) inbox = feed.unread;
      if (feed.banner) events.push(feed.banner.id);
    });
    const stopHistory = watchNoticePage(companyId, uid, 'ALL', undefined, p => { history = p?.items; }, assert.fail);
    t.after(() => { stopHistory(); stopInbox(); });
    await waitFor(() => inbox?.length === 0 && history?.length === 0);
    await call('boss','send',x.id);
    await waitFor(() => inbox?.length === 1 && history?.length === 1);
    await notices.doc(x.id).update({ sentAt: Timestamp.fromMillis(Date.now() - 1801000) });
    const { noticeId } = await call('backup','remind',x.id,{ sequence: 1 });
    await waitFor(() => inbox?.length === 2 && history?.length === 2);
    assert.deepEqual(events, [x.id, noticeId]);
    await call(uid,'read',noticeId);
    await waitFor(() => inbox?.length === 1 && history?.[0]?.status === 'READ');
    assert.equal(inbox[0].id, x.id);
    assert.ok(history[0].readAt);
    await call(uid,'acknowledge',noticeId);
    await waitFor(() => history?.[0]?.status === 'ACKNOWLEDGED');
    assert.ok(history[0].acknowledgedAt);
    assert.equal(history[1].status, 'SENT');
    assert.equal((await x.incident.get()).get('resolution'), null);
    await x.incident.update({ resolution: 'RETURNED', returnedAt: Timestamp.now(), resolvedAt: Timestamp.now() });
    await assert.rejects(call('backup', 'remind', x.id, { sequence: 2 }), { code: 'failed-precondition' });
  });

  await t.test('only the initial sender can set the message and receipts cannot edit it', async () => {
    const item = await outside('edited');
    const message = 'অনুগ্রহ করে যোগাযোগ করুন।';
    await call('boss', 'send', item.id, { message: '  ' + message + '  ' });
    await assert.rejects(call('edited', 'read', item.id, { message: 'changed' }), { code: 'invalid-argument' });
    await assert.rejects(call('backup', 'send', item.id, { message: 'changed' }), { code: 'already-exists' });
    assert.equal((await notices.doc(item.id).get()).get('message'), message);
    await notices.doc(item.id).update({ senderName: FieldValue.delete() });
    assert.equal((await call('edited', 'read', item.id)).senderName, 'Amina');
    await db.doc('users/boss').update({ companyId: 'b' });
    assert.equal((await call('edited', 'read', item.id)).senderName, undefined);
  });
}
