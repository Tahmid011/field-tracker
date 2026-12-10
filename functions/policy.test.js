const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isAdmin, canManage } = require('./policy');
const admin = { role: 'admin', active: true, companyId: 'a' };
test('only active company administrators may provision', () => {
  assert.equal(isAdmin(admin), true);
  for (const profile of [null, {}, { ...admin, active: false }, { ...admin, role: 'employee' }, { ...admin, companyId: '' }]) assert.equal(isAdmin(profile), false);
});
test('management excludes other companies and administrators', () => {
  assert.equal(canManage(admin, { role: 'employee', companyId: 'a' }), true);
  for (const target of [null, { role: 'employee', companyId: 'b' }, admin]) assert.equal(canManage(admin, target), false);
});
