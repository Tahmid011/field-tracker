const { zipSync } = require('fflate');
const { createHash } = require('node:crypto');
const { visitPhotoNames } = require('./visitPhotoNames');

const pageSize = 50;
const maxBytes = 24_000_000;
const root = 'FieldTrack_StorePhotos/';
const wallTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Dhaka', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

function folder(visit) {
  const safe = (value, limit) => Array.from(String(value || '').normalize('NFKC')
    .replace(/[^\p{L}\p{M}\p{N}-]+/gu, '_').replace(/^_+|_+$/g, '')).slice(0, limit).join('');
  const name = safe(visit.employeeName, 32) || 'Employee';
  const id = safe(visit.employeeId, 50) || safe(visit.employeeUid, 24) || 'Unknown';
  return name + '_' + (id.match(/^[a-z0-9_-]+$/i) ? id : Array.from(id).slice(0, 24).join(''));
}

// Resolve only employees on this page. Freeze the newest visit's folder across
// parts and distinguish different people whose names and IDs sanitize alike.
const hash = text => createHash('sha256').update(text).digest('hex');
async function employeeFolders(db, ref, docs) {
  const roster = ref.collection('folders');
  const candidates = new Map();
  for (const doc of docs) {
    const visit = doc.data();
    if (!candidates.has(visit.employeeUid)) candidates.set(visit.employeeUid, folder(visit));
  }
  const names = new Map();
  if (!candidates.size) return names;
  const person = uid => roster.doc('person-' + hash(uid));
  const claim = name => roster.doc('name-' + hash(name.toLowerCase()));
  const existing = await db.getAll(...Array.from(candidates.keys(), person));
  for (const snapshot of existing) {
    if (snapshot.exists) {
      const { uid, name } = snapshot.data();
      names.set(uid, name);
      candidates.delete(uid);
    }
  }
  if (!candidates.size) return names;
  const refs = Array.from(new Set(Array.from(candidates.values(), name => claim(name).id)));
  const reserved = await db.getAll(...refs.map(id => roster.doc(id)));
  const taken = new Set(reserved.filter(s => s.exists).map(s => s.id));
  const batch = db.batch();
  for (const [uid, base] of candidates) {
    const key = claim(base);
    // A tilde never occurs in the sanitized base.
    const name = taken.has(key.id) ? base + '~' + hash(uid).slice(0, 16) : base;
    if (!taken.has(key.id)) batch.create(key, { reserved: true });
    taken.add(key.id);
    batch.create(person(uid), { uid, name });
    names.set(uid, name);
  }
  await batch.commit();
  return names;
}

function csv(value) {
  const text = String(value ?? '').replace(/[\x00-\x1f]/g, ' ');
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

async function readPhoto(bucket, id, visit, i) {
  const key = visit.photoKeys?.[i];
  if (!/^[a-f0-9]{64}$/.test(key)) return null;
  const path = ['visitPhotos', encodeURIComponent(visit.companyId), encodeURIComponent(visit.employeeUid),
    id, i + '-' + key].join('/');
  try {
    const [bytes] = await bucket.file(path).download();
    return bytes;
  } catch (error) {
    if (Number(error.code) === 404) return null;
    throw error;
  }
}

// One bounded Firestore page per part. Commit only complete visits to the cursor.
// A legacy visit may contain up to four 5 MiB files.
async function buildPart(job, docs, bucket, deadline = Infinity, folders = new Map()) {
  const files = {};
  const rows = ['Employee name,Employee ID,Store name,Visit time (Asia/Dhaka),Visit ID,Photo filename,Status,Folder'];
  let size = 0, visits = 0, photos = 0, missing = 0, cursor = job.cursor;
  for (const doc of docs) {
    if (visits && Date.now() >= deadline) break;
    const v = doc.data();
    if (v.companyId !== job.companyId || (job.employeeUid && v.employeeUid !== job.employeeUid) ||
        !/^[A-Za-z0-9]{20}$/.test(doc.id) || !v.employeeUid || v.photoTypes.length > 4) {
      throw new Error('Invalid visit scope');
    }
    const date = v.createdAt.toDate();
    const generated = visitPhotoNames(doc.id, v, date);
    const directory = folders.get(v.employeeUid) || folder(v);
    const images = await Promise.all(generated.map((_, i) => readPhoto(bucket, doc.id, v, i)));
    const bytes = images.reduce((n, image) => n + (image?.length || 0), 0);
    if (size + bytes > maxBytes) {
      if (!visits) throw new Error('Visit exceeds archive limit');
      break;
    }
    generated.forEach((fallback, i) => {
      const stored = v.photoFilenames?.[i];
      const suffix = '_' + doc.id + '_0' + (i + 1) + (v.photoTypes[i] === 'image/png' ? '.png' : '.jpg');
      const name = typeof stored === 'string' && /^\d{4}-\d\d-\d\d_[\p{L}\p{M}\p{N}_-]+\.(jpg|png)$/u.test(stored)
        && stored.endsWith(suffix) && Buffer.byteLength(stored) <= 255 ? stored : fallback;
      const image = images[i];
      if (image) files[root + directory + '/' + name] = image;
      else missing++;
      photos++;
      rows.push([v.employeeName, v.employeeId || v.employeeUid, v.storeName, wallTime.format(date),
        doc.id, name, image ? 'included' : 'missing or expired', directory].map(csv).join(','));
    });
    size += bytes;
    visits++;
    cursor = { time: v.createdAt, id: doc.id };
  }
  const done = visits === docs.length && docs.length < pageSize;
  if (!visits) return { done };
  files[root + 'manifest.csv'] = Buffer.from('\ufeff' + rows.join('\r\n') + '\r\n');
  const zip = zipSync(files, { level: 0 });
  if (zip.length > 28_000_000) throw new Error('Archive exceeds download limit');
  return { done, zip, visits, photos, missing, cursor };
}

module.exports = { buildPart, employeeFolders, pageSize };
