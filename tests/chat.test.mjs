import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

const projectId = 'demo-fieldtrack-chat';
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
