const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');
const { createHash } = require('node:crypto');
const { activeSession } = require('./policy');
const { visitPhotoNames } = require('./visitPhotoNames');
const { thumbnailPath, decodeThumbnail } = require('./visitThumbnails');
const actions = ['upload', 'recoverUpload', 'submit', 'photo', 'thumbnail'];

// Existing receipts and downloads can still reference the former 5 MiB limit.
const uploadLimit = 500_000;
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
  const action = request.data?.action;
  const visitId = request.data?.visitId;
  let operation = 'validate request and authenticate';
  try {
    return await handleVisit({ auth, db, storage, request, trace: next => { operation = next; } });
  } catch (error) {
    logger.warn('Store visit request failed', {
      action: actions.includes(action) ? action : 'unknown',
      path: typeof visitId === 'string' && visitIdentifier.test(visitId) ? `visits/${visitId}` : undefined,
      operation, code: error.code ?? 'internal',
    });
    throw error;
  }
}

async function handleVisit({ auth, db, storage, request, trace }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  const caller = await auth.getUser(uid);
  if (caller.disabled || request.auth.token.auth_time * 1000 < Date.parse(caller.tokensValidAfterTime || '1970-01-01')) {
    throw new HttpsError('unauthenticated', 'Sign in again.');
  }

  const input = request.data;
  if (!input || typeof input.visitId !== 'string' || !visitIdentifier.test(input.visitId) ||
      !actions.includes(input.action)) {
    throw new HttpsError('invalid-argument', 'Invalid visit request.');
  }
  const profileRef = db.doc(`users/${uid}`);
  trace('read employee membership');
  const profile = (await profileRef.get()).data();
  if (!activeSession(profile, request.auth.token)) {
    throw new HttpsError('permission-denied', 'An active company membership is required.');
  }
  const { companyId } = profile;
  const visitRef = db.doc(`visits/${input.visitId}`);
  trace('read existing visit');
  const visit = (await visitRef.get()).data();
  const photoPrefix = (employeeUid, index) =>
    `visitPhotos/${encodeURIComponent(companyId)}/${encodeURIComponent(employeeUid)}/${input.visitId}/${index}-`;
  const photoFile = (employeeUid, index, key) => storage.bucket().file(photoPrefix(employeeUid, index) + key);
  const validIndex = Number.isInteger(input.index) && input.index >= 0 && input.index < maxPhotos;

  if (input.action === 'photo' || input.action === 'thumbnail') {
    function authorizePhoto(member) {
      if (!visit || visit.companyId !== companyId || !activeSession(member, request.auth.token) ||
          member.companyId !== companyId || !(member.role === 'admin' || visit.employeeUid === uid)) {
        throw new HttpsError('permission-denied', 'You do not have access to these photos.');
      }
    }
    authorizePhoto(profile);
    if (!validIndex || input.index >= visit.photoTypes.length) throw new HttpsError('not-found', 'Photo not found.');
    const parent = photoFile(visit.employeeUid, input.index, visit.photoKeys[input.index]);
    if (input.action === 'thumbnail') {
      const path = thumbnailPath(parent.name);
      if (visit.photoThumbnails?.[input.index] !== true || !path || !(await parent.exists())[0]) {
        throw new HttpsError('not-found', 'Preview unavailable.');
      }
      const [bytes] = await storage.bucket().file(path).download();
      authorizePhoto((await profileRef.get()).data());
      return { image: bytes.toString('base64'), contentType: 'image/jpeg' };
    }
    const [bytes] = await parent.download();
    authorizePhoto((await profileRef.get()).data());
    const filename = visit.photoFilenames?.[input.index] ??
      visitPhotoNames(input.visitId, visit, visit.createdAt.toDate())[input.index];
    return { image: bytes.toString('base64'), contentType: visit.photoTypes[input.index], filename };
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

  if (input.action === 'recoverUpload') {
    trace('recover uploaded photo receipt');
    if (!validIndex) throw new HttpsError('invalid-argument', 'Invalid photo position.');
    const prefix = photoPrefix(uid, input.index);
    const [files, nextPage] = await storage.bucket().getFiles({ prefix, maxResults: 2, autoPaginate: false });
    if (files.length !== 1 || nextPage) return { saved: false, photoKey: null };
    const [file] = files;
    const key = file.name.slice(prefix.length);
    const [metadata] = await file.getMetadata();
    const matches = photoIdentifier.test(key) && metadata.metadata?.shiftId === shiftId &&
      Object.hasOwn(imageTypes, metadata.contentType) && Number(metadata.size) > 0 && Number(metadata.size) <= maxPhotoBytes;
    const complete = matches && (metadata.metadata.thumbnail !== 'v1' ||
      (await storage.bucket().file(thumbnailPath(file.name)).exists())[0]);
    return { saved: false, photoKey: complete ? key : null };
  }

  if (input.action === 'upload') {
    trace('validate photo and verify active shift');
    if (!validIndex || typeof input.image !== 'string' || !input.image ||
        input.image.length > Math.ceil((uploadLimit - 1) / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.image)) {
      throw new HttpsError('invalid-argument', 'Choose a JPEG or PNG photo under 500 KB.');
    }
    const bytes = Buffer.from(input.image, 'base64');
    const contentType = Object.keys(imageTypes).find(type => imageTypes[type](bytes));
    if (!contentType || bytes.length >= uploadLimit) {
      throw new HttpsError('invalid-argument', 'Choose a JPEG or PNG photo under 500 KB.');
    }
    const thumbnail = input.thumbnail === undefined ? null : decodeThumbnail(input.thumbnail);
    const [state, shift] = await db.getAll(stateRef, shiftRef);
    assertOpenShift(state.data(), shift.data(), uid, companyId, shiftId);
    // The emulator may ignore object-generation preconditions. Distinct bytes
    // use distinct paths, so a retry cannot replace a referenced photo.
    const photoKey = createHash('sha256').update(bytes).digest('hex');
    const file = photoFile(uid, input.index, photoKey);
    async function createOnce(target, body, type, metadata) {
      try {
        await target.save(body, {
          resumable: false,
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: { contentType: type, cacheControl: 'private, no-store', metadata },
        });
      } catch (error) {
        if (Number(error.code) !== 412) throw error;
        const [existing] = await target.getMetadata();
        if (existing.metadata?.shiftId !== shiftId) throw new HttpsError('failed-precondition', 'Photo belongs to another shift.');
      }
    }
    trace('write photo to Storage');
    await createOnce(file, bytes, contentType, thumbnail ? { shiftId, thumbnail: 'v1' } : { shiftId });
    if (thumbnail) {
      trace('write private visit thumbnail');
      await createOnce(storage.bucket().file(thumbnailPath(file.name)), thumbnail, 'image/jpeg', { shiftId });
    }
    return { saved: false, photoKey };
  }

  trace('validate visit fields');
  const storeName = text(input.storeName, 120, true);
  const address = text(input.address, 240, true);
  const notes = text(input.notes, 1000, false);
  // Optional, client-supplied display text. Never use it as GPS evidence.
  if (input.placeName !== undefined && (typeof input.placeName !== 'string' ||
      input.placeName.length > 160 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(input.placeName))) {
    throw new HttpsError('invalid-argument', 'Invalid visit place name.');
  }
  const placeName = input.placeName?.trim().replace(/\s+/gu, ' ');
  const { photoKeys, location } = input;
  const { latitude, longitude, accuracy } = location ?? {};
  if (!Array.isArray(photoKeys) || photoKeys.length < 1 || photoKeys.length > maxPhotos ||
      !photoKeys.every(key => typeof key === 'string' && photoIdentifier.test(key)) ||
      ![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 || accuracy < 0 || accuracy > 100) {
    throw new HttpsError('invalid-argument', 'A valid GPS fix within 100 m and one to four photos are required.');
  }
  trace('verify uploaded photo metadata');
  const photoThumbnails = photoKeys.map(() => false);
  const photoTypes = await Promise.all(photoKeys.map(async (key, index) => {
    try {
      const file = photoFile(uid, index, key);
      const [metadata] = await file.getMetadata();
      if (metadata.metadata?.shiftId === shiftId && Object.hasOwn(imageTypes, metadata.contentType) &&
          Number(metadata.size) > 0 && Number(metadata.size) <= maxPhotoBytes) {
        photoThumbnails[index] = metadata.metadata.thumbnail === 'v1' &&
          (await storage.bucket().file(thumbnailPath(file.name)).exists())[0];
        return metadata.contentType;
      }
    } catch (error) {
      if (Number(error.code) !== 404) throw error;
    }
    throw new HttpsError('failed-precondition', `Photo ${index + 1} is missing. Retry the upload.`);
  }));
  trace('verify active shift and commit visit to Firestore');
  await db.runTransaction(async transaction => {
    const [currentProfile, state, shift, existing] = await transaction.getAll(profileRef, stateRef, shiftRef, visitRef);
    const member = currentProfile.data();
    if (!activeSession(member, request.auth.token) || member.role !== 'employee' || member.companyId !== companyId) {
      throw new HttpsError('permission-denied', 'Your company access has changed.');
    }
    if (existing.exists) {
      if (existing.get('employeeUid') === uid && existing.get('companyId') === companyId) return;
      throw new HttpsError('permission-denied', 'Visit ID unavailable.');
    }
    assertOpenShift(state.data(), shift.data(), uid, companyId, shiftId);
    const record = {
      companyId, employeeUid: uid, shiftId,
      employeeId: member.employeeId ?? null, employeeName: member.displayName ?? null,
      department: member.department ?? null, designation: member.designation ?? null,
      storeName, address, notes, location: { latitude, longitude, accuracy }, photoTypes, photoKeys, photoThumbnails,
      ...(placeName && { placeName }),
      createdAt: FieldValue.serverTimestamp(),
    };
    // Firestore's transaction read time is available before the commit timestamp.
    transaction.create(visitRef, {
      ...record,
      photoFilenames: visitPhotoNames(input.visitId, record, currentProfile.readTime.toDate()),
    });
  });
  return { saved: true };
}

module.exports = { storeVisit };
