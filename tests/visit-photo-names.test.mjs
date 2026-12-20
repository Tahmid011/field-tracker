import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visitPhotoNames } from '../functions/visitPhotoNames.js';
import { storeVisit } from '../functions/visits.js';

const date = new Date('2026-12-20T04:35:22Z');
const visit = { employeeName: 'Sam', employeeId: 'EMP001', storeName: 'Mostafa Store', photoTypes: ['image/jpeg'] };

test('Dhaka time, same employee names and stores, distinct visits and all photo counts', () => {
  const names = new Set();
  for (let count = 1; count <= 4; count++) {
    const photoTypes = Array(count).fill('image/jpeg');
    for (const employeeId of ['EMP001', 'EMP_002']) {
      const result = visitPhotoNames('AbCd12' + count, { ...visit, employeeId, photoTypes }, date);
      assert.equal(result.length, count);
      result.forEach((name, i) => {
        assert.equal(name, '2026-12-20_10-35-22_' + employeeId + '_MostafaStore_AbCd12' + count + '_0' + (i+1) + '.jpg');
        names.add(name);
      });
    }
  }
  assert.equal(names.size, 20);
});

test('normalizes Unicode, removes path and control characters and bounds UTF-8 size', () => {
  const name = storeName => visitPhotoNames('AbCd123', { ...visit, storeName }, date)[0];
  assert.match(name('../ঢাকা\\ Cafe\u0301:*?"<>|\u202e\n🌸'), /_ঢাকাCafé_/);
  assert.match(name('.../💾'), /_Store_/);
  const long = name('𐐀'.repeat(120));
  assert.ok(Buffer.byteLength(long) <= 255);
  assert.ok(long.endsWith('_AbCd123_01.jpg'));
});

test('historical download uses original key and bytes, with a read-only midnight fallback', async () => {
  const visitId = 'a'.repeat(20);
  const old = Object.freeze({ ...visit, employeeUid: 'worker', employeeId: null, companyId: 'a',
    photoTypes: ['image/png'], photoKeys: ['oldKey'], createdAt: { toDate: () => new Date('2026-12-31T18:00:00Z') } });
  const profile = { active: true, role: 'employee', companyId: 'a', employeeId: 'NEW' };
  const bytes = Buffer.from('iVBORw0KGgo=', 'base64');
  const result = await storeVisit({
    auth: { getUser: async () => ({ disabled: false }) },
    db: { doc: path => ({ get: async () => ({ data: () => path === 'users/worker' ? profile : old }) }) },
    storage: { bucket: () => ({ file(path) {
      assert.equal(path, 'visitPhotos/a/worker/' + visitId + '/0-oldKey');
      return { download: async () => [bytes] };
    } }) },
    request: { auth: { uid: 'worker', token: { auth_time: 1 } }, data: { action: 'photo', visitId, index: 0 } },
  });
  assert.deepEqual(result, { image: bytes.toString('base64'), contentType: 'image/png',
    filename: '2027-01-01_00-00-00_worker_MostafaStore_' + visitId + '_01.png' });
});
