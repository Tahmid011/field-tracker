const { createHash } = require('node:crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { decodeAttachment, mediaFile, saveMedia } = require('./chatMedia');
const { activeSession } = require('./policy');

const idPattern = /^[A-Za-z0-9]{20}$/;
const privateIdPattern = /^[a-f0-9]{64}$/;
const maxMessage = 2000;
const actions = {
  directory: ['action'],
  openPrivate: ['action', 'peerUid'],
  send: ['action', 'kind', 'roomId', 'messageId', 'text', 'attachment'],
  attachment: ['action', 'kind', 'roomId', 'messageId'],
  readPrivate: ['action', 'kind', 'roomId', 'received', 'sequence'],
};

const hash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const segment = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/');
const memberOf = (profile, companyId, role) => profile?.active === true && profile.companyId === companyId && profile.role === role;

function participants(sender, room, uid, companyId, kind) {
  const members = kind === 'private' ? room?.participants : room?.memberUids;
  const role = kind === 'private' ? 'employee' : sender?.role;
  if (!members?.includes(uid) || !['employee', 'admin'].includes(role) || !memberOf(sender, companyId, role)) {
    throw new HttpsError('permission-denied', 'You are not a participant in this conversation.');
  }
  return members;
}

async function requirePrivatePeer(db, members, uid, companyId, transaction) {
  const peerUid = members.find(participant => participant !== uid);
  if (peerUid) {
    const ref = db.doc(`users/${peerUid}`);
    const peer = transaction ? await transaction.get(ref) : await ref.get();
    if (memberOf(peer.data(), companyId, 'employee')) return;
  }
  throw new HttpsError('failed-precondition', 'This coworker is no longer available for private messages.');
}

async function chat({ auth, db, storage, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to use chat.');
  const uid = request.auth.uid;
  const account = await auth.getUser(uid);
  if (account.disabled || request.auth.token.auth_time * 1000 < Date.parse(account.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again to use chat.');
  }
  const input = request.data;
  if (!input || typeof input.action !== 'string' || !Object.hasOwn(actions, input.action) ||
      Object.keys(input).some(key => !actions[input.action].includes(key))) {
    throw new HttpsError('invalid-argument', 'Invalid chat request.');
  }
  const userRef = db.doc(`users/${uid}`);
  function verifiedProfile(snapshot) {
    const profile = snapshot.data();
    if (!activeSession(profile, request.auth.token) || !segment(profile.companyId)) {
      throw new HttpsError('permission-denied', 'Active company membership is required.');
    }
    return profile;
  }
  const profile = verifiedProfile(await userRef.get());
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
      if (!memberOf(verifiedProfile(self), companyId, 'employee') || !memberOf(peer.data(), companyId, 'employee')) {
        throw new HttpsError('permission-denied', 'Private chat requires two active employees from the same company.');
      }
      if (!existing.exists) tx.create(room, { participants, createdAt: FieldValue.serverTimestamp() });
    });
    return { id };
  }

  const { kind, roomId, messageId } = input;
  if (!['private', 'group'].includes(kind) || typeof roomId !== 'string' ||
      !(kind === 'private' ? privateIdPattern : idPattern).test(roomId)) {
    throw new HttpsError('invalid-argument', 'Invalid conversation.');
  }
  const room = company.collection(kind === 'private' ? 'privateChats' : 'chatGroups').doc(roomId);
  if (input.action === 'readPrivate') {
    if (kind !== 'private' || !Number.isSafeInteger(input.received) || !Number.isSafeInteger(input.sequence) ||
        input.received < 1 || input.sequence < 1) {
      throw new HttpsError('invalid-argument', 'Invalid read position.');
    }
    const unread = company.collection('chatReaders').doc(uid).collection('rooms').doc(`private-${roomId}`);
    const marker = room.collection('readReceipts').doc(uid);
    return db.runTransaction(async tx => {
      const [self, group, receipt, previous] = await tx.getAll(userRef, room, unread, marker);
      participants(verifiedProfile(self), group.data(), uid, companyId, kind);
      if (receipt.get('received') !== input.received || receipt.get('lastReceivedSequence') !== input.sequence) return { saved: false };
      if ((receipt.get('readThrough') ?? 0) < input.received) tx.update(unread, { readThrough: input.received });
      if ((previous.get('throughSequence') ?? 0) < input.sequence) {
        tx.set(marker, { throughSequence: input.sequence, readAt: FieldValue.serverTimestamp() });
      }
      return { saved: true };
    });
  }

  if (input.action === 'attachment') {
    if (typeof messageId !== 'string' || !privateIdPattern.test(messageId)) throw new HttpsError('invalid-argument', 'Invalid message.');
    const message = room.collection('messages').doc(messageId);
    const authorize = async () => {
      const [self, group, record] = await db.getAll(userRef, room, message);
      participants(verifiedProfile(self), group.data(), uid, companyId, kind);
      const attachment = record.get('attachment');
      if (!attachment || record.get('removedAt')) throw new HttpsError('not-found', 'This attachment is unavailable.');
      return attachment;
    };
    const attachment = await authorize();
    const [bytes] = await mediaFile(storage, companyId, kind, roomId, messageId, attachment.key).download();
    await authorize();
    return { data: bytes.toString('base64'), contentType: attachment.contentType };
  }

  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (typeof messageId !== 'string' || !idPattern.test(messageId) || typeof input.text !== 'string' ||
      (!text && !input.attachment) || text.length > maxMessage) {
    throw new HttpsError('invalid-argument', 'Enter a message of up to 2,000 characters or attach a file.');
  }
  const message = room.collection('messages').doc(hash([uid, messageId]));
  const sequenceRef = room.collection('internal').doc('sequence');
  let attachment;
  if (input.attachment) {
    const [self, group, existing] = await db.getAll(userRef, room, message);
    const members = participants(verifiedProfile(self), group.data(), uid, companyId, kind);
    if (existing.exists) return { id: message.id };
    if (kind === 'private') await requirePrivatePeer(db, members, uid, companyId);
    if (kind === 'group' && group.get('archivedAt')) throw new HttpsError('failed-precondition', 'This group is archived.');
    const media = decodeAttachment(input.attachment);
    attachment = media.metadata;
    await saveMedia(mediaFile(storage, companyId, kind, roomId, message.id, attachment.key), uid, media.bytes, attachment);
  }
  return db.runTransaction(async tx => {
    const [self, roomSnapshot, existing, sequence] = await tx.getAll(userRef, room, message, sequenceRef);
    const sender = verifiedProfile(self);
    const roomData = roomSnapshot.data();
    const members = participants(sender, roomData, uid, companyId, kind);
    if (existing.exists) return { id: message.id };
    if (kind === 'private') await requirePrivatePeer(db, members, uid, companyId, tx);
    if (kind === 'group' && roomData.archivedAt) throw new HttpsError('failed-precondition', 'This group is archived.');
    const recipients = members.filter(recipient => recipient !== uid);
    const eligible = kind === 'group' && recipients.length
      ? new Set((await tx.getAll(...recipients.map(recipient => db.doc(`users/${recipient}`))))
        .filter(record => ['employee', 'admin'].some(role => memberOf(record.data(), companyId, role)))
        .map(record => record.id))
      : new Set(recipients);
    const next = (sequence.get('last') ?? 0) + 1;
    const senderName = sender.displayName || (sender.role === 'admin' ? 'Company Admin' : 'Employee');
    tx.set(sequenceRef, { last: next });
    tx.create(message, {
      senderUid: uid, senderName,
      text, sequence: next, createdAt: FieldValue.serverTimestamp(), removedAt: null,
      ...(attachment ? { attachment } : {}),
    });
    for (const recipient of recipients) {
      const receipt = company.collection('chatReaders').doc(recipient).collection('rooms').doc(`${kind}-${roomId}`);
      tx.set(receipt, { received: FieldValue.increment(1), lastReceivedSequence: next }, { merge: true });
      if (eligible.has(recipient)) {
        const notification = room.collection('notificationReaders').doc(recipient).collection('items').doc(message.id);
        tx.create(notification, { senderUid: uid, senderName, createdAt: FieldValue.serverTimestamp(), readAt: null });
      }
    }
    return { id: message.id };
  });
}

module.exports = { chat };
