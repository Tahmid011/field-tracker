import { collection, doc, documentId, GeoPoint, onSnapshot, query, runTransaction, serverTimestamp, Timestamp,
  where, type DocumentData } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import type { Zone, ZoneFields } from '../types/zone';
import { maxPoints, zoneError } from './zoneGeometry';

function zones(companyId: string) {
  if (!firebase || !companyId.trim() || companyId.includes('/')) throw new Error('Invalid company.');
  return collection(firebase.db, 'companies', companyId, 'zones');
}

export type ZoneFeed = { records: Zone[]; state: 'loading' | 'ready' | 'offline' | 'error'; invalid?: number };

export function readZone(companyId: string, id: string, data: DocumentData): Zone | undefined {
  const { name, latitude, longitude, radiusMeters, active, updatedAt, points, type } = data;
  if (type !== undefined && type !== 'polygon') return;
  if (type === 'polygon' && (!Array.isArray(points) || points.length > maxPoints ||
      !points.every(p => p instanceof GeoPoint))) return;
  const fields: ZoneFields = type === 'polygon'
    ? { name, active, type: 'polygon', points: points.map((p: GeoPoint) => ({ latitude: p.latitude, longitude: p.longitude })) }
    : { name, latitude, longitude, radiusMeters, active };
  if (!(updatedAt instanceof Timestamp) || zoneError(fields)) return;
  return { ...fields, updatedAt, id, companyId };
}

export function watchZones(companyId: string, receive: (feed: ZoneFeed) => void, ids?: string[]) {
  const source = zones(companyId);
  const scoped = ids ? query(source, where(documentId(), 'in', ids)) : source;
  return onSnapshot(scoped, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.hasPendingWrites) return;
    if (snapshot.metadata.fromCache) {
      receive({ state: 'offline', records: [] });
      return;
    }
    const records: Zone[] = [];
    for (const record of snapshot.docs) {
      const zone = readZone(companyId, record.id, record.data());
      if (zone) records.push(zone);
    }
    records.sort((a, b) => a.name.localeCompare(b.name));
    receive({ state: 'ready', records, invalid: snapshot.size - records.length });
  }, () => receive({ state: 'error', records: [] }));
}

// Employee details only need the assigned subset. The full catalog is lazy.
export function watchAssignedDetails(companyId: string, ids: string[], receive: (feed: ZoneFeed) => void) {
  const groups = new Map<number, ZoneFeed>();
  const stops: (() => void)[] = [];
  for (let i = 0; i < ids.length; i += 30) {
    stops.push(watchZones(companyId, feed => {
      groups.set(i, feed);
      const pages = [...groups.values()];
      const missing = pages.find(page => page.state !== 'ready');
      if (missing) receive(missing);
      else if (groups.size === stops.length) receive({ state: 'ready', records: pages.flatMap(page => page.records) });
    }, ids.slice(i, i + 30)));
  }
  return () => stops.forEach(stop => stop());
}

export type ZoneChange =
  | { action: 'create'; fields: ZoneFields }
  | { action: 'update'; original: Zone; fields: ZoneFields }
  | { action: 'delete'; original: Zone };

export class ZoneConflict extends Error {}

export async function writeZone(companyId: string, change: ZoneChange) {
  const uid = firebase?.auth.currentUser?.uid;
  if (!firebase || !uid) throw new Error('Sign in again.');
  const source = zones(companyId);
  const original = change.action === 'create' ? undefined : change.original;
  if (original && (original.companyId !== companyId || !original.id || original.id.includes('/'))) {
    throw new Error('Invalid zone reference.');
  }
  const ref = original ? doc(source, original.id) : doc(source);
  if (change.action !== 'delete' && (zoneError(change.fields) ||
      (original && change.fields.type !== original.type))) throw new Error('Invalid zone.');
  // Require a server round trip and reject edits/deletions made against a stale version.
  await runTransaction(firebase.db, async transaction => {
    if (original) {
      const current = await transaction.get(ref);
      if (!current.exists() || !original.updatedAt.isEqual(current.get('updatedAt'))) throw new ZoneConflict();
    }
    if (firebase?.auth.currentUser?.uid !== uid) throw new Error('Session changed.');
    if (change.action === 'delete') {
      transaction.delete(ref);
      return;
    }
    const fields = change.fields;
    const shape = fields.type === 'polygon'
      ? { type: fields.type, points: fields.points.map(p => new GeoPoint(p.latitude, p.longitude)) }
      : { latitude: fields.latitude, longitude: fields.longitude, radiusMeters: fields.radiusMeters };
    const data = { ...shape, name: fields.name.trim(), active: fields.active, updatedAt: serverTimestamp() };
    if (change.action === 'create') {
      transaction.set(ref, { ...data, createdBy: uid, createdAt: serverTimestamp() });
    } else {
      transaction.update(ref, data);
    }
  });
}
