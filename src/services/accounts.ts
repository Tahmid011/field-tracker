import { httpsCallable } from 'firebase/functions';
import { emulatorHost, firebase, firebaseProjectId, functionsEmulatorPort, functionsRegion, isEmulator } from '../config/firebase';
import { EmployeeAction } from '../types/account';

const callableName = 'manageEmployee';
const emulatorEndpoint = `http://${emulatorHost}:${functionsEmulatorPort}/${firebaseProjectId}/${functionsRegion}/${callableName}`;

export async function manageEmployee(data: EmployeeAction) {
  if (!firebase) throw new Error('Firebase is not configured.');
  const result = await httpsCallable<EmployeeAction, { uid: string }>(firebase.functions, callableName, isEmulator ? { timeout: 60000 } : undefined)(data);
  return result.data;
}

export function employeeErrorMessage(error: unknown): string {
  const failure = error as { code?: string; message?: string; details?: { reason?: string; uid?: string } };
  if (failure.details?.reason === 'cleanup-required') {
    return `Creation was incomplete and cleanup needs attention. Contact your Firebase project operator with UID ${failure.details.uid ?? '(unavailable)'}. Do not retry until the account and profile have been checked.`;
  }
  if (failure.details?.reason === 'rolled-back') return 'The employee profile could not be saved. The new account was removed. Please retry after checking the backend connection and permissions.';
  switch (failure.code) {
    case 'functions/already-exists': return 'That email already has an Authentication account. Check the employee list before retrying. If no employee appears, ask your project operator to investigate; existing accounts are never overwritten.';
    case 'functions/invalid-argument': return failure.message || 'Check the employee fields and temporary password.';
    case 'functions/unauthenticated': return 'Your session is no longer valid. Sign out and sign in again.';
    case 'functions/permission-denied': return 'Access denied. Your profile must have role admin, active true, and a nonempty companyId. If these are correct, ask your project operator to check the function permissions.';
    case 'functions/not-found':
      if (isEmulator) return `Employee service returned 404 at ${emulatorEndpoint}. Check the Firebase terminal for “Loaded functions definitions” and any startup errors.`;
      return 'Employee service was not found. Deploy manageEmployee in us-central1 to the same Firebase project as this app.';
    case 'functions/resource-exhausted': return 'The service is busy or has reached a quota. Please try again later.';
    case 'functions/failed-precondition': return failure.message || 'Check Firebase Email/Password settings and the deployed employee service.';
    case 'functions/deadline-exceeded':
    case 'functions/unavailable':
      if (isEmulator) return `No confirmation from ${emulatorEndpoint} (${failure.code}). Check that the Android device can reach the Functions emulator and check the employee list before retrying.`;
      return 'No confirmation was received. Check your connection and the employee list before retrying: the account may already have been created.';
    case 'functions/aborted': return 'Another update happened at the same time. Refresh the employee list and try again.';
    default:
      if (isEmulator) return `Employee service could not confirm the operation (${failure.code ?? 'unknown error'}). Check the logs for ${emulatorEndpoint} and the employee list before retrying.`;
      return `Employee service could not confirm the operation (${failure.code ?? 'unknown error'}). Check the employee list before retrying. Your project operator should verify the manageEmployee deployment in us-central1 and its function logs.`;
  }
}
