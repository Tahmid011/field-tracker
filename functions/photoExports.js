const { HttpsError } = require('firebase-functions/v2/https');
const { FieldPath, Timestamp } = require('firebase-admin/firestore');
const { activeSession, isAdmin, canManage } = require('./policy');
const { buildPart, employeeFolders, pageSize } = require('./photoArchive');

const day = 86_400_000;
const lease = 10 * 60_000;
const jobs = 'storePhotoExports';
const deny = () => { throw new HttpsError('permission-denied', 'Active export owner required.'); };
const prefix = id => 'privatePhotoExports/' + id + '/';
const partFile = (bucket, id, part) => bucket.file(prefix(id) + part + '.zip');

function range(start, end, now) {
  function midnight(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(key)) return NaN;
    const utc = Date.parse(key + 'T00:00:00Z');
    if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== key) return NaN;
    return utc - 6 * 3600_000;
  }
  const from = midnight(start), through = midnight(end);
  if (!(through >= from && through - from < 90 * day && through <= now)) {
    throw new HttpsError('invalid-argument', 'Select 1 to 90 Dhaka dates through today.');
  }
  return { from, until: Math.min(through + day, now) };
}

async function admin({ auth, db }, uid, token) {
  if (!uid) deny();
  const [user, snapshot] = await Promise.all([auth.getUser(uid), db.collection('users').doc(uid).get()]);
  const member = snapshot.data();
  if (user.disabled || token.auth_time * 1000 < Date.parse(user.tokensValidAfterTime || '1970-01-01') ||
      !activeSession(member, token) || !isAdmin(member)) deny();
  return member;
}

function owned(job, uid, companyId) {
  if (!job || job.owner !== uid || job.companyId !== companyId || job.expires <= Date.now() ||
      job.state === 'cancelled') deny();
}

function summary(id, job) {
  const { state, start, end, employeeUid, visits, photos, missing, parts, bytes, expires, failures } = job;
  return { id, state, start, end, employeeUid, visits, photos, missing, parts, bytes, expires, failures };
}

async function control(env, request) {
  const { db } = env;
  const { uid, token } = request.auth || {};
  const member = await admin(env, uid, token);
  const { action, id, start, end, employeeUid = '' } = request.data || {};
  const pointer = db.collection('storePhotoExportOwners').doc(uid);
  // Local Firebase does not drive the Scheduler. Sweep on opening the panel too.
  if (action === 'status' && process.env.FUNCTIONS_EMULATOR === 'true') await cleanup(env);
  if (action === 'start') {
    const now = Date.now();
    const job = {
      ...range(start, end, now), start, end, employeeUid, owner: uid, companyId: member.companyId,
      authTime: token.auth_time, state: 'running', due: now, expires: now + 7 * day,
      parts: 0, photos: 0, missing: 0, visits: 0, bytes: 0, failures: 0, cursor: null,
    };
    if (typeof employeeUid !== 'string' || (employeeUid && (!/^[A-Za-z0-9_-]{1,128}$/.test(employeeUid) ||
        !canManage(member, (await db.collection('users').doc(employeeUid).get()).data())))) deny();
    const ref = db.collection(jobs).doc();
    await db.runTransaction(async tx => {
      const prior = (await tx.get(pointer)).data();
      if (prior) {
        const old = (await tx.get(db.collection(jobs).doc(prior.id))).data();
        if (old?.companyId === member.companyId && old.expires > now && old.state !== 'cancelled') {
          throw new HttpsError('already-exists', 'Close the existing export first.');
        }
      }
      tx.create(ref, job);
      tx.set(pointer, { id: ref.id });
    });
    return summary(ref.id, job);
  }
  const current = (await pointer.get()).data()?.id;
  if (!current && action === 'status') return null;
  if (!current || (action !== 'status' && current !== id)) deny();
  const ref = db.collection(jobs).doc(current);
  const job = (await ref.get()).data();
  if (action === 'status' && (!job || job.companyId !== member.companyId ||
      job.state === 'cancelled' || job.expires <= Date.now())) return null;
  owned(job, uid, member.companyId);
  if (action === 'cancel') {
    await ref.update({ state: 'cancelled', due: null, expires: Date.now() });
    return null;
  }
  if (action === 'advance' && process.env.FUNCTIONS_EMULATOR === 'true') {
    await work(env, ref);
    return control(env, { ...request, data: { action: 'status' } });
  }
  if (action !== 'status') deny();
  return summary(current, job);
}

async function page(db, job) {
  let query = db.collection('visits').where('companyId', '==', job.companyId);
  if (job.employeeUid) query = query.where('employeeUid', '==', job.employeeUid);
  query = query.where('createdAt', '>=', Timestamp.fromMillis(job.from))
    .where('createdAt', '<', Timestamp.fromMillis(job.until))
    .orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
  if (job.cursor) query = query.startAfter(job.cursor.time, job.cursor.id);
  return (await query.limit(pageSize).get()).docs;
}

// Claim one page. A timed-out invocation leaves the old cursor and a recoverable lease.
async function work(env, ref) {
  const { db, bucket } = env;
  const now = Date.now();
  const job = await db.runTransaction(async tx => {
    const j = (await tx.get(ref)).data();
    if (!j || j.state !== 'running' || j.due > now || j.expires <= now) return null;
    tx.update(ref, { due: now + lease });
    return j;
  });
  if (!job) return;
  let changes;
  try {
    const member = await admin(env, job.owner, { auth_time: job.authTime });
    owned(job, job.owner, member.companyId);
    const docs = await page(db, job);
    const folders = await employeeFolders(db, ref, docs);
    const result = await buildPart(job, docs, bucket, now + 60_000, folders);
    changes = { due: Date.now(), failures: 0 };
    if (result.zip) {
      await partFile(bucket, ref.id, job.parts + 1).save(result.zip, {
        resumable: false, metadata: { contentType: 'application/zip', cacheControl: 'private, no-store' },
      });
      Object.assign(changes, {
        parts: job.parts + 1, bytes: job.bytes + result.zip.length, cursor: result.cursor,
        visits: job.visits + result.visits, photos: job.photos + result.photos, missing: job.missing + result.missing,
      });
    }
    if (result.done) Object.assign(changes, { state: 'ready', expires: Date.now() + day, due: null });
  } catch (error) {
    const failed = job.failures >= 4 || error.code === 'permission-denied';
    console.warn('Photo export part failed', { code: error.code, part: job.parts + 1 });
    changes = failed ? { state: 'failed', due: null, expires: Date.now() + day }
      : { due: Date.now() + 60_000, failures: job.failures + 1 };
  }
  await db.runTransaction(async tx => {
    const j = (await tx.get(ref)).data();
    if (j?.state === 'running' && j.due === now + lease && j.expires > Date.now()) tx.update(ref, changes);
  });
}

async function runQueue(env) {
  const stop = Date.now() + 180_000;
  while (Date.now() < stop) {
    const now = Date.now();
    const due = await env.db.collection(jobs).where('due', '>=', 0).where('due', '<=', now).orderBy('due').limit(1).get();
    if (due.empty) break;
    const ref = due.docs[0].ref;
    if (due.docs[0].data().expires <= now) await ref.update({ due: null });
    else await work(env, ref);
  }
}

async function cleanup({ db, bucket }, now = Date.now()) {
  // Wait out any in-flight writer before deleting its prefix. Repeat on the next sweep.
  const expired = await db.collection(jobs).where('expires', '<=', now - lease).limit(10).get();
  for (const doc of expired.docs) {
    const [files] = await bucket.getFiles({ prefix: prefix(doc.id), maxResults: 100, autoPaginate: false });
    await Promise.all(files.map(file => file.delete({ ignoreNotFound: true })));
    const folders = await doc.ref.collection('folders').limit(400).get();
    if (!folders.empty) {
      const batch = db.batch();
      folders.docs.forEach(s => batch.delete(s.ref));
      await batch.commit();
    }
    if (files.length < 100 && folders.size < 400) await db.runTransaction(async tx => {
      const owner = db.collection('storePhotoExportOwners').doc(doc.data().owner);
      if ((await tx.get(owner)).data()?.id === doc.id) tx.delete(owner);
      tx.delete(doc.ref);
    });
  }
}

async function download(env, bearer, id, part) {
  if (!/^Bearer \S+$/.test(bearer) || typeof id !== 'string' || !/^[A-Za-z0-9]{20}$/.test(id) ||
      !Number.isSafeInteger(part) || part < 1) deny();
  const token = await env.auth.verifyIdToken(bearer.slice(7), true);
  async function check() {
    const member = await admin(env, token.uid, token);
    const job = (await env.db.collection(jobs).doc(id).get()).data();
    owned(job, token.uid, member.companyId);
    if (part > job.parts || job.state !== 'ready') deny();
  }
  await check();
  const [bytes] = await partFile(env.bucket, id, part).download();
  await check();
  return bytes;
}

module.exports = { control, runQueue, cleanup, download, range, work };
