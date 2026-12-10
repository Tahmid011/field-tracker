// Shared by the callable and policy unit tests. Memberships are server-owned.
function isAdmin(profile) {
  return profile?.active === true && profile.role === 'admin' && typeof profile.companyId === 'string' && profile.companyId.length > 0;
}
function canManage(admin, employee) {
  return isAdmin(admin) && employee?.role === 'employee' && employee.companyId === admin.companyId;
}
module.exports = { isAdmin, canManage };
