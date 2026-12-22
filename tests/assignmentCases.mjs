import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import * as store from 'firebase/firestore';

const require = createRequire(new URL('../functions/index.js', import.meta.url));
const { collection, doc, getDocs, getDoc, query, where, limit, documentId, setDoc, deleteDoc, updateDoc,
  serverTimestamp, GeoPoint } = store;

export async function assignmentCases(t, { env, host, port, projectId }, service) {
  assert.equal(host, '127.0.0.1');
  assert.ok(port > 10000 && projectId.startsWith('demo-zones-'));
  // The child process and project ID are allocated by isolatedDb. Never discover an existing emulator.
  const target = host + ':' + port;
  process.env.FIRESTORE_EMULATOR_HOST = target;
  process.env.METADATA_SERVER_DETECTION = 'none';
  const { Firestore } = require('firebase-admin/firestore');
  const { manageAssignments, cleanupMembership, publishZoneChange } = require('./zoneAssignments');
  const db = new Firestore({ projectId, host: target, ssl: false });
  t.after(() => db.terminate());
  const auth = { getUser: async uid => ({ disabled: uid === 'blocked' }) };
  const call = (data, uid = 'admin') => manageAssignments({ db, auth, request: {
    auth: uid ? { uid, token: { auth_time: 1000 } } : undefined, data,
  } });
  const edit = (side, id, add = [], remove = []) => ({ companyId: 'a', side, id, add, remove });
  const admin = env.authenticatedContext('admin').firestore();
  const worker = env.authenticatedContext('worker').firestore();
  const zones = 'companies/a/zones', links = 'companies/a/zoneAssignments';
  const stats = 'companies/a/zoneAssignmentStats', signals = 'companies/a/zoneSignals';
  const circle = { latitude: 23.8, longitude: 90.4, radiusMeters: 150, name: 'Dock', active: true,
    createdBy: 'admin', createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  const ids = Array.from({ length: 8 }, (_, i) => 'zone' + i);
  const employee = { companyId: 'a', role: 'employee', active: true };
  await db.doc('users/second').set(employee);
  await db.doc('users/third').set(employee);
  await db.doc('users/outsider').set({ ...employee, companyId: 'b' });
  for (const id of ids) await setDoc(doc(admin, zones, id), circle);
  await setDoc(doc(admin, zones, 'spare'), circle);
  await setDoc(doc(admin, zones, 'lot'), { name: 'Lot', active: true, type: 'polygon',
    points: [new GeoPoint(23,90), new GeoPoint(24,90), new GeoPoint(23,91)],
    createdBy: 'admin', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const version = async (uid, id) => {
    const stamp = (await getDoc(doc(admin, links, uid + '~' + id))).get('assignedAt');
    return stamp.seconds + ':' + stamp.nanoseconds;
  };
  const count = async id => (await getDoc(doc(admin, stats, id))).data()?.count ?? 0;
  const mine = () => getDocs(query(collection(worker, links), where('employeeUid', '==', 'worker')));
  const changes = keys => getDocs(query(collection(worker, signals), where(documentId(), 'in', keys), limit(8)));

  await t.test('admin-only writes, verified membership, tenant scope and metadata', async () => {
    const add = edit('employee', 'worker', ['zone0']);
    for (const uid of [null, 'worker', 'other', 'disabled', 'blocked']) await assert.rejects(call(add, uid));
    await assert.rejects(call({ ...add, assignedBy: 'other' }));
    await assert.rejects(call({ ...add, companyId: 'b' }));
    for (const id of ['outsider', 'admin', 'missing', 'a/b']) await assert.rejects(call({ ...add, id }));
    await assert.rejects(call({ ...add, add: ['zone0', 'missing'] }));
    await assert.rejects(call({ ...add, add: ['zone0', 'zone0'] }));
    await assertFails(setDoc(doc(admin, links, 'worker~zone0'), { assignedBy: 'admin' }));
    await assertFails(setDoc(doc(worker, links, 'worker~zone0'), { employeeUid: 'worker' }));
    await assertFails(setDoc(doc(admin, stats, 'zone0'), { count: 0 }));
    assert.equal((await mine()).size, 0);
    await call(add);
    await assert.rejects(call(add), { code: 'aborted' });
    const saved = (await mine()).docs[0].data();
    assert.equal(saved.assignedBy, 'admin');
    assert.equal(saved.companyId, 'a');
    assert.ok(saved.assignedAt.isEqual(saved.updatedAt));
    assert.equal(saved.points, undefined);
  });

  await t.test('multi-zone, shared zones, scoped employee geometry and protected deletion', async () => {
    await call(edit('employee', 'worker', [...ids.slice(1), 'lot']));
    await call(edit('zone', 'zone0', ['second', 'third']));
    assert.equal((await mine()).size, 9);
    assert.equal(await count('zone0'), 3);
    assert.equal((await changes(ids)).size, 8);
    await assertFails(changes(['zone0', 'spare']));
    await assertFails(getDoc(doc(worker, links, 'second~zone0')));
    await assertFails(getDocs(collection(worker, links)));
    await assertFails(getDocs(collection(worker, zones)));
    await assertFails(getDoc(doc(worker, zones, 'spare')));
    await assertFails(getDoc(doc(worker, stats, 'zone0')));
    await assertFails(getDoc(doc(env.authenticatedContext('other').firestore(), links, 'worker~zone0')));
    await assertFails(updateDoc(doc(worker, zones, 'zone0'), { name: 'Mall', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(worker, links, 'worker~zone0')));
    await assertFails(deleteDoc(doc(admin, stats, 'zone0')));
    await assertFails(deleteDoc(doc(admin, zones, 'zone0')));
    assert.equal((await getDoc(doc(worker, zones, 'lot'))).get('points').length, 3);
    assert.equal((await getDoc(doc(worker, zones, 'zone0'))).get('radiusMeters'), 150);
    const imports = { '../config/firebase': { firebase: { db: admin } }, './zoneGeometry': service('zoneGeometry'),
      'firebase/firestore': store };
    const zoneApi = service('zones', imports);
    const assignments = service('zoneAssignments', { ...imports, './zones': zoneApi });
    const records = await new Promise((resolve, reject) => {
      const stop = assignments.watchAssignments({ companyId: 'a', side: 'zone', id: 'zone0' }, rows => {
        if (rows) { stop(); resolve(rows); }
      }, () => reject(Error('Zone query failed')));
    });
    assert.deepEqual(records.map(link => link.employeeUid).sort(), ['second', 'third', 'worker']);
    const details = await new Promise((resolve, reject) => {
      const stop = zoneApi.watchAssignedDetails('a', ['zone0', 'lot'], feed => {
        if (feed.state === 'ready') { stop(); resolve(feed.records); }
        if (feed.state === 'error') { stop(); reject(Error('Zone preview failed')); }
      });
    });
    assert.deepEqual(details.map(zone => zone.name), ['Dock', 'Lot']);
    const roster = new Map(Array.from({ length: 1000 }, (_, i) => ['u' + i, '1:' + i]));
    const selection = new Set(roster.keys());
    selection.delete('u500');
    selection.add('newUser');
    assert.deepEqual(assignments.changesFor({ companyId: 'a', side: 'zone', id: 'zone0' }, roster, selection),
      edit('zone', 'zone0', ['newUser'], [{ id: 'u500', version: '1:500' }]));
  });

  await t.test('zone and employee suspension, reactivation, latest edits and stale removal', async () => {
    const zone = doc(admin, zones, 'zone1');
    await updateDoc(zone, { active: false, updatedAt: serverTimestamp() });
    await publishZoneChange(db, 'a', 'zone1');
    await assertFails(getDoc(doc(worker, zones, 'zone1')));
    assert.equal((await changes(ids)).docs.filter(d => d.get('active')).length, 7);
    await assert.rejects(call(edit('employee', 'second', ['zone1'])));
    await assertFails(deleteDoc(zone));
    await updateDoc(zone, { active: true, name: 'Renamed', updatedAt: serverTimestamp() });
    await publishZoneChange(db, 'a', 'zone1');
    assert.equal((await getDoc(doc(worker, zones, 'zone1'))).get('name'), 'Renamed');
    await db.doc('users/worker').update({ active: false });
    await assertFails(getDoc(doc(worker, zones, 'zone0')));
    await assert.rejects(call(edit('employee', 'worker', ['spare'])));
    await db.doc('users/worker').update({ active: true });
    const remove = edit('employee', 'worker', [], [{ id: 'zone1', version: await version('worker', 'zone1') }]);
    await call(remove);
    await assertFails(getDoc(doc(worker, zones, 'zone1')));
    await call(edit('zone', 'zone1', ['worker']));
    await assert.rejects(call(remove), { code: 'aborted' });
    assert.equal(await count('zone1'), 1);
  });

  await t.test('concurrent editors, employee removal, cleanup retry and unblocked deletion', async () => {
    const results = await Promise.allSettled([call(edit('zone','spare',['third'])), call(edit('employee','third',['spare']))]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await count('spare'), 1);
    await db.doc('users/third').delete();
    await cleanupMembership(db, 'third', employee, undefined);
    await cleanupMembership(db, 'third', employee, undefined);
    assert.equal(await count('spare'), 0);
    assert.equal(await count('zone0'), 2);
    await assertSucceeds(deleteDoc(doc(admin, zones, 'spare')));
    await call(edit('zone', 'zone0', [], [{ id: 'second', version: await version('second','zone0') }]));
    assert.equal(await count('zone0'), 1);
  });

  await t.test('employee feed loads only assigned geometry and follows changes, suspension and removal', async t => {
    const reads = [];
    const imports = { '../config/firebase': { firebase: { db: worker } }, './zoneGeometry': service('zoneGeometry'),
      'firebase/firestore': { ...store, getDocFromServer(ref) { reads.push(ref.id); return store.getDocFromServer(ref); } } };
    const api = service('zoneAssignments', { ...imports, './zones': service('zones', imports) });
    let feed;
    const stop = api.watchMyZones('a', 'worker', result => { feed = result; });
    t.after(stop);
    const waitFor = async predicate => {
      for (let i = 0; i < 200; i++) {
        if (feed?.state === 'ready' && predicate(feed.records)) return;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.fail('Employee feed did not converge: ' + feed?.state + ' / ' + feed?.records.length);
    };
    await waitFor(rows => rows.length === 9 && rows.some(z => z.type === 'polygon'));
    assert.equal(reads.length, 9);
    const ref = doc(admin, zones, 'zone2');
    await updateDoc(ref, { radiusMeters: 345, updatedAt: serverTimestamp() });
    await publishZoneChange(db, 'a', 'zone2');
    await waitFor(rows => rows.some(z => z.radiusMeters === 345));
    assert.deepEqual(reads.slice(9), ['zone2']);
    await updateDoc(ref, { active: false, updatedAt: serverTimestamp() });
    await publishZoneChange(db, 'a', 'zone2');
    await waitFor(rows => rows.length === 8 && rows.every(z => z.id !== 'zone2'));
    await updateDoc(ref, { active: true, updatedAt: serverTimestamp() });
    await publishZoneChange(db, 'a', 'zone2');
    await waitFor(rows => rows.length === 9);
    const current = new Map((await mine()).docs.map(link => {
      const at = link.get('assignedAt');
      return [link.get('zoneId'), at.seconds + ':' + at.nanoseconds];
    }));
    const scope = { companyId: 'a', side: 'employee', id: 'worker' };
    await call(api.changesFor(scope, current, new Set(['lot'])));
    await waitFor(rows => rows.length === 1 && rows[0].id === 'lot');
    await call(api.changesFor(scope, new Map([['lot', current.get('lot')]]), new Set()));
    await waitFor(rows => !rows.length);
    assert.equal(reads.length, 11);
  });
}
