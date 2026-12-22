// Standalone integration test. Never use the app's Firebase project, ports or emulator hub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import * as store from 'firebase/firestore';
import ts from 'typescript';
import { assignmentCases } from './assignmentCases.mjs';
import { geofenceCases } from './geofenceCases.mjs';
import { returnNoticeCases } from './returnNoticeCases.mjs';

function service(name, imports = {}) {
  const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}

async function isolatedDb(t) {
  const host = '127.0.0.1';
  const server = createServer();
  server.listen(0, host);
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  assert.ok(port > 10000);
  const projectId = 'demo-zones-' + randomUUID().slice(0, 8);
  const jar = process.env.FIELDTRACK_FIRESTORE_JAR ??
    join(homedir(), '.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar');
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const child = spawn(java, ['-Xmx384m', '-XX:ActiveProcessorCount=2', '-jar', jar, '--host', host,
    '--port', String(port), '--project_id', projectId, '--single_project_mode', 'true'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let env;
  t.after(async () => {
    try { await env?.cleanup(); } finally { child.kill(); }
  });
  await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error('Isolated Firestore startup timeout. ' + log)), 60000);
    const read = chunk => {
      log = (log + chunk).slice(-2000);
      if (log.includes('API endpoint: http://' + host + ':' + port)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(log)); });
  });
  env = await initializeTestEnvironment({ projectId,
    firestore: { host, port, rules: readFileSync('firestore.rules', 'utf8') } });
  return { env, host, port, projectId };
}

test('isolated zone policy and Firestore service', { timeout: 150000 }, async t => {
  const isolated = await isolatedDb(t);
  const { env } = isolated;
  const { doc, setDoc, getDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, Timestamp } = store;
  store.setLogLevel('silent');
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const [uid, role, companyId, active] of [
      ['admin', 'admin', 'a', true], ['other', 'admin', 'b', true],
      ['worker', 'employee', 'a', true], ['disabled', 'admin', 'a', false],
    ]) await setDoc(doc(db, 'users', uid), { role, companyId, active });
  });
  const admin = env.authenticatedContext('admin').firestore();
  const path = 'companies/a/zones';
  const fields = { name: 'Warehouse', latitude: 23.8, longitude: 90.4, radiusMeters: 200, active: true };
  const valid = { ...fields, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'admin' };
  const points = Array.from({ length: 100 }, (_, i) =>
    new store.GeoPoint(23 + Math.sin(i * Math.PI / 50), 90 + Math.cos(i * Math.PI / 50)));
  const polygon = { type: 'polygon', points, name: 'Parcel', active: true, createdBy: 'admin',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  const ref = doc(admin, path, 'one');
  await assertSucceeds(setDoc(ref, valid));
  await t.test('only the active company admin can read, list or mutate zones', async () => {
    for (const uid of [null, 'worker', 'other', 'disabled']) {
      const db = (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
      const target = doc(db, path, 'one');
      await assertFails(getDoc(target));
      await assertFails(getDocs(collection(db, path)));
      await assertFails(setDoc(doc(db, path, 'two'), { ...valid, createdBy: uid }));
      await assertFails(setDoc(doc(db, path, 'parcel'), { ...polygon, createdBy: uid }));
      await assertFails(updateDoc(target, { active: false, updatedAt: serverTimestamp() }));
      await assertFails(deleteDoc(target));
    }
    await assertFails(setDoc(doc(admin, 'companies/b/zones/one'), valid));
    await assertFails(setDoc(doc(admin, 'companies/b/zones/parcel'), polygon));
  });
  await t.test('all 100 vertices are typed, unique GeoPoints with a strict shape schema', async () => {
    const area = doc(admin, path, 'area');
    await assertSucceeds(setDoc(area, polygon));
    await assertSucceeds(updateDoc(area, { points: points.slice().reverse(), updatedAt: serverTimestamp() }));
    for (const bad of [{ type: 'other' }, { points: points.slice(0, 2) }, { points: [...points, new store.GeoPoint(0, 0)] },
      { points: 'bad' }, { points: [...points.slice(1), points[1]] }, { radiusMeters: 50 },
      { points: points.map((p, i) => i === 57 ? 'bad' : p) },
      { points: [...points.slice(0, 99), { latitude: 0, longitude: 0 }] },
      { points: [...points.slice(0, 10), null] }, { createdBy: 'other' }]) {
      await assertFails(setDoc(doc(admin, path, 'bad'), { ...polygon, ...bad }));
      await assertFails(updateDoc(area, { ...bad, updatedAt: serverTimestamp() }));
    }
    await assertFails(updateDoc(ref, { points, updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(area));
  });
  await t.test('rules reject invalid geometry, extra fields and forged metadata', async () => {
    for (const bad of [{ radiusMeters: 0 }, { radiusMeters: 100001 }, { radiusMeters: 1.1 },
      { longitude: -181 }, { latitude: 86 }, { latitude: NaN }, { active: 1 }, { name: '  ' },
      { name: 'a\nb' }, { name: 'a'.repeat(81) }, { companyId: 'b' }, { createdBy: 'other' },
      { createdAt: Timestamp.fromMillis(0) }, { updatedAt: Timestamp.fromMillis(0) }]) {
      await assertFails(setDoc(doc(admin, path, 'invalid'), { ...valid, ...bad }));
      await assertFails(updateDoc(ref, { updatedAt: serverTimestamp(), ...bad }));
    }
    await assertSucceeds(deleteDoc(ref));
  });
  await t.test('create, reload, edit, stale version rejection, isolation and delete', async () => {
    const firebase = { db: admin, auth: { currentUser: { uid: 'admin' } } };
    const api = service('zones', { 'firebase/firestore': store, '../config/firebase': { firebase },
      './zoneGeometry': service('zoneGeometry') });
    const load = () => new Promise((resolve, reject) => {
      const stop = api.watchZones('a', feed => {
        if (feed.state === 'ready') { stop(); resolve(feed.records); }
        if (feed.state === 'error') { stop(); reject(Error('watch failed')); }
      });
    });
    await api.writeZone('a', { action: 'create', fields: { ...fields, name: '  Warehouse  ' } });
    const [original] = await load();
    assert.equal(original.name, fields.name);
    assert.equal(original.companyId, 'a');
    await assert.rejects(api.writeZone('b', { action: 'delete', original }), /Invalid zone reference/);
    const edit = { action: 'update', original, fields: { ...fields, active: false, radiusMeters: 950 } };
    await api.writeZone('a', edit);
    const [updated] = await load();
    assert.equal(updated.id, original.id);
    assert.equal(updated.active, false);
    assert.equal(updated.radiusMeters, 950);
    await assert.rejects(api.writeZone('a', edit), api.ZoneConflict);
    const shape = { name: 'Parcel', type: 'polygon', active: true,
      points: points.map(({ latitude, longitude }) => ({ latitude, longitude })) };
    await api.writeZone('a', { action: 'create', fields: shape });
    const [parcel] = (await load()).filter(z => z.type === 'polygon');
    assert.deepEqual(parcel.points, shape.points);
    const revised = { ...shape, active: false, points: shape.points.slice(0, 3) };
    const update = { action: 'update', original: parcel, fields: revised };
    await api.writeZone('a', update);
    const [latest] = (await load()).filter(z => z.type === 'polygon');
    assert.deepEqual(latest.points, revised.points);
    assert.equal(latest.active, false);
    await assert.rejects(api.writeZone('a', update), api.ZoneConflict);
    await assert.rejects(api.writeZone('a', { action: 'delete', original: parcel }), api.ZoneConflict);
    await assert.rejects(api.writeZone('a', { ...update, original: latest, fields: fields }), /Invalid zone/);
    await assert.rejects(api.writeZone('a', { action: 'create', fields: { ...shape,
      points: [shape.points[0], shape.points[2], shape.points[1], shape.points[3]] } }), /Invalid zone/);
    await api.writeZone('a', { action: 'delete', original: latest });
    await assert.rejects(api.writeZone('a', { action: 'delete', original }), api.ZoneConflict);
    await api.writeZone('a', { action: 'delete', original: updated });
    assert.deepEqual(await load(), []);
    await assert.rejects(api.writeZone('a', edit), api.ZoneConflict);
  });
  await t.test('work zone assignments', t => assignmentCases(t, isolated, service));
  await t.test('geofence transactions and rules', t => geofenceCases(t, isolated));
  await t.test('private return notices', t => returnNoticeCases(t, isolated, service));
  await t.test('admin notice history, tied timestamps, filtered pages, live outcomes and tenant isolation', async () => {
    const history = uid => service('returnHistory', { 'firebase/firestore': store,
      '../config/firebase': { firebase: { db: env.authenticatedContext(uid).firestore() } } });
    const api = history('backup');
    const company = 'delivery';
    const when = store.Timestamp.now();
    const incident = 'history-outcome';
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore(), batch = store.writeBatch(db);
      for (let i = 0; i < 24; i++) batch.set(store.doc(db, 'companies', company, 'returnNotices', 'sample-' + i), {
        companyId: company, employeeUid: 'history-member', incidentId: incident, sentAt: when,
        status: i === 23 ? 'SENT' : 'READ', message: 'Test', kind: 'REMINDER', sequence: i + 1,
      });
      batch.set(store.doc(db, 'companies', company, 'geofenceIncidents', incident), {
        companyId: company, employeeUid: 'history-member', resolution: null,
      });
      await batch.commit();
    });
    function page(client, cursor, filter = 'READ', uid = 'history-member') {
      return new Promise((resolve, reject) => {
        const stop = client.watchNoticePage(company, uid, filter, cursor, value => {
          if (value) { stop(); resolve(value); }
        }, () => reject(new Error('Denied')));
      });
    }
    const first = await page(api);
    assert.equal(first.items.length, 20);
    const last = await page(api, first.next);
    assert.equal(last.items.length, 3);
    assert.equal(last.next, undefined);
    assert.equal(new Set([...first.items, ...last.items].map(n => n.id)).size, 23);
    assert.equal((await page(api, undefined, 'SENT')).items.length, 1);
    assert.ok((await page(api, undefined, 'ACKNOWLEDGED', '')).items.every(n => n.status === 'ACKNOWLEDGED'));
    for (const uid of ['admin','peer','inactive']) await assert.rejects(page(history(uid), undefined, 'ALL', ''), /Denied/);
    const outcomes = [];
    await new Promise((resolve, reject) => {
      const stop = api.watchOutcomes(company, [incident], result => {
        if (!result) return;
        const event = result.get(incident);
        const label = api.outcomeLabel(event, first.items[0]);
        outcomes.push(label);
        if (label === 'Returned') { stop(); resolve(); return; }
        env.withSecurityRulesDisabled(ctx => store.updateDoc(store.doc(ctx.firestore(), 'companies', company,
          'geofenceIncidents', incident), { resolution: 'RETURNED', returnedAt: when })).catch(reject);
      }, reject);
    });
    assert.deepEqual(outcomes, ['Open', 'Returned']);
  });
  await t.test('admin incident history is bounded, cursor-paged, company scoped and separates endings', async () => {
    const history = db => service('geofenceFeed', { 'firebase/firestore': store, '../config/firebase': { firebase: { db } },
      './geofenceMonitoring': service('geofenceMonitoring') });
    const path = 'companies/a/geofenceIncidents';
    await env.withSecurityRulesDisabled(async context => {
      const sdk = context.firestore();
      const batch = store.writeBatch(sdk);
      for (let i = 0; i < 45; i++) {
        const resolution = i === 0 ? null : i % 2 ? 'RETURNED' : 'SHARING_ENDED';
        batch.set(doc(sdk, path, 'page-' + i), { companyId: 'a', employeeUid: 'worker', resolution,
          resolvedAt: resolution ? Timestamp.fromMillis(10000 + Math.floor(i / 3)) : null });
      }
      await batch.commit();
    });
    for (const filter of ['Returned', 'Monitoring ended', 'Historical']) {
      const api = history(admin);
      const page = await api.incidentPage('a', filter);
      assert.equal(page.items.length, 20);
      assert.ok(page.next);
      const next = await api.incidentPage('a', filter, page.next);
      const both = [...page.items, ...next.items];
      assert.equal(new Set(both.map(i => i.id)).size, both.length);
      assert.ok(both.every(i => i.companyId === 'a' && i.resolution &&
        (filter === 'Historical' || (filter === 'Returned') === (i.resolution === 'RETURNED'))));
    }
    for (const id of ['worker','other','disabled']) {
      await assertFails(history(env.authenticatedContext(id).firestore()).incidentPage('a', 'Historical'));
    }
  });
});
