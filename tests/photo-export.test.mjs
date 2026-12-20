import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { buildPart, pageSize } from '../functions/photoArchive.js';
import { range } from '../functions/photoExports.js';

const time = new Date('2026-12-20T04:35:22Z');
const bytes = Buffer.from([255, 216, 255, 1, 2, 3]);
const job = { companyId: 'alpha', employeeUid: '' };
const bucket = { file: () => ({ download: async () => [bytes] }) };
const doc = (i, extra = {}) => ({
  id: String(i).padStart(20, '0'),
  data: () => ({
    ...job, employeeUid: 'a', employeeId: 'EMP001', employeeName: 'Rahim Ahmed', storeName: 'Store A',
    photoTypes: Array(4).fill('image/jpeg'), photoKeys: Array(4).fill('b'.repeat(64)),
    createdAt: { toDate: () => time }, ...extra,
  }),
});
const root = 'FieldTrack_StorePhotos/';

test('Dhaka boundaries include today only up to request time and reject invalid or future dates', () => {
  const now = time.getTime();
  assert.deepEqual(range('2026-12-20', '2026-12-20', now), { from: Date.parse('2026-12-19T18:00Z'), until: now });
  const past = range('2026-09-21', '2026-12-19', now);
  assert.equal(past.until - past.from, 90 * 86400000);
  for (const start of ['2026-09-20', '2026-02-30', '2026-12-20']) {
    assert.throws(() => range(start, '2026-12-19', now));
  }
  assert.throws(() => range('2026-12-21', '2026-12-21', now));
});

test('safe employee folders and names, byte identity, escaped CSV, stored 9B time and historical fallback', async () => {
  const name = '2026-12-20_10-35-21_EMP001_StoreA_' + doc(0).id + '_01.jpg';
  const { zip, done } = await buildPart(job, [
    doc(0, { photoFilenames: [name, '../../fake.jpg'] }),
    doc(1, { employeeName: '../../করিম\\ হাসান', employeeId: '../ABC', storeName: '=HYPERLINK("a,b")' }),
  ], bucket);
  assert.ok(done);
  const files = unzipSync(zip);
  const paths = Object.keys(files);
  assert.equal(paths.length, 9);
  assert.ok(paths.includes(root + 'Rahim_Ahmed_EMP001/' + name));
  for (const path of paths.filter(p => p.endsWith('.jpg'))) {
    assert.equal(path.split('/').length, 3);
    assert.doesNotMatch(path, /\.\.|\\/);
    assert.deepEqual(Buffer.from(files[path]), bytes);
  }
  const rows = Buffer.from(files[root + 'manifest.csv']).toString().trim().split('\r\n');
  assert.equal(rows.length, 9);
  assert.ok(rows[1].includes('"Rahim Ahmed","EMP001","Store A","2026-12-20 10:35:22"'));
  assert.ok(rows[1].includes(name + '","included"'));
  assert.ok(rows[5].includes('"\'=HYPERLINK(""a,b"")"'));
  assert.match(rows[5], /করিম_হাসান_ABC/);
  await assert.rejects(buildPart(job, [doc(2, { companyId: 'beta' })], bucket));
  await assert.rejects(buildPart(job, [doc(2)], { file: () => ({ download: async () => { throw { code: 503 }; } }) }));
});

test('byte cap splits before the next complete visit and cursor resumes without dropping photos', async () => {
  const blob = Buffer.alloc(499999, 17);
  const source = { file: () => ({ download: async () => [blob] }) };
  const docs = Array.from({ length: 14 }, (_, i) => doc(i));
  const first = await buildPart(job, docs, source);
  assert.equal(first.done, false);
  assert.equal(first.visits, 12);
  assert.equal(first.cursor.id, docs[11].id);
  assert.ok(first.zip.length < 25_000_000);
  const next = await buildPart({ ...job, cursor: first.cursor }, docs.slice(first.visits), source);
  assert.equal(next.done, true);
  assert.equal(next.photos, 8);
  assert.equal(Object.keys(unzipSync(first.zip)).length, 49);
});

test('200,400 synthetic small photos across 300 employees, one page at a time', async () => {
  let photos = 0;
  for (let page = 0; page < 1002; page++) {
    const docs = Array.from({ length: pageSize }, (_, n) => {
      const i = page * pageSize + n;
      return doc(i, { employeeUid: 'worker' + (i % 300), employeeId: 'EMP' + (i % 300) });
    });
    const part = await buildPart(job, docs, bucket);
    assert.equal(part.cursor.id, docs.at(-1).id);
    assert.equal(part.photos, 200);
    assert.equal(Object.keys(unzipSync(part.zip)).length, 201);
    photos += part.photos;
  }
  assert.equal(photos, 200400);
});
