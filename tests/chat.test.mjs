import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { getBytes, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

const projectId = 'demo-fieldtrack-chat';
const bucket = `${projectId}.appspot.com`;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const password = 'isolated-test-password';
const apps = [];
const users = {};
let env;

async function user(name, role, companyId, active = true) {
  const email = `${name}@example.test`;
  const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, await response.clone().text());
  const { localId: uid } = await response.json();
  await env.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), 'users', uid), {
    role, companyId, active, displayName: name, employeeId: `ID-${name}`, email, phoneNumber: 'private-phone',
  }));
  const app = initializeApp({ projectId, apiKey: 'fake-key' }, name);
  apps.push(app);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, password);
  const functions = getFunctions(app);
  connectFunctionsEmulator(functions, '127.0.0.1', 15001);
  return { uid, name, db: env.authenticatedContext(uid).firestore(), call: httpsCallable(functions, 'chat', { timeout: 180_000 }) };
}

before(async () => {
  assert.ok(authHost && process.env.FIRESTORE_EMULATOR_HOST, 'Use the isolated chat emulator suite.');
  env = await initializeTestEnvironment({ projectId });
  await Promise.all([
    ['admin', 'admin', 'a'], ['otherAdmin', 'admin', 'a'], ['alice', 'employee', 'a'], ['bob', 'employee', 'a'],
    ['carol', 'employee', 'a'], ['other', 'employee', 'b'], ['inactive', 'employee', 'a', false],
  ].map(async ([name, role, company, active]) => { users[name] = await user(name, role, company, active); }));
});

after(async () => {
  await env?.cleanup();
  await Promise.all(apps.map(deleteApp));
});

const rooms = (user, kind, company = 'a') => collection(user.db, 'companies', company, kind === 'private' ? 'privateChats' : 'chatGroups');
const room = (user, kind, id, company = 'a') => doc(rooms(user, kind, company), id);
const messages = (user, kind, id) => collection(room(user, kind, id), 'messages');
const notifications = (user, kind, id, owner = user.uid, company = 'a') =>
  collection(room(user, kind, id, company), 'notificationReaders', owner, 'items');
const receipt = (user, kind, id, owner = user.uid) => doc(user.db, 'companies', 'a', 'chatReaders', owner, 'rooms', `${kind}-${id}`);
const rejectCode = (user, payload, code) => assert.rejects(user.call(payload), error => error.code === `functions/${code}`);
const open = peerUid => ({ action: 'openPrivate', peerUid });
const outgoing = (kind, roomId, user, text = 'Hello') => ({ action: 'send', kind, roomId, messageId: doc(messages(user, kind, roomId)).id, text });
const createGroup = owner => ({
  name: 'Field team', description: 'Store visits', roles: { [owner.uid]: 'companyAdmin' }, memberUids: [owner.uid],
  ownerUid: owner.uid, memberChangeUid: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), archivedAt: null,
});

function patchRoster(ref, roles, target) {
  return updateDoc(ref, { roles, memberUids: Object.keys(roles), memberChangeUid: target, updatedAt: serverTimestamp() });
}

function changeMember(user, groupId, uid, role) {
  const ref = room(user, 'group', groupId);
  return runTransaction(user.db, async tx => {
    const roles = { ...(await tx.get(ref)).get('roles') };
    if (role) roles[uid] = role;
    else delete roles[uid];
    tx.update(ref, { roles, memberUids: Object.keys(roles), memberChangeUid: uid, updatedAt: serverTimestamp() });
  });
}

function waitForMessage(source) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(new Error('Message listener timed out.')); }, 30_000);
    const stop = onSnapshot(source, snapshot => {
      if (snapshot.metadata.fromCache || snapshot.empty) return;
      clearTimeout(timer);
      stop();
      resolve(snapshot.docs[0].data());
    }, error => { clearTimeout(timer); stop(); reject(error); });
  });
}

test('private chat is unique, participant-only, live and idempotent', async () => {
  const { alice, bob, admin, carol, other, inactive } = users;
  await assertFails(getDocs(collection(alice.db, 'users')));
  const { data: { coworkers } } = await alice.call({ action: 'directory' });
  assert.deepEqual(coworkers.map(person => person.displayName).sort(), ['alice', 'bob', 'carol']);
  assert.deepEqual(coworkers.find(person => person.uid === bob.uid), { uid: bob.uid, displayName: 'bob', employeeId: 'ID-bob' });
  for (const target of [admin, other, inactive]) await rejectCode(alice, open(target.uid), 'permission-denied');
  await rejectCode(admin, open(alice.uid), 'permission-denied');
  const [first, second] = await Promise.all([alice.call(open(bob.uid)), bob.call(open(alice.uid))]);
  const { id } = first.data;
  assert.equal(second.data.id, id);
  const myRooms = query(rooms(alice, 'private'), where('participants', 'array-contains', alice.uid));
  assert.equal((await getDocs(myRooms)).size, 1);
  await assertFails(getDocs(rooms(alice, 'private')));
  for (const nonmember of [admin, carol, other]) {
    await assertFails(getDoc(room(nonmember, 'private', id)));
    await assertFails(getDocs(messages(nonmember, 'private', id)));
    await rejectCode(nonmember, outgoing('private', id, nonmember), 'permission-denied');
  }
  const latest = query(messages(bob, 'private', id), orderBy('sequence', 'desc'), limit(1));
  const live = waitForMessage(latest);
  const payload = outgoing('private', id, alice, 'First private note');
  const results = await Promise.all([alice.call(payload), alice.call(payload)]);
  const messageId = results[0].data.id;
  assert.equal(results[1].data.id, messageId);
  const message = await live;
  assert.equal(message.text, payload.text);
  assert.equal(message.senderUid, alice.uid);
  assert.equal(message.senderName, alice.name);
  assert.ok(message.createdAt instanceof Timestamp);
  const bobReceipt = receipt(bob, 'private', id);
  assert.equal((await getDoc(bobReceipt)).get('received'), 1);
  assert.equal((await getDoc(receipt(alice, 'private', id))).exists(), false);
  await assertFails(updateDoc(receipt(alice, 'private', id, bob.uid), { readThrough: 1 }));
  await assertFails(updateDoc(bobReceipt, { received: 20 }));
  await assertFails(updateDoc(bobReceipt, { readThrough: 2 }));
  await updateDoc(bobReceipt, { readThrough: 1 });
  await assertFails(updateDoc(bobReceipt, { readThrough: 0 }));
  await assertFails(updateDoc(doc(messages(alice, 'private', id), messageId), { text: 'Edited' }));
  await assertFails(setDoc(doc(messages(alice, 'private', id)), { senderUid: bob.uid }));
  await rejectCode(alice, { ...payload, senderUid: bob.uid }, 'invalid-argument');
  await rejectCode(alice, { ...payload, text: 'x'.repeat(2001) }, 'invalid-argument');
  await alice.call(outgoing('private', id, alice, 'Second'));
  assert.equal((await getDocs(latest)).docs[0].get('text'), 'Second');
  const history = query(messages(bob, 'private', id), orderBy('sequence', 'desc'), limit(2));
  assert.deepEqual((await getDocs(history)).docs.map(record => record.get('text')), ['Second', payload.text]);
  assert.equal((await getDoc(bobReceipt)).get('received'), 2);
  const movePeer = company => env.withSecurityRulesDisabled(context =>
    updateDoc(doc(context.firestore(), 'users', bob.uid), { companyId: company }));
  await movePeer('b');
  try {
    await assertFails(getDocs(messages(bob, 'private', id)));
    await rejectCode(alice, outgoing('private', id, alice), 'failed-precondition');
    assert.equal((await alice.call(payload)).data.id, messageId);
  } finally {
    await movePeer('a');
  }
});

test('group roles enforce scoped management, protected managers, moderation and archive', async () => {
  const { admin, otherAdmin, alice, bob, carol, other, inactive } = users;
  const ref = doc(rooms(admin, 'group'));
  const { id } = ref;
  const adminRoles = { [admin.uid]: 'companyAdmin' };
  await assertFails(setDoc(room(alice, 'group', id), createGroup(alice)));
  await assertFails(setDoc(room(admin, 'group', id, 'b'), createGroup(admin)));
  await setDoc(ref, createGroup(admin));
  await assertFails(getDocs(rooms(alice, 'group')));
  await assertFails(getDoc(room(other, 'group', id)));
  await assertFails(getDocs(messages(otherAdmin, 'group', id)));
  await rejectCode(otherAdmin, outgoing('group', id, otherAdmin), 'permission-denied');
  await assertFails(patchRoster(ref, { ...adminRoles, [other.uid]: 'member' }, other.uid));
  await assertFails(patchRoster(ref, { ...adminRoles, [inactive.uid]: 'member' }, inactive.uid));
  await assertFails(patchRoster(ref, { ...adminRoles, [otherAdmin.uid]: 'companyAdmin' }, otherAdmin.uid));
  await changeMember(otherAdmin, id, otherAdmin.uid, 'companyAdmin');
  await changeMember(admin, id, alice.uid, 'member');
  const joined = query(rooms(alice, 'group'), where('memberUids', 'array-contains', alice.uid));
  assert.equal((await getDocs(joined)).size, 1);
  await assertFails(changeMember(alice, id, alice.uid, 'groupAdmin'));
  await assertFails(changeMember(alice, id, bob.uid, 'member'));
  await changeMember(admin, id, alice.uid, 'groupAdmin');
  const delegated = room(alice, 'group', id);
  await updateDoc(delegated, { name: 'Morning team', description: 'Revised', updatedAt: serverTimestamp() });
  await changeMember(alice, id, bob.uid, 'member');
  await assertFails(changeMember(alice, id, bob.uid, 'groupAdmin'));
  await assertFails(changeMember(alice, id, admin.uid, null));
  await assertFails(changeMember(admin, id, admin.uid, null));
  await assertFails(changeMember(alice, id, otherAdmin.uid, null));
  await assertFails(changeMember(alice, id, other.uid, 'member'));
  const roles = (await getDoc(delegated)).get('roles');
  await assertFails(patchRoster(delegated, { ...roles, [bob.uid]: '' }, bob.uid));
  await assertFails(patchRoster(delegated, { ...roles, [alice.uid]: 'companyAdmin' }, alice.uid));
  await assertFails(patchRoster(delegated, { ...roles, [carol.uid]: 'member', [bob.uid]: 'groupAdmin' }, carol.uid));
  await assertFails(updateDoc(delegated, { memberUids: [...Object.keys(roles), carol.uid], updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(rooms(alice, 'group')), createGroup(alice)));
  const otherGroup = doc(rooms(admin, 'group'));
  await setDoc(otherGroup, createGroup(admin));
  await assertFails(updateDoc(room(alice, 'group', otherGroup.id), { name: 'Outside assignment', updatedAt: serverTimestamp() }));
  await assertFails(getDocs(messages(carol, 'group', id)));
  const payload = outgoing('group', id, bob, 'Message to moderate');
  const { data: { id: messageId } } = await bob.call(payload);
  await bob.call(payload);
  assert.equal((await getDoc(receipt(alice, 'group', id))).get('received'), 1);
  assert.equal((await getDoc(receipt(admin, 'group', id))).get('received'), 1);
  const remove = actor => updateDoc(doc(messages(actor, 'group', id), messageId), { text: '', removedAt: serverTimestamp() });
  await assertFails(remove(bob));
  await assertFails(updateDoc(doc(messages(alice, 'group', id), messageId), { text: 'Replacement', removedAt: serverTimestamp() }));
  await remove(alice);
  const removed = (await getDoc(doc(messages(bob, 'group', id), messageId))).data();
  assert.equal(removed.text, '');
  assert.equal(removed.senderUid, bob.uid);
  assert.ok(removed.removedAt instanceof Timestamp);
  await assertFails(deleteDoc(doc(messages(admin, 'group', id), messageId)));
  const second = (await alice.call(outgoing('group', id, alice, 'Another message'))).data.id;
  await updateDoc(doc(messages(otherAdmin, 'group', id), second), { text: '', removedAt: serverTimestamp() });
  await changeMember(admin, id, bob.uid, 'groupAdmin');
  await assertFails(changeMember(alice, id, bob.uid, null));
  await assertFails(changeMember(alice, id, bob.uid, 'member'));
  await changeMember(admin, id, bob.uid, 'member');
  await changeMember(alice, id, bob.uid, null);
  await assertFails(getDocs(messages(bob, 'group', id)));
  await rejectCode(bob, payload, 'permission-denied');
  await assertFails(updateDoc(delegated, { archivedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await updateDoc(ref, { archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });
  assert.equal((await getDocs(messages(alice, 'group', id))).size, 2);
  await rejectCode(alice, outgoing('group', id, alice), 'failed-precondition');
  await assertFails(updateDoc(ref, { name: 'Archived change', updatedAt: serverTimestamp() }));
});

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLZ0AAAAASUVORK5CYII=';

function voiceFixture(ms = 1000, sampleDuration = ms) {
  function box(name, ...parts) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0));
    header.write(name, 4);
    return Buffer.concat([header, ...parts]);
  }
  const time = Buffer.alloc(20);
  time.writeUInt32BE(1000, 12);
  time.writeUInt32BE(ms, 16);
  const handler = Buffer.alloc(12);
  handler.write('soun', 8);
  const format = Buffer.alloc(8);
  format.writeUInt32BE(1, 4);
  const timing = Buffer.alloc(16);
  timing.writeUInt32BE(1, 4);
  timing.writeUInt32BE(1, 8);
  timing.writeUInt32BE(sampleDuration, 12);
  const table = box('stbl', box('stsd', format, box('mp4a')), box('stts', timing));
  const track = box('trak', box('mdia', box('mdhd', time), box('hdlr', handler), box('minf', table)));
  return Buffer.concat([box('ftyp', Buffer.from('M4A \0\0\0\0M4A ')), box('moov', box('mvhd', time), track),
    box('mdat', Buffer.from([0x21, 0x10, 0x04, 0x60, 0x8c, 0x1c]))]).toString('base64');
}

test('private media retries, validated read receipts and Storage denial', async () => {
  assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST, 'Start the isolated Storage emulator.');
  const { alice, bob, other, carol, admin } = users;
  const { id } = (await alice.call(open(bob.uid))).data;
  const baseline = (await getDocs(messages(alice, 'private', id))).size;
  const hash = value => createHash('sha256').update(value).digest('hex');
  const payload = { ...outgoing('private', id, alice, ''), attachment: { kind: 'photo', data: png } };
  const bytes = Buffer.from(png, 'base64');
  const expectedId = hash(JSON.stringify([alice.uid, payload.messageId]));
  const storagePath = `chatMedia/a/private/${id}/${expectedId}-${hash(bytes)}`;
  // Simulate interruption after Storage succeeded but before the message transaction.
  await env.withSecurityRulesDisabled(context => uploadBytes(
    storageRef(context.storage(`gs://${bucket}`), storagePath), bytes,
    { contentType: 'image/png', customMetadata: { senderUid: alice.uid } },
  ));
  assert.equal((await getDoc(doc(messages(alice, 'private', id), expectedId))).exists(), false);
  const sends = await Promise.all([alice.call(payload), alice.call(payload)]);
  assert.ok(sends.every(send => send.data.id === expectedId));
  const record = (await getDoc(doc(messages(bob, 'private', id), expectedId))).data();
  assert.equal(record.attachment.kind, 'photo');
  assert.equal(record.attachment.size, bytes.length);
  assert.equal(record.attachment.url, undefined);
  assert.equal((await getDocs(messages(alice, 'private', id))).size, baseline + 1);
  const download = { action: 'attachment', kind: 'private', roomId: id, messageId: expectedId };
  assert.deepEqual((await bob.call(download)).data, { contentType: 'image/png', data: png });
  for (const denied of [other, carol, admin]) {
    await rejectCode(denied, download, 'permission-denied');
    await rejectCode(denied, { ...outgoing('private', id, denied, ''), attachment: payload.attachment }, 'permission-denied');
  }
  for (const user of [alice, bob, other, admin]) {
    const file = storageRef(env.authenticatedContext(user.uid).storage(`gs://${bucket}`), storagePath);
    await assertFails(getBytes(file));
    await assertFails(getDownloadURL(file));
    await assertFails(uploadBytes(file, bytes));
  }
  await rejectCode(alice, { ...payload, messageId: doc(messages(alice, 'private', id)).id,
    attachment: { kind: 'photo', data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(499_995), Buffer.from([0xff, 0xd9])]).toString('base64') } }, 'invalid-argument');
  const position = (await getDoc(receipt(bob, 'private', id))).data();
  const read = { action: 'readPrivate', kind: 'private', roomId: id, received: position.received, sequence: record.sequence };
  assert.deepEqual((await bob.call({ ...read, sequence: record.sequence + 1 })).data, { saved: false });
  await rejectCode(admin, read, 'permission-denied');
  await rejectCode(bob, { ...read, uid: alice.uid }, 'invalid-argument');
  const markerPath = `companies/a/privateChats/${id}/readReceipts/${bob.uid}`;
  assert.equal((await getDoc(doc(alice.db, markerPath))).exists(), false);
  assert.deepEqual((await bob.call(read)).data, { saved: true });
  const marker = (await getDoc(doc(alice.db, markerPath))).data();
  assert.equal(marker.throughSequence, record.sequence);
  assert.ok(marker.readAt instanceof Timestamp);
  assert.equal((await getDoc(receipt(bob, 'private', id))).get('readThrough'), position.received);
  await assertFails(getDoc(doc(admin.db, markerPath)));
  await assertFails(getDoc(doc(carol.db, markerPath)));
  await assertFails(updateDoc(doc(bob.db, markerPath), { throughSequence: 999 }));
  await assertFails(getDoc(receipt(alice, 'private', id, bob.uid)));
  const movePeer = companyId => env.withSecurityRulesDisabled(context =>
    updateDoc(doc(context.firestore(), 'users', bob.uid), { companyId }));
  await movePeer('b');
  try {
    const blocked = { ...payload, messageId: doc(messages(alice, 'private', id)).id };
    await rejectCode(alice, blocked, 'failed-precondition');
    const key = hash(JSON.stringify([alice.uid, blocked.messageId]));
    const blockedPath = `chatMedia/a/private/${id}/${key}-${hash(bytes)}`;
    await env.withSecurityRulesDisabled(context =>
      assert.rejects(getBytes(storageRef(context.storage(`gs://${bucket}`), blockedPath)), { code: 'storage/object-not-found' }));
  } finally {
    await movePeer('a');
  }
});

test('voice media validates duration and ownership, and moderation or removal revokes access', async () => {
  const { admin, otherAdmin, alice, bob, carol, other } = users;
  const group = doc(rooms(admin, 'group'));
  const { id } = group;
  await setDoc(group, createGroup(admin));
  await changeMember(admin, id, alice.uid, 'member');
  await changeMember(admin, id, alice.uid, 'groupAdmin');
  await changeMember(alice, id, bob.uid, 'member');
  const voice = voiceFixture();
  const payload = { ...outgoing('group', id, bob, ''), attachment: { kind: 'voice', data: voice } };
  await rejectCode(bob, { ...payload, attachment: { ...payload.attachment, data: png } }, 'invalid-argument');
  await rejectCode(bob, { ...payload, attachment: { ...payload.attachment, data: voiceFixture(120001) } }, 'invalid-argument');
  await rejectCode(bob, { ...payload, attachment: { ...payload.attachment, data: voiceFixture(1000, 120001) } }, 'invalid-argument');
  const first = await bob.call(payload);
  const retry = await bob.call(payload);
  assert.equal(first.data.id, retry.data.id);
  const messageId = first.data.id;
  const media = (await getDoc(doc(messages(alice, 'group', id), messageId))).get('attachment');
  assert.equal(media.kind, 'voice');
  assert.equal(media.durationMs, 1000);
  const download = { action: 'attachment', kind: 'group', roomId: id, messageId };
  assert.deepEqual((await alice.call(download)).data, { contentType: 'audio/mp4', data: voice });
  for (const denied of [otherAdmin, carol, other]) await rejectCode(denied, download, 'permission-denied');
  await assertFails(updateDoc(doc(messages(bob, 'group', id), messageId), { attachment: { ...media, durationMs: 2 } }));
  await assertFails(updateDoc(doc(messages(alice, 'group', id), messageId), {
    text: '', removedAt: serverTimestamp(), attachment: { ...media, durationMs: 2 },
  }));
  await updateDoc(doc(messages(alice, 'group', id), messageId), { text: '', removedAt: serverTimestamp() });
  await rejectCode(admin, download, 'not-found');
  await changeMember(alice, id, bob.uid, null);
  const photo = await alice.call({ ...outgoing('group', id, alice, ''), attachment: { kind: 'photo', data: png } });
  await rejectCode(bob, { ...download, messageId: photo.data.id }, 'permission-denied');
  await rejectCode(bob, { ...payload, messageId: doc(messages(bob, 'group', id)).id }, 'permission-denied');
  assert.equal((await getDocs(messages(admin, 'group', id))).size, 2);
});

test('private notification delivery is atomic, live, recipient-only and retry safe', async () => {
  const { alice, bob, carol, admin, other, inactive } = users;
  const { id } = (await alice.call(open(carol.uid))).data;
  const inbox = notifications(carol, 'private', id);
  const live = waitForMessage(inbox);
  const payload = outgoing('private', id, alice);
  const results = await Promise.all([alice.call(payload), alice.call(payload)]);
  const messageId = results[0].data.id;
  assert.equal(results[1].data.id, messageId);
  const record = await live;
  assert.equal(record.senderUid, alice.uid);
  assert.equal(record.senderName, alice.name);
  assert.equal(record.readAt, null);
  assert.ok(record.createdAt instanceof Timestamp);
  assert.equal(record.text, undefined);
  assert.equal((await getDocs(inbox)).size, 1);
  assert.equal((await getDocs(notifications(alice, 'private', id))).size, 0);
  for (const user of [alice, bob, admin, other, inactive]) {
    await assertFails(getDocs(notifications(user, 'private', id, carol.uid)));
    await assertFails(updateDoc(doc(notifications(user, 'private', id, carol.uid), messageId), { readAt: serverTimestamp() }));
  }
  const ref = doc(inbox, messageId);
  await assertFails(setDoc(doc(inbox), record));
  await assertFails(updateDoc(ref, { readAt: serverTimestamp(), senderName: 'Forged' }));
  await assertFails(updateDoc(ref, { readAt: Timestamp.fromMillis(0) }));
  await updateDoc(ref, { readAt: serverTimestamp() });
  const readAt = (await getDoc(ref)).get('readAt');
  await assertFails(updateDoc(ref, { readAt: null }));
  await assertFails(deleteDoc(ref));
  await alice.call(payload);
  const reopened = notifications({ ...carol, db: env.authenticatedContext(carol.uid).firestore() }, 'private', id);
  const history = await getDocs(reopened);
  assert.equal(history.size, 1);
  assert.ok(history.docs[0].get('readAt').isEqual(readAt));
  await assertFails(getDocs(notifications(other, 'private', id, carol.uid, 'a')));
});

test('group notifications follow send-time and current membership, including media', async () => {
  const { admin, alice, bob, carol, otherAdmin, other, inactive } = users;
  const group = doc(rooms(admin, 'group'));
  const { id } = group;
  await setDoc(group, createGroup(admin));
  await changeMember(admin, id, alice.uid, 'member');
  await changeMember(admin, id, bob.uid, 'member');
  await changeMember(admin, id, carol.uid, 'member');
  const changeProfile = (user, data) => env.withSecurityRulesDisabled(context => updateDoc(doc(context.firestore(), 'users', user.uid), data));
  await changeProfile(carol, { active: false });
  let messageId;
  try {
    const payload = { ...outgoing('group', id, alice, ''), attachment: { kind: 'photo', data: png } };
    messageId = (await alice.call(payload)).data.id;
    await alice.call(payload);
    for (const user of [bob, admin]) {
      const snapshot = await getDocs(notifications(user, 'group', id));
      assert.equal(snapshot.size, 1);
      assert.equal(snapshot.docs[0].id, messageId);
    }
    assert.equal((await getDocs(notifications(alice, 'group', id))).size, 0);
    for (const user of [otherAdmin, other, inactive, carol]) await assertFails(getDocs(notifications(user, 'group', id)));
    await assertFails(getDocs(notifications(admin, 'group', id, bob.uid)));
    await assertFails(getDocs(notifications(alice, 'group', id, bob.uid)));
    await env.withSecurityRulesDisabled(async context => {
      assert.equal((await getDocs(notifications({ ...carol, db: context.firestore() }, 'group', id))).size, 0);
    });
  } finally {
    await changeProfile(carol, { active: true });
  }
  const original = doc(notifications(bob, 'group', id), messageId);
  await updateDoc(original, { readAt: serverTimestamp() });
  await changeMember(admin, id, bob.uid, null);
  await assertFails(getDoc(original));
  await assertFails(getDocs(notifications(bob, 'group', id)));
  await assertFails(updateDoc(original, { readAt: serverTimestamp() }));
  const missed = (await alice.call(outgoing('group', id, alice))).data.id;
  await changeMember(admin, id, bob.uid, 'member');
  assert.equal((await getDoc(doc(notifications(bob, 'group', id), missed))).exists(), false);
  assert.ok((await getDoc(original)).get('readAt') instanceof Timestamp);
  await changeMember(otherAdmin, id, otherAdmin.uid, 'companyAdmin');
  assert.equal((await getDocs(notifications(otherAdmin, 'group', id))).size, 0);
  await changeProfile(carol, { companyId: 'b' });
  try {
    const sent = (await alice.call(outgoing('group', id, alice))).data.id;
    await assertFails(getDocs(notifications(carol, 'group', id)));
    await env.withSecurityRulesDisabled(async context => {
      assert.equal((await getDoc(doc(notifications({ ...carol, db: context.firestore() }, 'group', id), sent))).exists(), false);
    });
  } finally {
    await changeProfile(carol, { companyId: 'a' });
  }
});
