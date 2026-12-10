const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const crypto = require('node:crypto');

if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Refusing to seed: set FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST.');
}
if (!/^((127\.0\.0\.1)|(localhost)):9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST) || !/^((127\.0\.0\.1)|(localhost)):8080$/.test(process.env.FIRESTORE_EMULATOR_HOST)) {
  throw new Error('Refusing to seed: Auth and Firestore must point to local loopback emulator ports 9099 and 8080.');
}
if (process.env.GCLOUD_PROJECT !== 'fieldtrack-mostafa') {
  throw new Error('Refusing to seed: GCLOUD_PROJECT must be fieldtrack-mostafa for the local emulator project.');
}
initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const auth = getAuth();
const db = getFirestore();
const password = process.env.FIELDTRACK_SEED_PASSWORD || `Local-${crypto.randomBytes(8).toString('base64url')}!aA1`;
const employees = [
  { email: 'employee.one@fieldtrack.local', displayName: 'Local Employee One', employeeId: 'LOCAL-001', department: 'Sales', designation: 'Field Representative', phoneNumber: '+15555550101' },
  { email: 'employee.two@fieldtrack.local', displayName: 'Local Employee Two', employeeId: 'LOCAL-002', department: 'Operations', designation: 'Store Auditor', phoneNumber: '+15555550102' },
];

async function findOrCreate(email, displayName) {
  try { return await auth.getUserByEmail(email); }
  catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    return auth.createUser({ email, displayName, password, disabled: false });
  }
}
async function writeProfile(user, data) {
  await db.doc(`users/${user.uid}`).set({ ...data, email: user.email, active: true, updatedAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp() }, { merge: true });
}
async function main() {
  const admin = await findOrCreate('admin.local@fieldtrack.local', 'Local Test Admin');
  await writeProfile(admin, { displayName: 'Local Test Admin', companyId: 'local-company', role: 'admin' });
  console.log(`Local admin email: ${admin.email}`);
  console.log(`Local test password: ${password}`);
  for (const employee of employees) {
    const user = await findOrCreate(employee.email, employee.displayName);
    await writeProfile(user, { ...employee, companyId: 'local-company', role: 'employee' });
    console.log(`Local employee: ${user.email}`);
  }
  console.log('Seed complete. These accounts exist only in the Firebase emulators.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
