import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storeVisit } from '../functions/visits.js';

test('visit photos are withheld if admin access changes during download', async () => {
  const visitId = 'a'.repeat(20);
  const visit = { employeeUid: 'worker', companyId: 'a', photoTypes: ['image/png'], photoKeys: ['key'] };
  for (const change of [{ active: false }, { companyId: 'b' }, { role: 'employee' }]) {
    const profile = { active: true, role: 'admin', companyId: 'a' };
    const db = { doc: path => ({ get: async () => ({ data: () => path === 'users/admin' ? profile : visit }) }) };
    let downloaded = false;
    const storage = { bucket: () => ({ file: () => ({
      async download() {
        downloaded = true;
        Object.assign(profile, change);
        return [Buffer.from('fixture')];
      },
    }) }) };
    await assert.rejects(storeVisit({
      auth: { getUser: async () => ({ disabled: false }) }, db, storage,
      request: { auth: { uid: 'admin', token: { auth_time: 1 } }, data: { action: 'photo', visitId, index: 0 } },
    }), { code: 'permission-denied' });
    assert.equal(downloaded, true);
  }
});
