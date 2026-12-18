import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';

const projectId = 'demo-fieldtrack-notices';
let env;

before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Run the isolated notices emulator suite.');
  env = await initializeTestEnvironment({ projectId });
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all([
      ['adminA', 'admin', 'a', true], ['adminB', 'admin', 'b', true],
      ['adminCoworker', 'admin', 'a', true],
      ['employeeA', 'employee', 'a', true], ['coworker', 'employee', 'a', true],
      ['employeeB', 'employee', 'b', true], ['inactive', 'employee', 'a', false],
      ['inactiveAdmin', 'admin', 'a', false],
    ].map(([uid, role, companyId, active]) => setDoc(doc(db, 'users', uid), { role, companyId, active })));
  });
});
after(async () => { await env?.cleanup(); });

const clients = new Map();
function db(uid) {
  if (!clients.has(uid)) clients.set(uid, (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore());
  return clients.get(uid);
}
const board = (uid, company = 'a') => collection(db(uid), 'companies', company, 'notices');
const notice = (uid, id, company = 'a') => doc(board(uid, company), id);
const published = (uid, company = 'a') => query(board(uid, company), where('status', '==', 'published'));
const receipt = (caller, owner, id, company = 'a') =>
  doc(db(caller), 'companies', company, 'noticeReaders', owner, 'reads', id);
const draft = (overrides = {}) => ({
  title: 'New route', message: 'Check the route before your shift.\nStart at the main gate.', priority: 'important',
  authorUid: 'adminA', status: 'draft', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...overrides,
});
const publish = ref => updateDoc(ref, { status: 'published', publishedAt: serverTimestamp(), updatedAt: serverTimestamp() });
const archive = ref => updateDoc(ref, { status: 'archived', archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });

test('admin writes enforce company, role, schema, server times and lifecycle', async () => {
  const ref = notice('adminA', 'lifecycle');
  for (const uid of [null, 'employeeA', 'adminB', 'inactiveAdmin']) {
    await assertFails(setDoc(notice(uid, 'lifecycle'), draft({ authorUid: uid ?? 'anonymous' })));
  }
  for (const overrides of [
    { title: ' \t' }, { message: '\n  ' }, { title: 'x'.repeat(121) }, { message: 'x'.repeat(4001) },
    { priority: 'emergency' }, { authorUid: 'adminB' }, { status: 'published' },
    { publishedAt: serverTimestamp() }, { createdAt: Timestamp.fromMillis(0) },
  ]) await assertFails(setDoc(ref, draft(overrides)));
  await runTransaction(db('adminA'), async transaction => { transaction.set(ref, draft()); });
  await assertFails(getDoc(notice('employeeA', 'lifecycle')));
  await assertFails(getDocs(board('employeeA')));
  await assertFails(getDocs(board('adminB')));
  await assertFails(getDocs(published('employeeB')));
  await assertFails(publish(notice('adminB', 'lifecycle')));
  await assertFails(publish(notice('employeeA', 'lifecycle')));
  await assertFails(updateDoc(ref, { status: 'published', publishedAt: Timestamp.fromMillis(0), updatedAt: serverTimestamp() }));
  await publish(ref);
  const first = (await getDoc(ref)).data();
  assert.ok(first.createdAt instanceof Timestamp && first.publishedAt instanceof Timestamp);
  assert.equal((await getDoc(notice('employeeA', 'lifecycle'))).get('status'), 'published');
  for (const uid of [null, 'inactive', 'adminB', 'employeeB']) await assertFails(getDoc(notice(uid, 'lifecycle')));
  await assertFails(updateDoc(ref, { authorUid: 'adminB', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { publishedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await updateDoc(ref, { title: 'Revised route', priority: 'urgent', updatedAt: serverTimestamp() });
  assert.ok((await getDoc(ref)).get('publishedAt').isEqual(first.publishedAt));
  await archive(ref);
  await assertFails(getDoc(notice('employeeA', 'lifecycle')));
  await assertFails(publish(ref));
  await assertFails(updateDoc(ref, { title: 'Archived edit', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(ref));
  assert.ok((await getDoc(ref)).get('archivedAt') instanceof Timestamp);
});

test('read receipts are private, immutable, company-scoped and only created for published notices', async () => {
  const ref = notice('adminA', 'receipt');
  const mine = receipt('employeeA', 'employeeA', 'receipt');
  const stamp = () => ({ readAt: serverTimestamp() });
  await setDoc(ref, draft());
  await assertFails(setDoc(mine, stamp()));
  await publish(ref);
  await assertFails(setDoc(receipt('employeeA', 'coworker', 'receipt'), stamp()));
  await assertFails(setDoc(receipt('adminA', 'adminA', 'receipt'), stamp()));
  await assertFails(setDoc(receipt('employeeB', 'employeeB', 'receipt'), stamp()));
  await assertFails(setDoc(receipt('employeeA', 'employeeA', 'receipt', 'b'), stamp()));
  await assertFails(setDoc(mine, { readAt: Timestamp.fromMillis(0) }));
  await assertFails(setDoc(mine, { ...stamp(), extra: true }));
  const read = () => runTransaction(db('employeeA'), async transaction => {
    if (!(await transaction.get(mine)).exists()) transaction.set(mine, stamp());
  });
  await read();
  const original = (await getDoc(mine)).get('readAt');
  await read();
  assert.ok((await getDoc(mine)).get('readAt').isEqual(original));
  for (const uid of [null, 'coworker', 'adminA', 'employeeB']) await assertFails(getDoc(receipt(uid, 'employeeA', 'receipt')));
  await assertFails(updateDoc(mine, stamp()));
  await assertFails(deleteDoc(mine));
  assert.equal((await getDocs(collection(db('employeeA'), 'companies/a/noticeReaders/employeeA/reads'))).size, 1);
  assert.equal((await getDocs(collection(db('coworker'), 'companies/a/noticeReaders/coworker/reads'))).size, 0);
  await archive(ref);
  await assertFails(setDoc(receipt('coworker', 'coworker', 'receipt'), stamp()));
});

test('employee listener receives publication, edits and archival without re-subscribing', async t => {
  const ref = notice('adminA', 'realtime');
  await setDoc(ref, draft());
  const updates = [];
  let notify;
  let reject;
  let last = Symbol('no snapshot');
  const unsubscribe = onSnapshot(published('employeeA'), { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache) return;
    const title = snapshot.docs.find(record => record.id === ref.id)?.get('title') ?? null;
    if (last === title) return;
    last = title;
    updates.push(title);
    notify?.();
  }, error => reject?.(error));
  t.after(unsubscribe);

  async function next(expected) {
    if (!updates.length) {
      await new Promise((resolve, fail) => {
        const timer = setTimeout(() => fail(new Error('Timed out waiting for the notice listener.')), 15_000);
        notify = () => { clearTimeout(timer); resolve(); };
        reject = error => { clearTimeout(timer); fail(error); };
      });
    }
    assert.equal(updates.shift(), expected);
  }

  await next(null);
  await publish(ref);
  await next('New route');
  await updateDoc(ref, { title: 'Route changed', updatedAt: serverTimestamp() });
  await next('Route changed');
  await archive(ref);
  await next(null);
});

test('notice notification read state is private for fellow admins and follows publication', async () => {
  const ref = notice('adminA', 'notification');
  const mine = receipt('adminCoworker', 'adminCoworker', 'notification');
  const stamp = () => ({ readAt: serverTimestamp() });
  await setDoc(ref, draft());
  await assertFails(setDoc(mine, stamp()));
  await publish(ref);
  await assertFails(setDoc(receipt('adminA', 'adminA', 'notification'), stamp()));
  await assertFails(setDoc(receipt('adminB', 'adminB', 'notification'), stamp()));
  await assertFails(setDoc(receipt('adminCoworker', 'employeeA', 'notification'), stamp()));
  await setDoc(mine, stamp());
  const first = (await getDoc(mine)).get('readAt');
  await updateDoc(ref, { title: 'Revised notification', updatedAt: serverTimestamp() });
  assert.ok((await getDoc(mine)).get('readAt').isEqual(first));
  await assertFails(getDoc(receipt('adminA', 'adminCoworker', 'notification')));
  await assertFails(getDoc(receipt('employeeA', 'adminCoworker', 'notification')));
  await assertFails(updateDoc(mine, stamp()));
  await archive(ref);
  await assertFails(setDoc(receipt('employeeA', 'employeeA', 'notification'), stamp()));
});
