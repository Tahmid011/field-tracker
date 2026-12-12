const { createHash } = require('node:crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');

const idPattern = /^[A-Za-z0-9]{20}$/;
const privateIdPattern = /^[a-f0-9]{64}$/;
const maxMessage = 2000;
const actions = {
  directory: ['action'],
  openPrivate: ['action', 'peerUid'],
  send: ['action', 'kind', 'roomId', 'messageId', 'text'],
};

const hash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const segment = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/');
const memberOf = (profile, companyId, role) => profile?.active === true && profile.companyId === companyId && profile.role === role;

async function chat({ auth, db, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to use chat.');
  const uid = request.auth.uid;
  const account = await auth.getUser(uid);
  if (account.disabled || request.auth.token.auth_time * 1000 < Date.parse(account.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again to use chat.');
  }
  const input = request.data;
  if (!input || !Object.hasOwn(actions, input.action) || Object.keys(input).some(key => !actions[input.action].includes(key))) {
    throw new HttpsError('invalid-argument', 'Invalid chat request.');
  }
  const userRef = db.doc(`users/${uid}`);
  const profile = (await userRef.get()).data();
  if (!profile?.active || !segment(profile.companyId) || !['employee', 'admin'].includes(profile.role)) {
    throw new HttpsError('permission-denied', 'Active company membership is required.');
  }
  const { companyId } = profile;
  const company = db.doc(`companies/${companyId}`);

  if (input.action === 'directory') {
    const coworkers = await db.collection('users').where('companyId', '==', companyId)
      .where('role', '==', 'employee').where('active', '==', true).select('displayName', 'employeeId').get();
    return { coworkers: coworkers.docs.map(record => ({
      uid: record.id, displayName: record.get('displayName') || 'Employee', employeeId: record.get('employeeId') ?? null,
    })) };
  }

  if (input.action === 'openPrivate') {
    const { peerUid } = input;
    if (!segment(peerUid) || peerUid === uid) throw new HttpsError('invalid-argument', 'Choose a coworker.');
    const participants = [uid, peerUid].sort();
    const id = hash(participants);
    const room = company.collection('privateChats').doc(id);
    await db.runTransaction(async tx => {
      const [self, peer, existing] = await tx.getAll(userRef, db.doc(`users/${peerUid}`), room);
      if (!memberOf(self.data(), companyId, 'employee') || !memberOf(peer.data(), companyId, 'employee')) {
        throw new HttpsError('permission-denied', 'Private chat requires two active employees from the same company.');
      }
      if (!existing.exists) tx.create(room, { participants, createdAt: FieldValue.serverTimestamp() });
    });
    return { id };
  }

  const { kind, roomId, messageId } = input;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!['private', 'group'].includes(kind) || typeof roomId !== 'string' || typeof messageId !== 'string' ||
      !(kind === 'private' ? privateIdPattern : idPattern).test(roomId) || !idPattern.test(messageId) ||
      !text || text.length > maxMessage) {
    throw new HttpsError('invalid-argument', 'Enter a message of 1–2,000 characters.');
  }
  const room = company.collection(kind === 'private' ? 'privateChats' : 'chatGroups').doc(roomId);
  const message = room.collection('messages').doc(hash([uid, messageId]));
  const sequenceRef = room.collection('internal').doc('sequence');
  return db.runTransaction(async tx => {
    const [self, roomSnapshot, existing, sequence] = await tx.getAll(userRef, room, message, sequenceRef);
    const sender = self.data();
    const roomData = roomSnapshot.data();
    const members = kind === 'private' ? roomData?.participants : roomData?.memberUids;
    const role = kind === 'private' ? 'employee' : sender?.role;
    if (!members?.includes(uid) || !['employee', 'admin'].includes(role) || !memberOf(sender, companyId, role)) {
      throw new HttpsError('permission-denied', 'You are not a participant in this conversation.');
    }
    if (existing.exists) return { id: message.id };
    if (kind === 'private') {
      const peerUid = members.find(participant => participant !== uid);
      const peer = peerUid && await tx.get(db.doc(`users/${peerUid}`));
      if (!peer || !memberOf(peer.data(), companyId, 'employee')) {
        throw new HttpsError('failed-precondition', 'This coworker is no longer available for private messages.');
      }
    }
    if (kind === 'group' && roomData.archivedAt) throw new HttpsError('failed-precondition', 'This group is archived.');
    const next = (sequence.get('last') ?? 0) + 1;
    tx.set(sequenceRef, { last: next });
    tx.create(message, {
      senderUid: uid, senderName: sender.displayName || (role === 'admin' ? 'Company Admin' : 'Employee'),
      text, sequence: next, createdAt: FieldValue.serverTimestamp(), removedAt: null,
    });
    for (const recipient of members) {
      if (recipient === uid) continue;
      const receipt = company.collection('chatReaders').doc(recipient).collection('rooms').doc(`${kind}-${roomId}`);
      tx.set(receipt, { received: FieldValue.increment(1), lastReceivedSequence: next }, { merge: true });
    }
    return { id: message.id };
  });
}

module.exports = { chat };
