import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, orderBy, query, setDoc, Timestamp, where } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { unzipSync } from 'fflate';
import { createRequire } from 'node:module';
import { cleanup, runQueue } from '../functions/photoExports.js';

const projectId = 'demo-fieldtrack-visits';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const port = Number(process.env.FIELDTRACK_VISITS_FUNCTIONS_PORT ?? 15001);
const password = 'test-password-not-for-deployment';
const bucket = `${projectId}.appspot.com`;
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLZ0AAAAASUVORK5CYII=';
const pngKey = createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex');
const thumbnail = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAf/AABEIAAIAAwMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APlev8Hz/rIP/9k='; // synthetic 3 x 2 JPEG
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
  const options = { timeout: 240000 }; // Include Windows emulator worker startup.
  return { uid, auth, call: httpsCallable(functions, 'storeVisit', options), exportJob: httpsCallable(functions, 'storePhotoExport', options),
    db: env.authenticatedContext(uid).firestore() };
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
  for (const placeName of [{ latitude: 1 }, ['Dhaka'], 'x'.repeat(161), 'Dhaka\u202eFake', 'Dhaka\nBangladesh']) {
    await rejected(call, submit({ placeName }), 'invalid-argument');
  }
  await rejected(call, submit({ location: { latitude: 91, longitude: 0, accuracy: 5 } }), 'invalid-argument');
  const recover = { action: 'recoverUpload', visitId, shiftId, index: 0 };
  assert.deepEqual((await call(recover)).data, { saved: false, photoKey: null });
  assert.equal((await call(upload(0))).data.photoKey, pngKey);
  assert.deepEqual((await call(recover)).data, { saved: false, photoKey: pngKey });
  assert.equal((await call(upload(0))).data.photoKey, pngKey);
  // A retry after a lost response cannot replace the earlier bytes.
  assert.notEqual((await call(upload(0, Buffer.concat([Buffer.from(png, 'base64'), Buffer.from('retry')]).toString('base64')))).data.photoKey, pngKey);
  await rejected(call, submit(), 'failed-precondition');
  const previewUpload = { ...upload(1), thumbnail };
  const large = Buffer.from(thumbnail, 'base64');
  large.writeUInt16BE(321, large.indexOf(Buffer.from([255,192])) + 7);
  for (const invalid of [png, large.toString('base64'), thumbnail.repeat(70)]) {
    await rejected(call, { ...previewUpload, thumbnail: invalid }, 'invalid-argument');
  }
  await call(previewUpload);
  assert.deepEqual((await call({ ...recover, index: 1 })).data, { saved: false, photoKey: pngKey });
  const started = Date.now();
  const location = { latitude: 23.81091267, longitude: 90.36748932, accuracy: 4.375 };
  const results = await Promise.all([1, 2].map(() => call(submit({
    location, placeName: '  Mirpur-10,   Dhaka, Bangladesh  ',
    employeeId: 'Spoof', photoFilenames: ['fake.jpg'], createdAt: 0,
  }))));
  assert.ok(results.every(result => result.data.saved));
  const visit = (await getDoc(doc(db, 'visits', visitId))).data();
  assert.equal(visit.storeName, 'Mirpur Market');
  assert.equal(visit.address, 'Mirpur, Dhaka');
  assert.equal(visit.placeName, 'Mirpur-10, Dhaka, Bangladesh');
  assert.deepEqual(visit.location, location);
  assert.equal(visit.companyId, 'alpha');
  assert.equal(visit.employeeUid, uid);
  assert.equal(visit.employeeId, 'EMP-42');
  assert.equal(visit.employeeName, 'Worker');
  assert.equal(visit.shiftId, shiftId);
  assert.ok(visit.createdAt.toMillis() >= started - 1000);
  assert.deepEqual(visit.photoTypes, ['image/png', 'image/png']);
  assert.deepEqual(visit.photoThumbnails, [false, true]);
  assert.match(visit.photoFilenames[0], /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_EMP-42_MirpurMarket_phase4Visit000000001_01\.png$/);
  assert.equal(visit.photoFilenames[1], visit.photoFilenames[0].replace('_01.', '_02.'));
  await env.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), 'attendance', shiftId), {
    companyId: 'alpha', employeeUid: uid, checkOutAt: new Date(),
  }));
  assert.equal((await call(submit({ storeName: 'Changed', placeName: 'Changed' }))).data.saved, true);
  assert.equal((await getDoc(doc(db, 'visits', visitId))).data().placeName, visit.placeName);
  assert.deepEqual((await getDoc(doc(db, 'visits', visitId))).data().photoFilenames, visit.photoFilenames);
  assert.deepEqual((await call(recover)).data, { saved: true });
  await rejected(call, { ...upload(0), visitId: 'phase4Visit000000002' }, 'failed-precondition');
  assert.equal((await getDocs(query(collection(db, 'visits'), where('companyId', '==', 'alpha'), where('employeeUid', '==', uid)))).size, 1);
});

test('visit records and photos are visible only to their owner and active company admins', async () => {
  const photo = { action: 'photo', visitId, index: 0 };
  const preview = { action: 'thumbnail', visitId, index: 1 };
  for (const user of [users.worker, users.admin]) {
    const saved = (await getDoc(doc(user.db, 'visits', visitId))).data();
    assert.equal(saved.placeName, 'Mirpur-10, Dhaka, Bangladesh');
    assert.equal(saved.location.latitude, 23.81091267);
    assert.deepEqual((await user.call(preview)).data, { image: thumbnail, contentType: 'image/jpeg' });
    await rejected(user.call, { ...preview, index: 0 }, 'not-found');
    await rejected(user.call, { ...preview, index: 2 }, 'not-found');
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
    await rejected(user.call, preview, 'permission-denied');
    await rejected(user.call, photo, 'permission-denied');
    await assertFails(getDoc(doc(user.db, 'visits', visitId)));
  }
  const anonymous = env.unauthenticatedContext();
  await assertFails(getDoc(doc(anonymous.firestore(), 'visits', visitId)));
  for (const context of [anonymous, env.authenticatedContext(users.admin.uid), env.authenticatedContext(users.worker.uid)]) {
    const file = ref(context.storage(`gs://${bucket}`), `visitPhotos/alpha/${users.worker.uid}/${visitId}/0-${pngKey}`);
    const thumb = ref(context.storage(`gs://${bucket}`), `visitPhotos/alpha/${users.worker.uid}/${visitId}/thumbs/1-${pngKey}.jpg`);
    await assertFails(getBytes(thumb));
    await assertFails(uploadBytes(thumb, Buffer.from(thumbnail, 'base64'), { contentType: 'image/jpeg' }));
    await assertFails(getBytes(file));
    await assertFails(uploadBytes(file, Buffer.from(png, 'base64'), { contentType: 'image/png' }));
  }
});

test('private photo exports paginate tied timestamps, enforce ownership and clean only expired archives', async () => {
  const require = createRequire(new URL('../functions/index.js', import.meta.url));
  const { initializeApp, deleteApp } = require('firebase-admin/app');
  const server = initializeApp({ projectId, storageBucket: bucket });
  const services = { auth: require('firebase-admin/auth').getAuth(server),
    db: require('firebase-admin/firestore').getFirestore(server), bucket: require('firebase-admin/storage').getStorage(server).bucket() };
  const { admin, worker, other, inactive, coworker } = users;
  const peer = await session('Peer', 'admin', 'alpha');
  const date = n => new Date(Date.now() + 21600000 - n * 86400000).toISOString().slice(0, 10);
  const start = { action: 'start', start: date(0), end: date(0), employeeUid: worker.uid };
  const call = async data => (await admin.exportJob(data)).data;
  const download = async (user, id, part = 1) => fetch('http://127.0.0.1:' + port + '/' + projectId +
    '/us-central1/downloadPhotoExport?id=' + id + '&part=' + part, {
    headers: user ? { Authorization: 'Bearer ' + await user.auth.currentUser.getIdToken() } : {},
  });
  try {
    for (const user of [worker, other, inactive]) await rejected(user.exportJob, start, 'permission-denied');
    await rejected(admin.exportJob, { ...start, start: date(90) }, 'invalid-argument');
    const job = await call(start);
    await assertFails(getDoc(doc(admin.db, 'storePhotoExports', job.id)));
    await rejected(peer.exportJob, { action: 'cancel', id: job.id }, 'permission-denied');
    assert.equal((await download(admin, job.id)).status, 403);
    const ready = await call({ action: 'advance', id: job.id });
    assert.equal(ready.state, 'ready');
    assert.equal(ready.photos, 2);
    assert.equal(ready.parts, 1);
    for (const user of [null, worker, other, peer, inactive]) assert.equal((await download(user, job.id)).status, 403);
    assert.equal((await download(admin, job.id, 2)).status, 403);
    const file = ref(env.authenticatedContext(admin.uid).storage('gs://' + bucket), 'privatePhotoExports/' + job.id + '/1.zip');
    await assertFails(getBytes(file));
    const response = await download(admin, job.id);
    assert.equal(response.status, 200);
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const paths = Object.keys(zip).filter(path => path.endsWith('.png'));
    assert.equal(Object.keys(zip).length, 3); // two main photos plus manifest
    assert.ok(!Object.keys(zip).some(path => path.includes('thumbs') || path.endsWith('.jpg')));
    assert.equal(paths.length, 2);
    assert.ok(paths[0].startsWith('FieldTrack_StorePhotos/Worker_EMP-42/'));
    assert.equal(Buffer.from(zip[paths[0]]).toString('base64'), png);
    const profile = services.db.doc('users/' + admin.uid);
    await profile.update({ active: false });
    assert.equal((await download(admin, job.id)).status, 403);
    await profile.update({ active: true });
    await call({ action: 'cancel', id: job.id });
    assert.equal((await download(admin, job.id)).status, 403);

    const batch = services.db.batch();
    for (let i = 0; i < 53; i++) {
      batch.create(services.db.collection('visits').doc(), {
        employeeUid: i === 0 ? worker.uid : coworker.uid, companyId: i === 52 ? 'beta' : 'alpha', storeName: 'Older Store',
        employeeName: i === 0 ? 'Earlier Name' : 'Worker', employeeId: 'EMP-42',
        createdAt: new Date(date(i === 51 ? 90 : 89) + 'T00:00:00+06:00'),
        photoTypes: ['image/jpeg'], photoKeys: ['a'.repeat(64)],
      });
    }
    await batch.commit();
    const all = await call({ ...start, employeeUid: '', start: date(89) });
    await rejected(admin.exportJob, start, 'already-exists');
    const jobRef = services.db.doc('storePhotoExports/' + all.id);
    await jobRef.update({ due: Date.now() + 600000 });
    await runQueue(services);
    assert.equal((await jobRef.get()).data().parts, 0);
    await jobRef.update({ due: Date.now() - 1 });
    await runQueue(services);
    const result = await call({ action: 'status' });
    assert.equal(result.state, 'ready');
    assert.equal(result.visits, 52);
    assert.equal(result.missing, 51);
    assert.equal(result.parts, 2);
    const folders = (await jobRef.collection('folders').get()).docs.map(s => s.data()).filter(f => f.uid);
    assert.equal(folders.find(f => f.uid === worker.uid).name, 'Worker_EMP-42');
    assert.match(folders.find(f => f.uid === coworker.uid).name, /^Worker_EMP-42~[a-f0-9]{16}$/);
    const second = await download(admin, all.id, 2);
    const manifest = unzipSync(new Uint8Array(await second.arrayBuffer()))['FieldTrack_StorePhotos/manifest.csv'];
    assert.equal(Buffer.from(manifest).toString().match(/missing or expired/g).length, 2);
    await cleanup(services, Date.now() + 660000);
    assert.ok((await services.db.doc('storePhotoExports/' + job.id).collection('folders').get()).empty);
    assert.equal((await services.bucket.file('privatePhotoExports/' + job.id + '/1.zip').exists())[0], false);
    assert.equal((await download(admin, all.id)).status, 200);
    await services.db.doc('storePhotoExports/' + all.id).update({ expires: Date.now() - 1 });
    assert.equal((await download(admin, all.id)).status, 403);
    const cancelled = await call(start);
    await call({ action: 'cancel', id: cancelled.id });
    await runQueue(services);
    assert.equal((await services.db.doc('storePhotoExports/' + cancelled.id).get()).data().parts, 0);
    assert.equal((await worker.call({ action: 'photo', visitId, index: 0 })).data.image, png);
    // Synthetic parent only. A retained visit must not expose a deleted photo's preview.
    assert.equal(process.env.GCLOUD_PROJECT, 'demo-fieldtrack-visits');
    assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:19199');
    const folder = `visitPhotos/alpha/${worker.uid}/${visitId}/`;
    const thumb = services.bucket.file(folder + 'thumbs/1-' + pngKey + '.jpg');
    assert.ok((await thumb.exists())[0]);
    await services.bucket.file(folder + '1-' + pngKey).delete();
    await rejected(worker.call, { action: 'thumbnail', visitId, index: 1 }, 'not-found');
    for (let n = 0; n < 90 && (await thumb.exists())[0]; n++) await new Promise(r => setTimeout(r, 1000));
    assert.equal((await thumb.exists())[0], false, 'Storage deletion event removed the paired thumbnail');
  } finally {
    await deleteApp(server);
  }
});

test('employee expense submissions, corrections, audit security and company pagination', async () => {
  const { checkExpenses } = await import('./expenses.integration.mjs');
  await checkExpenses(env, users);
});
