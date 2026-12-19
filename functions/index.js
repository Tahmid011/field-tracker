const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { randomBytes } = require('node:crypto');
const { activeSession, isAdmin, canManage } = require('./policy');
initializeApp();
const auth = getAuth();

function requireLocalServices() {
  if (process.env.FUNCTIONS_EMULATOR === 'true' &&
      (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    throw new HttpsError('unavailable', 'Start the local Auth and Firestore emulators.');
  }
}

// Load Firestore and the handlers on invocation so callable discovery can finish on a cold start.
exports.recordAttendance = onCall({ region: 'us-central1', maxInstances: 10 }, request => {
  requireLocalServices();
  const { getFirestore } = require('firebase-admin/firestore');
  const { recordAttendance } = require('./attendance');
  return recordAttendance({ auth, db: getFirestore(), request });
});

exports.storeVisit = onCall({ region: 'us-central1', maxInstances: 10, timeoutSeconds: 60 }, request => {
  if (process.env.FUNCTIONS_EMULATOR === 'true' &&
      (!process.env.FIREBASE_STORAGE_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    throw new HttpsError('unavailable', 'Start the local Auth, Firestore, and Storage emulators for store visits.');
  }
  const { getFirestore } = require('firebase-admin/firestore');
  const { getStorage } = require('firebase-admin/storage');
  const { storeVisit } = require('./visits');
  return storeVisit({ auth, db: getFirestore(), storage: getStorage(), request });
});

exports.chat = onCall({ region: 'us-central1', maxInstances: 10 }, request => {
  if (process.env.FUNCTIONS_EMULATOR === 'true' &&
      (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      ((request.data?.attachment || request.data?.action === 'attachment') && !process.env.FIREBASE_STORAGE_EMULATOR_HOST))) {
    throw new HttpsError('unavailable', 'Start the local Firebase emulators for chat.');
  }
  const { getFirestore } = require('firebase-admin/firestore');
  const { getStorage } = require('firebase-admin/storage');
  const { chat } = require('./chat');
  return chat({ auth, db: getFirestore(), storage: getStorage(), request });
});

exports.manageEmployee = onCall({ region: 'us-central1', maxInstances: 10 }, async request => {
  requireLocalServices();
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  // Verify revocation/disabled status as well as the callable's token signature.
  const caller = await auth.getUser(request.auth.uid);
  if (caller.disabled || request.auth.token.auth_time * 1000 < Date.parse(caller.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again.');
  }
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const db = getFirestore();
  const adminRef = db.doc(`users/${request.auth.uid}`);
  const admin = (await adminRef.get()).data();
  if (!activeSession(admin, request.auth.token) || !isAdmin(admin)) throw new HttpsError('permission-denied', 'Active administrator required.');
  const data = request.data;
  if (!data || !['create', 'update'].includes(data.action) || typeof data.displayName !== 'string' || !data.displayName.trim() || data.displayName.trim().length > 100) {
    throw new HttpsError('invalid-argument', 'Valid action and name required.');
  }
  const allowed = data.action === 'create'
    ? ['action', 'displayName', 'email', 'phoneNumber', 'employeeId', 'department', 'designation', 'password']
    : ['action', 'displayName', 'uid', 'active'];
  if (Object.keys(data).some(key => !allowed.includes(key))) throw new HttpsError('invalid-argument', 'Unexpected fields.');
  const displayName = data.displayName.trim();
  if (data.action === 'create') {
    const { validateEmployee, provisionEmployee } = require('./provisioning');
    return provisionEmployee({ auth, db, adminRef, admin, input: validateEmployee(data), timestamp: () => FieldValue.serverTimestamp() });
  }
  if (typeof data.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.uid) || typeof data.active !== 'boolean') throw new HttpsError('invalid-argument', 'Valid employee and status required.');
  const targetRef = db.doc(`users/${data.uid}`);
  const operationId = randomBytes(16).toString('hex');
  // Deny data access first. A failed Auth operation leaves the membership inactive.
  await db.runTransaction(async transaction => {
    const currentAdmin = (await transaction.get(adminRef)).data();
    const employee = (await transaction.get(targetRef)).data();
    if (!canManage(currentAdmin, employee)) throw new HttpsError('permission-denied', 'Employee is outside your authority.');
    transaction.update(targetRef, {
      displayName, active: false, operationId, updatedAt: FieldValue.serverTimestamp(),
      ...(!data.active && { sessionsRevokedAt: FieldValue.serverTimestamp() }),
    });
  });
  await auth.updateUser(data.uid, { displayName, disabled: !data.active });
  if (!data.active) await auth.revokeRefreshTokens(data.uid);
  if (data.active) await db.runTransaction(async transaction => {
    const currentAdmin = (await transaction.get(adminRef)).data();
    const employee = (await transaction.get(targetRef)).data();
    if (!canManage(currentAdmin, employee)) throw new HttpsError('permission-denied', 'Access changed.');
    if (employee.operationId !== operationId) throw new HttpsError('aborted', 'Another update superseded this operation. Refresh and retry.');
    transaction.update(targetRef, { active: true, updatedAt: FieldValue.serverTimestamp() });
  });
  return { uid: data.uid };
});
