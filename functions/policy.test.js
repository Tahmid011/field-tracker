const { test } = require('node:test');
const assert = require('node:assert/strict');
const { activeSession, isAdmin, canManage } = require('./policy');
const admin = { role: 'admin', active: true, companyId: 'a' };
test('callables require a valid company and a sign-in newer than the last suspension', () => {
  const token = { auth_time: 10 };
  assert.equal(activeSession(admin, token), true);
  assert.equal(activeSession(admin, {}), false);
  for (const companyId of ['', ' ', 'a/b']) assert.equal(activeSession({ ...admin, companyId }, token), false);
  const restored = { ...admin, sessionsRevokedAt: { toMillis: () => 10000 } };
  assert.equal(activeSession(restored, token), false);
  assert.equal(activeSession(restored, { auth_time: 11 }), true);
});
test('only active company administrators may provision', () => {
  assert.equal(isAdmin(admin), true);
  for (const profile of [null, {}, { ...admin, active: false }, { ...admin, role: 'employee' }, { ...admin, companyId: '' }]) assert.equal(isAdmin(profile), false);
});
test('management excludes other companies and administrators', () => {
  assert.equal(canManage(admin, { role: 'employee', companyId: 'a' }), true);
  for (const target of [null, { role: 'employee', companyId: 'b' }, admin]) assert.equal(canManage(admin, target), false);
});
