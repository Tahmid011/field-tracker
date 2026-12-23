const { createHash } = require('node:crypto');
const { Timestamp, FieldValue } = require('firebase-admin/firestore');
const { prepare } = require('./geofenceGeometry');
const { sampleDecision, effectiveStatus } = require('./geofence');

const ms = stamp => stamp instanceof Timestamp ? stamp.toMillis() : NaN;
const stamp = value => Number.isFinite(value) ? Timestamp.fromMillis(value) : null;
const validId = id => typeof id === 'string' && !!id.trim() && !id.includes('/') &&
  id !== '.' && id !== '..' && Buffer.byteLength(id) <= 1500;
const version = snapshot => [snapshot.updateTime.seconds, snapshot.updateTime.nanoseconds];
const cache = new WeakMap();

function currentStatus(data, now) {
  return effectiveStatus(data && { ...data, sampleAt: ms(data.sampleAt), validUntil: ms(data.validUntil) }, now);
}

// Check Firestore's own version inside every transaction. A warm instance needs
// only a projected read unless the version changed. Never trust an async signal.
async function loadZones(tx, company, uid) {
  const links = await tx.get(company.collection('zoneAssignments').where('employeeUid', '==', uid));
  const refs = new Map();
  let invalid = false;
  for (const link of links.docs) {
    const id = link.get('zoneId');
    if (!validId(id) || link.get('companyId') !== company.id || link.id !== uid + '~' + id) {
      invalid = true;
      continue;
    }
    refs.set(id, link);
  }
  const db = company.firestore;
  if (!cache.has(db)) cache.set(db, new Map());
  const saved = cache.get(db);
  const warm = [], cold = [];
  for (const id of refs.keys()) {
    const ref = company.collection('zones').doc(id);
    (saved.has(ref.path) ? warm : cold).push(ref);
  }
  const loaded = new Map();
  if (warm.length) {
    for (const doc of await tx.getAll(...warm, { fieldMask: ['active'] })) {
      const entry = saved.get(doc.ref.path);
      if (!doc.exists) invalid = true;
      else if (entry?.time.isEqual(doc.updateTime)) loaded.set(doc.id, entry);
      else cold.push(doc.ref);
    }
  }
  if (cold.length) {
    for (const doc of await tx.getAll(...cold)) {
      if (!doc.exists) { invalid = true; continue; }
      const entry = { time: doc.updateTime, active: doc.get('active'), shape: prepare(doc.data()) };
      loaded.set(doc.id, entry);
      saved.set(doc.ref.path, entry);
      if (saved.size > 512) saved.delete(saved.keys().next().value);
    }
  }
  const versions = [], shapes = [], zoneIds = [];
  let changedAt = 0;
  for (const [id, link] of refs) {
    const zone = loaded.get(id);
    if (!zone || zone.active === false) continue;
    changedAt = Math.max(changedAt, ms(link.updateTime), ms(zone.time));
    versions.push([id, version(link), zone.time.seconds, zone.time.nanoseconds]);
    zoneIds.push(id);
    shapes.push(zone.shape);
  }
  if (invalid) shapes.push(null);
  const scope = createHash('sha256').update(JSON.stringify([invalid, versions])).digest('hex');
  return { scope, shapes, zoneIds, changedAt };
}

function resolve(tx, company, previous, reason, at) {
  if (!previous?.incidentId) return;
  tx.update(company.collection('geofenceIncidents').doc(previous.incidentId), {
    resolution: reason, resolvedAt: reason === 'RETURNED' ? at : FieldValue.serverTimestamp(),
    returnedAt: reason === 'RETURNED' ? at : null,
    durationMs: reason === 'RETURNED' ? Math.max(0, ms(at) - ms(previous.confirmedAt)) : null,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

function stopReason(member, shift, point, companyId, uid) {
  if (member?.companyId !== companyId || member.role !== 'employee') return 'MEMBERSHIP_ENDED';
  if (member.active !== true) return 'INACTIVE';
  if (shift?.employeeUid !== uid || shift.companyId !== companyId || !validId(shift.shiftId)) return 'CHECKED_OUT';
  if (!point || point.shiftId !== shift.shiftId || point.companyId !== companyId ||
      !validId(point.sharingId) || point.sharingStoppedAt != null) return 'SHARING_ENDED';
  if (ms(point.updatedAt) <= ms(member.sessionsRevokedAt)) return 'SESSION_REVOKED';
}

// A lifecycle event may invalidate evidence but can never turn an old fix into
// a new observation. Only the exact current liveLocations revision may advance.
async function reconcile(db, companyId, uid, liveVersion, precedingVersion) {
  if (!validId(companyId) || !validId(uid)) return;
  const company = db.collection('companies').doc(companyId);
  const state = company.collection('geofenceStates').doc(uid);
  return db.runTransaction(async tx => {
    const prior = (await tx.get(state)).data();
    if (!liveVersion && (!prior || prior.status === 'NOT_TRACKING')) return;
    const [user, attendance, live] = await tx.getAll(db.collection('users').doc(uid),
      db.collection('attendanceState').doc(uid), db.collection('liveLocations').doc(uid));
    if (liveVersion && !liveVersion.isEqual(live.updateTime)) return;
    const point = live.data();
    const reason = stopReason(user.data(), attendance.data(), point, companyId, uid);
    const base = { companyId, employeeUid: uid, updatedAt: FieldValue.serverTimestamp() };
    if (reason) {
      if (!prior || prior.status === 'NOT_TRACKING') return;
      resolve(tx, company, prior, reason);
      tx.set(state, { ...base, status: 'NOT_TRACKING', reason, zoneIds: [], incidentId: null,
        sampleAt: prior.sampleAt, fixAt: prior.fixAt });
      return;
    }
    const sampleAt = ms(point.updatedAt);
    const fixAt = ms(point.fixAt);
    const sameSession = prior?.shiftId === point.shiftId && prior.sharingId === point.sharingId &&
      attendance.updateTime.isEqual(prior.shiftVersion) && user.updateTime.isEqual(prior.memberVersion);
    const newSample = liveVersion && Number.isFinite(sampleAt) && Number.isFinite(fixAt) &&
      !(sampleAt <= ms(prior?.sampleAt) || fixAt <= ms(prior?.fixAt));
    if (liveVersion && !newSample && sameSession && Number.isFinite(fixAt) && Number.isFinite(sampleAt)) return;

    const { scope, shapes, zoneIds, changedAt } = await loadZones(tx, company, uid);
    const sameScope = sameSession && prior.scope === scope;
    if (sameScope && (!liveVersion || (!shapes.length && prior.status === 'UNASSIGNED'))) return;
    const old = sameScope ? prior : null;
    // A skipped revision could have contained an unreliable fix. It breaks the
    // confirmation chain even if the two observed timestamps look plausible.
    const consecutive = precedingVersion === undefined || precedingVersion?.isEqual(old?.liveVersion);
    const previous = old && consecutive && { status: old.status, sampleAt: ms(old.sampleAt), fixAt: ms(old.fixAt),
      precisionMode: old.precisionMode, validUntil: ms(old.validUntil) };
    const now = Date.now();
    const decision = newSample && sampleAt >= changedAt && sampleAt >= ms(attendance.updateTime) &&
      sampleAt >= ms(user.updateTime)
      ? sampleDecision(previous, shapes, { ...point, sampleAt, fixAt, expiresAt: ms(point.expiresAt) }, now)
      : null;

    if (!sameScope) resolve(tx, company, prior, !sameSession ? 'SESSION_CHANGED' :
      shapes.length ? 'ZONES_CHANGED' : 'UNASSIGNED');
    const status = decision?.status ?? (shapes.length ? 'UNKNOWN' : 'UNASSIGNED');
    const next = { ...base, status, zoneIds, scope, shiftId: point.shiftId, sharingId: point.sharingId,
      memberVersion: user.updateTime, shiftVersion: attendance.updateTime, liveVersion: live.updateTime,
      sampleAt: newSample ? point.updatedAt : prior?.sampleAt ?? null,
      fixAt: newSample ? point.fixAt : prior?.fixAt ?? null,
      precisionMode: decision?.precisionMode ?? null, validUntil: stamp(decision?.validUntil), pendingAt: stamp(decision?.pendingAt),
      incidentId: old?.incidentId ?? null, confirmedAt: old?.confirmedAt ?? null,
      firstOutsideAt: old?.firstOutsideAt ?? null };
    if (status === 'OUTSIDE' && !next.incidentId) {
      const ref = company.collection('geofenceIncidents').doc();
      next.incidentId = ref.id;
      next.confirmedAt = point.updatedAt;
      next.firstOutsideAt = old.pendingAt;
      tx.create(ref, { ...base, shiftId: point.shiftId, zoneIds, scope, firstOutsideAt: old.pendingAt,
        confirmedAt: point.updatedAt, createdAt: FieldValue.serverTimestamp(),
        resolution: null, returnedAt: null, durationMs: null, resolvedAt: null });
    } else if (status === 'INSIDE' && next.incidentId) {
      resolve(tx, company, old, 'RETURNED', point.updatedAt);
      next.incidentId = next.firstOutsideAt = next.confirmedAt = null;
    }
    tx.set(state, next);
  });
}

async function zoneChanged(db, companyId, zoneId) {
  const query = db.collection('companies').doc(companyId).collection('zoneAssignments')
    .where('zoneId', '==', zoneId).limit(100);
  let last;
  for (;;) {
    const page = await (last ? query.startAfter(last) : query).get();
    for (let i = 0; i < page.size; i += 10) {
      await Promise.all(page.docs.slice(i, i + 10).map(link => reconcile(db, companyId, link.get('employeeUid'))));
    }
    if (page.size < 100) return;
    last = page.docs.at(-1);
  }
}

module.exports = { reconcile, zoneChanged, currentStatus, loadZones, stopReason };
