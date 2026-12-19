// Shared by the callable and policy unit tests. Memberships are server-owned.
function activeSession(profile, token) {
  return profile?.active === true && ['admin', 'employee'].includes(profile.role) &&
    typeof profile.companyId === 'string' && !!profile.companyId.trim() && !profile.companyId.includes('/') &&
    Number.isSafeInteger(token?.auth_time) &&
    (!Object.hasOwn(profile, 'sessionsRevokedAt') || token.auth_time * 1000 > profile.sessionsRevokedAt?.toMillis?.());
}
function isAdmin(profile) {
  return profile?.active === true && profile.role === 'admin' && typeof profile.companyId === 'string' &&
    !!profile.companyId.trim() && !profile.companyId.includes('/');
}
function canManage(admin, employee) {
  return isAdmin(admin) && employee?.role === 'employee' && employee.companyId === admin.companyId;
}
module.exports = { activeSession, isAdmin, canManage };
