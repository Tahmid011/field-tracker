const { Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');

const attendanceDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' });
const locationRetentionMs = 30 * 24 * 60 * 60 * 1000;

function validate(data) {
  if (!data || !['check-in', 'check-out'].includes(data.action) ||
      Object.keys(data).some(key => !['action', 'location', 'shiftId'].includes(key))) {
    throw new HttpsError('invalid-argument', 'Invalid attendance request.');
  }
  if (data.action === 'check-out' && (typeof data.shiftId !== 'string' || data.shiftId.length > 150 || !data.shiftId || data.shiftId.includes('/'))) {
    throw new HttpsError('invalid-argument', 'Select the open shift.');
  }
  const { latitude, longitude, accuracy } = data.location ?? {};
  if (![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0) {
    throw new HttpsError('invalid-argument', 'A valid GPS reading and accuracy are required.');
  }
  return { latitude: Math.round(latitude * 10000) / 10000, longitude: Math.round(longitude * 10000) / 10000, accuracy: Math.round(accuracy) };
}

async function recordAttendance({ auth, db, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  const caller = await auth.getUser(uid);
  if (caller.disabled || request.auth.token.auth_time * 1000 < Date.parse(caller.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again.');
  }
  const data = request.data;
  const location = validate(data);
  const stateRef = db.collection('attendanceState').doc(uid);
  return db.runTransaction(async transaction => {
    const [member, state] = await transaction.getAll(db.collection('users').doc(uid), stateRef);
    const profile = member.data();
    if (profile?.active !== true || profile.role !== 'employee' || typeof profile.companyId !== 'string' || !profile.companyId.trim()) {
      throw new HttpsError('permission-denied', 'An active employee account is required.');
    }
    const { companyId } = profile;
    const openShiftId = state.get('shiftId');
    const now = Timestamp.now();
    const day = attendanceDay.format(now.toDate());
    const checkingIn = data.action === 'check-in';
    if (checkingIn && openShiftId) throw new HttpsError('failed-precondition', 'Check out of your open shift first.');
    if (!checkingIn && (!openShiftId || openShiftId !== data.shiftId || state.get('companyId') !== companyId)) {
      throw new HttpsError('failed-precondition', 'There is no matching open shift. Refresh your attendance.');
    }
    const shiftRef = db.collection('attendance').doc(checkingIn ? `${uid}_${day}` : openShiftId);
    const shift = await transaction.get(shiftRef);
    if (checkingIn) {
      if (shift.exists) throw new HttpsError('failed-precondition', 'Attendance is already recorded for today.');
      const { employeeId, displayName, department, designation } = profile;
      transaction.create(shiftRef, {
        employeeUid: uid, companyId, day, checkInAt: now, checkOutAt: null, workedSeconds: null,
        employeeId: employeeId ?? null,
        employeeName: displayName ?? null,
        department: department ?? null,
        designation: designation ?? null,
      });
      transaction.set(stateRef, { employeeUid: uid, companyId, shiftId: shiftRef.id });
    } else {
      const record = shift.data();
      if (!record || record.employeeUid !== uid || record.companyId !== companyId || record.checkOutAt) {
        throw new HttpsError('failed-precondition', 'The selected shift cannot be closed.');
      }
      const workedSeconds = Math.max(0, Math.floor((now.toMillis() - record.checkInAt.toMillis()) / 1000));
      transaction.update(shiftRef, { checkOutAt: now, workedSeconds });
      transaction.delete(stateRef);
      transaction.delete(db.collection('liveLocations').doc(uid));
    }
    transaction.create(db.collection('attendanceLocations').doc(`${shiftRef.id}_${data.action}`), {
      employeeUid: uid, companyId, shiftId: shiftRef.id, action: data.action, ...location,
      expiresAt: Timestamp.fromMillis(now.toMillis() + locationRetentionMs),
    });
    return { shiftId: shiftRef.id };
  });
}

module.exports = { recordAttendance };
