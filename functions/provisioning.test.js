const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateEmployee, provisionEmployee } = require('./provisioning');
const admin = { role: 'admin', active: true, companyId: 'a' };
// Test-only credential, never used against a real project.
const input = { displayName: 'Test Employee', email: 'employee@example.test', phoneNumber: '+8801712345678', employeeId: 'EMP-001', department: 'Sales', designation: 'Representative', password: 'Test-only-Password-123!' };

function fixture(faults = {}) {
  const state = { profile: null, user: null, revoked: false, deletes: 0 };
  const auth = {
    async createUser(data) {
      if (faults.duplicate) throw { code: 'auth/email-already-exists' };
      state.user = { ...data, uid: 'newEmployee' };
      return state.user;
    },
    async updateUser(uid, values) {
      assert.equal(uid, 'newEmployee');
      if (!values.disabled) { assert.ok(state.profile); if (faults.enable) throw new Error('Enable failed'); }
      Object.assign(state.user, values);
    },
    async deleteUser(uid) {
      assert.equal(uid, 'newEmployee');
      state.deletes++;
      if (faults.deleteAuth) throw new Error('Auth cleanup unavailable');
      state.user = null;
    },
    async revokeRefreshTokens() { state.revoked = true; },
  };
  const adminRef = {};
  const db = {
    doc(path) {
      assert.equal(path, 'users/newEmployee');
      return { path };
    },
    async runTransaction(callback) {
      return callback({
        async get(ref) {
          if (ref !== adminRef) return { data: () => state.profile };
          if (faults.firestore) throw new Error('Firestore unavailable');
          return { data: () => faults.revokedAdmin ? { ...admin, active: false } : admin };
        },
        create(_ref, data) {
          assert.equal(state.user.disabled, true);
          if (state.profile) throw new Error('Profile already exists');
          state.profile = data;
          if (faults.lostResponse) throw new Error('Commit response lost');
        },
        delete() { if (faults.deleteProfile) throw new Error('Profile cleanup unavailable'); state.profile = null; },
        update(_ref, values) { Object.assign(state.profile, values); },
      });
    },
  };
  return { state, args: { auth, db, adminRef, admin, input, timestamp: () => 'server-time' } };
}

test('validates all employee inputs on the server', () => {
  assert.equal(validateEmployee({ ...input, email: ' EMPLOYEE@example.test ' }).email, input.email);
  for (const change of [{ displayName: '' }, { email: 'bad' }, { phoneNumber: '01712345678' }, { employeeId: '../admin' }, { department: '' }, { designation: 'x'.repeat(101) }, { password: 'short' }, { password: 'onlylowercaselongpassword' }]) {
    assert.throws(() => validateEmployee({ ...input, ...change }), error => error.code === 'invalid-argument');
  }
});
test('commits profile before enabling Auth and never stores a password', async () => {
  const { state, args } = fixture();
  assert.deepEqual(await provisionEmployee(args), { uid: 'newEmployee' });
  assert.equal(state.user.disabled, false);
  assert.equal(state.profile.role, 'employee');
  assert.equal(state.profile.companyId, 'a');
  for (const field of ['phoneNumber', 'employeeId', 'department', 'designation']) assert.equal(state.profile[field], input[field]);
  assert.equal('password' in state.profile, false);
});
test('duplicate email never changes or deletes an existing account', async () => {
  const { state, args } = fixture({ duplicate: true });
  await assert.rejects(provisionEmployee(args), error => error.code === 'already-exists');
  assert.equal(state.deletes, 0);
});
test('rollback preserves an unrelated existing profile', async () => {
  const { state, args } = fixture();
  state.profile = { ...admin };
  await assert.rejects(provisionEmployee(args), error => error.details?.reason === 'cleanup-required');
  assert.deepEqual(state.profile, admin);
  assert.equal(state.user, null);
});
test('profile or enable failure rolls back only the newly created UID', async () => {
  for (const faults of [{ firestore: true }, { enable: true }, { revokedAdmin: true }, { lostResponse: true }]) {
    const { state, args } = fixture(faults);
    await assert.rejects(provisionEmployee(args), error => error.details?.reason === 'rolled-back');
    assert.equal(state.user, null); assert.equal(state.profile, null);
  }
});
test('failed cleanup reports the UID and attempts to deny both access layers', async () => {
  const { state, args } = fixture({ enable: true, deleteAuth: true, deleteProfile: true });
  await assert.rejects(provisionEmployee(args), error => error.details?.reason === 'cleanup-required' && error.details.uid === 'newEmployee');
  assert.equal(state.user.disabled, true); assert.equal(state.profile.active, false); assert.equal(state.revoked, true);
});
