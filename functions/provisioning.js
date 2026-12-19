const { HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions');
const { isAdmin } = require('./policy');
const { randomUUID } = require('node:crypto');

function validateEmployee(data) {
  const fields = { displayName: 100, email: 254, phoneNumber: 16, employeeId: 50, department: 100, designation: 100 };
  const input = {};
  for (const [field, max] of Object.entries(fields)) {
    if (typeof data[field] !== 'string' || !data[field].trim() || data[field].trim().length > max) {
      throw new HttpsError('invalid-argument', `${field} is required and must be at most ${max} characters.`);
    }
    input[field] = data[field].trim();
  }
  input.email = input.email.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  if (!/^\+[1-9]\d{7,14}$/.test(input.phoneNumber)) throw new HttpsError('invalid-argument', 'Phone number must include + and country code, with no spaces.');
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(input.employeeId)) throw new HttpsError('invalid-argument', 'Employee ID may contain letters, numbers, hyphens and underscores.');
  const password = data.password;
  if (typeof password !== 'string' || password.length < 12 || password.length > 128 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9\s]/.test(password)) {
    throw new HttpsError('invalid-argument', 'Temporary password must be 12–128 characters with uppercase, lowercase, a number and a symbol.');
  }
  return { ...input, password };
}

function authCreationError(error) {
  switch (error.code) {
    case 'auth/email-already-exists': return new HttpsError('already-exists', 'An account already uses this email.');
    case 'auth/invalid-email': return new HttpsError('invalid-argument', 'Enter a valid email address.');
    case 'auth/invalid-password':
    case 'auth/password-does-not-meet-requirements': return new HttpsError('invalid-argument', 'The temporary password does not meet the Firebase password policy.');
    case 'auth/too-many-requests': return new HttpsError('resource-exhausted', 'Too many requests. Try again later.');
    case 'auth/insufficient-permission': return new HttpsError('failed-precondition', 'The backend service identity lacks Firebase Authentication permissions. Ask your Firebase project operator to check its IAM access.');
    case 'auth/operation-not-allowed': return new HttpsError('failed-precondition', 'Enable Email/Password authentication in Firebase Console.');
    default: return new HttpsError('internal', 'Account creation could not be confirmed. Check Authentication and the employee list before retrying.');
  }
}

// Auth and Firestore cannot share a transaction. Keep Auth disabled until the
// profile is committed, then enable sign-in. Only clean up the UID we created.
async function provisionEmployee({ auth, db, adminRef, admin, input, timestamp }) {
  let created;
  const operationId = randomUUID();
  try {
    created = await auth.createUser({ email: input.email, displayName: input.displayName, password: input.password, disabled: true });
    await db.runTransaction(async transaction => {
      const current = (await transaction.get(adminRef)).data();
      if (!isAdmin(current) || current.companyId !== admin.companyId) throw new HttpsError('permission-denied', 'Administrator access changed.');
      transaction.create(db.doc(`users/${created.uid}`), {
        email: created.email, displayName: input.displayName, phoneNumber: input.phoneNumber,
        employeeId: input.employeeId, department: input.department, designation: input.designation,
        role: 'employee', companyId: admin.companyId, active: true, operationId,
        createdAt: timestamp(), updatedAt: timestamp(),
      });
    });
    await auth.updateUser(created.uid, { disabled: false });
    return { uid: created.uid };
  } catch (error) {
    // Never log request.data, input, password, or the raw Auth error object.
    logger.error('Employee provisioning failed', { code: error.code ?? 'unknown', uid: created?.uid ?? null });
    if (!created) throw authCreationError(error);
    // A failed create may mean an unrelated profile already exists or the
    // commit response was lost. Never remove a different operation's record.
    const cleanupProfile = remove => db.runTransaction(async transaction => {
      const ref = db.doc(`users/${created.uid}`);
      const profile = (await transaction.get(ref)).data();
      if (!profile) return true;
      if (profile.operationId !== operationId) return false;
      if (remove) transaction.delete(ref);
      else transaction.update(ref, { active: false });
      return true;
    });
    let profileRemoved = false;
    let accountRemoved = false;
    try { profileRemoved = await cleanupProfile(true); } catch { /* Report recovery below. */ }
    try { await auth.deleteUser(created.uid); accountRemoved = true; }
    catch {
      // Also cover an ambiguous enable response. Best effort denies both layers.
      try { await auth.updateUser(created.uid, { disabled: true }); } catch { /* Operator recovery required. */ }
      try { await auth.revokeRefreshTokens(created.uid); } catch { /* Operator recovery required. */ }
    }
    if (!profileRemoved) {
      try { await cleanupProfile(false); } catch { /* Operator recovery required. */ }
    }
    if (!profileRemoved || !accountRemoved) {
      logger.error('Employee cleanup requires operator action', { uid: created.uid, profileRemoved, accountRemoved });
      throw new HttpsError('internal', 'Partial creation requires operator cleanup.', { reason: 'cleanup-required', uid: created.uid });
    }
    throw new HttpsError(error instanceof HttpsError ? error.code : 'unavailable', 'Creation failed; the new account and profile were removed.', { reason: 'rolled-back' });
  }
}
module.exports = { validateEmployee, provisionEmployee };
