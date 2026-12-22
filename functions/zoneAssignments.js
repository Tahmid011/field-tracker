const { HttpsError } = require('firebase-functions/v2/https');
const { FieldValue } = require('firebase-admin/firestore');
const { activeSession, isAdmin, canManage } = require('./policy');

const batchLimit = 200;
const employeeId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const zoneId = id => typeof id === 'string' && !!id && !id.includes('/') && !['.', '..'].includes(id) &&
  Buffer.byteLength(id) <= 1300;
const deny = () => { throw new HttpsError('permission-denied', 'Active company administrator required.'); };
const conflict = () => { throw new HttpsError('aborted', 'Assignments changed. Reload and review your changes.'); };

function parse(data) {
  const byEmployee = data?.side === 'employee';
  const validOwner = byEmployee ? employeeId : zoneId;
  const validItem = byEmployee ? zoneId : employeeId;
  if (!data || (!byEmployee && data.side !== 'zone') || !validOwner(data.id) ||
      Object.keys(data).some(key => !['companyId', 'side', 'id', 'add', 'remove'].includes(key)) ||
      !Array.isArray(data.add) || !Array.isArray(data.remove) ||
      data.add.length + data.remove.length > batchLimit || !(data.add.length + data.remove.length) ||
      !data.add.every(validItem) || !data.remove.every(item => validItem(item?.id) &&
        typeof item.version === 'string' && /^\d+:\d+$/.test(item.version) &&
        Object.keys(item).length === 2)) {
    throw new HttpsError('invalid-argument', 'Invalid assignment changes.');
  }
  const items = [...data.add.map(id => ({ id })), ...data.remove];
  if (new Set(items.map(item => item.id)).size !== items.length) {
    throw new HttpsError('invalid-argument', 'Duplicate assignment.');
  }
  return items.map(({ id, version }) => ({
    employeeUid: byEmployee ? data.id : id, zoneId: byEmployee ? id : data.id, version,
  }));
}

// Only the callable and membership cleanup maintain these derived deletion guards.
// No assignment means no stats document. Every change is committed with its links.
async function updateCounts(tx, company, deltas) {
  const refs = [...deltas.keys()].map(id => company.collection('zoneAssignmentStats').doc(id));
  const counts = await tx.getAll(...refs);
  for (const snap of counts) {
    const count = (snap.exists ? snap.get('count') : 0) + deltas.get(snap.id);
    if (!Number.isSafeInteger(count) || count < 0) conflict();
    const signal = company.collection('zoneSignals').doc(snap.id);
    if (count) {
      tx.set(snap.ref, { count });
      if (!snap.exists) tx.create(signal, { active: true, updatedAt: FieldValue.serverTimestamp() });
    } else {
      tx.delete(snap.ref);
      tx.delete(signal);
    }
  }
}

async function manageAssignments({ auth, db, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const { uid, token } = request.auth;
  const account = await auth.getUser(uid);
  if (account.disabled || token.auth_time * 1000 < Date.parse(account.tokensValidAfterTime || '1970-01-01')) deny();
  const changes = parse(request.data);
  return db.runTransaction(async tx => {
    const admin = (await tx.get(db.collection('users').doc(uid))).data();
    if (!activeSession(admin, token) || !isAdmin(admin) || admin.companyId !== request.data.companyId) deny();
    const company = db.collection('companies').doc(admin.companyId);
    const links = company.collection('zoneAssignments');
    const people = db.collection('users');
    const zones = company.collection('zones');
    const refs = new Map();
    for (const change of changes) {
      const { employeeUid, zoneId, version } = change;
      const link = links.doc(employeeUid + '~' + zoneId);
      refs.set(link.path, link);
      if (!version) {
        const user = people.doc(employeeUid), zone = zones.doc(zoneId);
        refs.set(user.path, user);
        refs.set(zone.path, zone);
      }
    }
    const docs = new Map((await tx.getAll(...refs.values())).map(s => [s.ref.path, s]));
    const deltas = new Map();
    for (const { employeeUid, zoneId, version } of changes) {
      const previous = docs.get(links.doc(employeeUid + '~' + zoneId).path);
      if (version) {
        const stamp = previous.data()?.assignedAt;
        if (!stamp || version !== stamp.seconds + ':' + stamp.nanoseconds) conflict();
      } else {
        if (previous.exists) conflict();
        const employee = docs.get(people.doc(employeeUid).path).data();
        if (!canManage(admin, employee)) deny();
        if (employee.active !== true || docs.get(zones.doc(zoneId).path).data()?.active !== true) {
          throw new HttpsError('failed-precondition', 'Only active employees and active zones can be linked.');
        }
      }
      deltas.set(zoneId, (deltas.get(zoneId) || 0) + (version ? -1 : 1));
    }
    await updateCounts(tx, company, deltas);
    for (const { employeeUid, zoneId, version } of changes) {
      const link = links.doc(employeeUid + '~' + zoneId);
      if (version) tx.delete(link);
      else tx.create(link, { companyId: admin.companyId, employeeUid, zoneId, assignedBy: uid,
        assignedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    }
    return { changed: changes.length };
  });
}

// Disabling access is reversible. Only a lost employee membership removes links.
// Check the current membership again on each page so retries and late events are safe.
async function cleanupMembership(db, uid, before, after) {
  if (!employeeId(uid) || before?.role !== 'employee' || !before.companyId ||
      (after?.role === 'employee' && after.companyId === before.companyId)) return;
  const company = db.collection('companies').doc(before.companyId);
  const query = company.collection('zoneAssignments').where('employeeUid', '==', uid).limit(batchLimit);
  let more;
  do {
    more = await db.runTransaction(async tx => {
      const current = (await tx.get(db.collection('users').doc(uid))).data();
      if (current?.role === 'employee' && current.companyId === before.companyId) return false;
      const links = await tx.get(query);
      if (links.empty) return false;
      const deltas = new Map(links.docs.map(link => [link.get('zoneId'), -1]));
      await updateCounts(tx, company, deltas);
      for (const link of links.docs) tx.delete(link.ref);
      return links.size === batchLimit;
    });
  } while (more);
}

// Read the current version so out-of-order deliveries cannot reactivate an old boundary.
async function publishZoneChange(db, companyId, id) {
  const company = db.collection('companies').doc(companyId);
  const signal = company.collection('zoneSignals').doc(id);
  await db.runTransaction(async tx => {
    if (!(await tx.get(signal)).exists) return;
    const zone = await tx.get(company.collection('zones').doc(id));
    if (zone.exists) tx.update(signal, { active: zone.get('active') === true, updatedAt: zone.get('updatedAt') });
  });
}

module.exports = { manageAssignments, cleanupMembership, publishZoneChange };
