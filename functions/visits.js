const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { createHash } = require('node:crypto');

const maxPhotoBytes = 5 * 1024 * 1024;
const maxPhotos = 4;
const visitIdentifier = /^[A-Za-z0-9]{20}$/;
const photoIdentifier = /^[a-f0-9]{64}$/;
const imageTypes = {
  'image/jpeg': bytes => bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
  'image/png': bytes => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
};

function text(value, max, required) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new HttpsError('invalid-argument', 'Enter a store name and address within the form limits.');
  }
  return value.trim();
}

function validShift(state, shift, uid, companyId, shiftId) {
  return state?.shiftId === shiftId && state.employeeUid === uid && state.companyId === companyId &&
    shift?.employeeUid === uid && shift.companyId === companyId && shift.checkOutAt === null;
}

function assertOpenShift(state, shift, uid, companyId, shiftId) {
  if (!validShift(state, shift, uid, companyId, shiftId)) {
    throw new HttpsError('failed-precondition', 'The shift for this visit has ended. Check in before starting another visit.', { reason: 'shift-ended' });
  }
}

async function storeVisit({ auth, db, storage, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  const caller = await auth.getUser(uid);
  if (caller.disabled || request.auth.token.auth_time * 1000 < Date.parse(caller.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again.');
  }

  const input = request.data;
  if (!input || typeof input.visitId !== 'string' || !visitIdentifier.test(input.visitId) ||
      !['upload', 'submit', 'photo'].includes(input.action)) {
    throw new HttpsError('invalid-argument', 'Invalid visit request.');
  }
  const profileRef = db.doc(`users/${uid}`);
  const profile = (await profileRef.get()).data();
  if (!profile?.active || typeof profile.companyId !== 'string' || !profile.companyId.trim()) {
    throw new HttpsError('permission-denied', 'An active company membership is required.');
  }
  const { companyId } = profile;
  const visitRef = db.doc(`visits/${input.visitId}`);
  const visit = (await visitRef.get()).data();
  const photoFile = (employeeUid, index, key) => storage.bucket().file(
    `visitPhotos/${encodeURIComponent(companyId)}/${encodeURIComponent(employeeUid)}/${input.visitId}/${index}-${key}`);
  const validIndex = Number.isInteger(input.index) && input.index >= 0 && input.index < maxPhotos;

  if (input.action === 'photo') {
    if (!visit || visit.companyId !== companyId ||
        !(profile.role === 'admin' || (profile.role === 'employee' && visit.employeeUid === uid))) {
      throw new HttpsError('permission-denied', 'You do not have access to these photos.');
    }
    if (!validIndex || input.index >= visit.photoTypes.length) throw new HttpsError('not-found', 'Photo not found.');
    const [bytes] = await photoFile(visit.employeeUid, input.index, visit.photoKeys[input.index]).download();
    return { image: bytes.toString('base64'), contentType: visit.photoTypes[input.index] };
  }

  if (profile.role !== 'employee') throw new HttpsError('permission-denied', 'An employee account is required.');
  if (visit) {
    if (visit.employeeUid !== uid || visit.companyId !== companyId) throw new HttpsError('permission-denied', 'Visit ID unavailable.');
    return { saved: true };
  }
  const { shiftId } = input;
  if (typeof shiftId !== 'string' || !shiftId || shiftId.length > 150 || shiftId.includes('/')) {
    throw new HttpsError('invalid-argument', 'A valid shift is required.');
  }
  const stateRef = db.doc(`attendanceState/${uid}`);
  const shiftRef = db.doc(`attendance/${shiftId}`);

  if (input.action === 'upload') {
    if (!validIndex || typeof input.image !== 'string' || !input.image ||
        input.image.length > Math.ceil(maxPhotoBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.image)) {
      throw new HttpsError('invalid-argument', 'Choose a JPEG or PNG photo up to 5 MB.');
    }
    const bytes = Buffer.from(input.image, 'base64');
    const contentType = Object.keys(imageTypes).find(type => imageTypes[type](bytes));
    if (!contentType || bytes.length > maxPhotoBytes) {
      throw new HttpsError('invalid-argument', 'Choose a JPEG or PNG photo up to 5 MB.');
    }
    const [state, shift] = await db.getAll(stateRef, shiftRef);
    assertOpenShift(state.data(), shift.data(), uid, companyId, shiftId);
    // The emulator may ignore object-generation preconditions. Distinct bytes
    // use distinct paths, so a retry cannot replace a referenced photo.
    const photoKey = createHash('sha256').update(bytes).digest('hex');
    const file = photoFile(uid, input.index, photoKey);
    try {
      await file.save(bytes, {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType, cacheControl: 'private, no-store', metadata: { shiftId } },
      });
    } catch (error) {
      if (Number(error.code) !== 412) throw error;
      const [metadata] = await file.getMetadata();
      if (metadata.metadata?.shiftId !== shiftId) throw new HttpsError('failed-precondition', 'Photo belongs to another shift.');
    }
    return { saved: false, photoKey };
  }

  const storeName = text(input.storeName, 120, true);
  const address = text(input.address, 240, true);
  const notes = text(input.notes, 1000, false);
  const { photoKeys, location } = input;
  const { latitude, longitude, accuracy } = location ?? {};
  if (!Array.isArray(photoKeys) || photoKeys.length < 1 || photoKeys.length > maxPhotos ||
      !photoKeys.every(key => typeof key === 'string' && photoIdentifier.test(key)) ||
      ![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 || accuracy < 0 || accuracy > 100) {
    throw new HttpsError('invalid-argument', 'A valid GPS fix within 100 m and one to four photos are required.');
  }
  const photoTypes = await Promise.all(photoKeys.map(async (key, index) => {
    try {
      const [metadata] = await photoFile(uid, index, key).getMetadata();
      if (metadata.metadata?.shiftId === shiftId && Object.hasOwn(imageTypes, metadata.contentType) &&
          Number(metadata.size) > 0 && Number(metadata.size) <= maxPhotoBytes) return metadata.contentType;
    } catch (error) {
      if (Number(error.code) !== 404) throw error;
    }
    throw new HttpsError('failed-precondition', `Photo ${index + 1} is missing. Retry the upload.`);
  }));
  await db.runTransaction(async transaction => {
    const [currentProfile, state, shift, existing] = await transaction.getAll(profileRef, stateRef, shiftRef, visitRef);
    const member = currentProfile.data();
    if (!member?.active || member.role !== 'employee' || member.companyId !== companyId) {
      throw new HttpsError('permission-denied', 'Your company access has changed.');
    }
    if (existing.exists) {
      if (existing.get('employeeUid') === uid && existing.get('companyId') === companyId) return;
      throw new HttpsError('permission-denied', 'Visit ID unavailable.');
    }
    assertOpenShift(state.data(), shift.data(), uid, companyId, shiftId);
    transaction.create(visitRef, {
      companyId, employeeUid: uid, shiftId,
      employeeId: member.employeeId ?? null, employeeName: member.displayName ?? null,
      department: member.department ?? null, designation: member.designation ?? null,
      storeName, address, notes, location: { latitude, longitude, accuracy }, photoTypes, photoKeys,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { saved: true };
}

module.exports = { storeVisit };
