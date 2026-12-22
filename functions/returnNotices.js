const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const { activeSession, canManage } = require('./policy');
const { currentStatus, loadZones, stopReason } = require('./geofenceStore');
const { defaultMessage, validMessage, reminderCooldownMs } = require('./returnNoticeMessage');

const stamp = FieldValue.serverTimestamp;
const senderName = admin => typeof admin?.displayName === 'string' ? admin.displayName.trim() : '';
const validId = id => typeof id === 'string' && !!id.trim() && !id.includes('/') &&
  id !== '.' && id !== '..' && Buffer.byteLength(id) <= 1500;
const deny = () => { throw new HttpsError('permission-denied', 'Return notice access denied.'); };
const unavailable = () => {
  throw new HttpsError('failed-precondition', 'A fresh, confirmed outside incident is required. Refresh tracking.');
};

async function send(tx, company, notice, admin, senderUid, auth, message, sequence) {
  const incident = (await tx.get(company.collection('geofenceIncidents').doc(notice.id))).data();
  const uid = incident?.employeeUid;
  if (!validId(uid) || incident.companyId !== company.id || incident.resolution !== null ||
      incident.resolvedAt !== null || incident.returnedAt !== null || !(incident.confirmedAt instanceof Timestamp)) {
    unavailable();
  }

  const db = company.firestore;
  const [member, attendance, live, observation, existing] = await tx.getAll(
    db.collection('users').doc(uid), db.collection('attendanceState').doc(uid),
    db.collection('liveLocations').doc(uid), company.collection('geofenceStates').doc(uid), notice);
  const employee = member.data(), point = live.data(), state = observation.data();
  if (!canManage(admin, employee) || employee.active !== true) unavailable();

  // A stop, new fix, checkout or assignment edit can precede trigger delivery.
  // Only the exact evidence used by the trusted evaluator may authorize a send.
  if (stopReason(employee, attendance.data(), point, company.id, uid) ||
      state?.companyId !== company.id || state.employeeUid !== uid || state.incidentId !== notice.id ||
      state.shiftId !== incident.shiftId || state.shiftId !== point.shiftId || state.sharingId !== point.sharingId ||
      !incident.confirmedAt.isEqual(state.confirmedAt) || state.scope !== incident.scope ||
      !member.updateTime.isEqual(state.memberVersion) || !attendance.updateTime.isEqual(state.shiftVersion) ||
      !live.updateTime.isEqual(state.liveVersion) || !(point.updatedAt instanceof Timestamp) ||
      !point.updatedAt.isEqual(state.sampleAt) || !(point.fixAt instanceof Timestamp) || !point.fixAt.isEqual(state.fixAt) ||
      !(point.expiresAt instanceof Timestamp) || currentStatus(state) !== 'OUTSIDE') unavailable();
  if (!sequence && existing.exists) throw new HttpsError('already-exists', 'An initial notice was already sent for this incident.');
  if (sequence) {
    const initial = existing.data();
    if (initial?.kind !== 'INITIAL' || initial.sequence !== 0 || initial.incidentId !== notice.id ||
        initial.companyId !== company.id || initial.employeeUid !== uid || !validMessage(initial.message)) unavailable();
    // The initial document is the serialization point. A delayed retry of an
    // old request cannot become the next reminder even after another cooldown.
    const last = initial.lastReminderSequence ?? 0;
    if (sequence !== last + 1) throw new HttpsError('aborted', 'Reminder sequence changed. Refresh the notice.');
    const latest = last ? initial.lastReminderAt : initial.sentAt;
    if (!(latest instanceof Timestamp)) unavailable();
    const eligibleAt = Math.ceil(latest.toMillis()) + reminderCooldownMs;
    if (Date.now() < eligibleAt) {
      throw new HttpsError('resource-exhausted', 'Wait 30 minutes between notices.', { eligibleAt });
    }
    message = initial.message;
  }

  const { scope, shapes } = await loadZones(tx, company, uid);
  if (scope !== state.scope || !shapes.length || shapes.some(shape => !shape)) unavailable();
  const recipient = await auth.getUser(uid).catch(error => {
    if (error.code === 'auth/user-not-found') unavailable();
    throw error;
  });
  const now = Date.now();
  if (recipient.disabled || point.expiresAt.toMillis() <= now || currentStatus(state, now) !== 'OUTSIDE') unavailable();

  const delivery = sequence ? notice.parent.doc(notice.id + '~' + sequence) : notice;
  if (sequence) tx.update(notice, { lastReminderSequence: sequence, lastReminderAt: stamp(), updatedAt: stamp() });
  tx.create(delivery, {
    companyId: company.id, employeeUid: uid, incidentId: notice.id, sentBy: senderUid,
    employeeName: employee.displayName || null, employeeId: employee.employeeId || null,
    kind: sequence ? 'REMINDER' : 'INITIAL', sequence, status: 'SENT', sentAt: stamp(), updatedAt: stamp(),
    readAt: null, acknowledgedAt: null,
    message: message.trim(), senderName: senderName(admin) || 'Company admin',
  });
  return { noticeId: delivery.id, status: 'SENT' };
}

async function receipt(tx, company, notice, uid, action) {
  const item = (await tx.get(notice)).data();
  if (item?.companyId !== company.id || item.employeeUid !== uid) deny();
  // Older notices stored only the sender UID. Never give employees profile access.
  let name = item.senderName;
  if (!name && action === 'read' && validId(item.sentBy)) {
    const sender = (await tx.get(company.firestore.collection('users').doc(item.sentBy))).data();
    if (sender?.companyId === company.id && sender.role === 'admin') name = senderName(sender);
  }
  const result = status => ({ noticeId: notice.id, status, ...(name && { senderName: name }) });
  // Retrying a receipt cannot move the state backwards or replace its timestamp.
  if (item.status === 'ACKNOWLEDGED' || (item.status === 'READ' && action === 'read')) return result(item.status);
  if (action === 'read' && item.status === 'SENT') {
    tx.update(notice, { status: 'READ', readAt: stamp(), updatedAt: stamp() });
    return result('READ');
  }
  if (action === 'acknowledge' && item.status === 'READ' && item.readAt instanceof Timestamp) {
    tx.update(notice, { status: 'ACKNOWLEDGED', acknowledgedAt: stamp(), updatedAt: stamp() });
    return result('ACKNOWLEDGED');
  }
  throw new HttpsError('failed-precondition', 'Read the notice before acknowledging it.');
}

async function handleReturnNotice({ db, auth, request, action }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const { uid, token } = request.auth;
  const { data } = request;
  const sending = action === 'send' || action === 'remind';
  const field = sending ? 'incidentId' : 'noticeId';
  const sequence = action === 'remind' ? data?.sequence : 0;
  const allowed = ['companyId', field];
  if (action === 'remind') allowed.push('sequence');
  if (action === 'send') allowed.push('message');
  const message = data?.message === undefined ? defaultMessage : data.message;
  if (!validId(data?.companyId) || !validId(data[field]) ||
      !validMessage(message) || (action === 'remind' && (!Number.isSafeInteger(sequence) || sequence < 1)) ||
      Object.keys(data).some(key => !allowed.includes(key))) {
    throw new HttpsError('invalid-argument', 'Invalid return notice request.');
  }
  const account = await auth.getUser(uid);
  if (account.disabled || token.auth_time * 1000 < Date.parse(account.tokensValidAfterTime || '1970-01-01')) deny();
  return db.runTransaction(async tx => {
    const actor = (await tx.get(db.collection('users').doc(uid))).data();
    if (!activeSession(actor, token) || actor.companyId !== data.companyId ||
        actor.role !== (sending ? 'admin' : 'employee')) deny();
    const company = db.collection('companies').doc(actor.companyId);
    const notice = company.collection('returnNotices').doc(data[field]);
    return sending ? send(tx, company, notice, actor, uid, auth, message, sequence) : receipt(tx, company, notice, uid, action);
  });
}

module.exports = { handleReturnNotice };
