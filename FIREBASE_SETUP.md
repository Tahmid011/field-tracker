# FieldTrack Phase 1 setup

> **Historical reference only.** The project examples, deployment commands and feature descriptions below predate the current backend. Do not use them for a client release. Follow the [production runbook](PRODUCTION_DEPLOYMENT.md) and [approval checklist](CLIENT_HANDOVER.md).

Phase 1 adds real email/password login, persistent Android sessions, server-owned roles, company-scoped employee management (create, rename, disable/enable), and sign-out. Add Employee collects full name, email, phone number, employee ID, department, designation, and a temporary password. Attendance, photos, GPS readings, notices, groups, chat and sample dashboard activity remain local demonstrations. No activity or photo is uploaded. Signing out clears those in-memory demonstrations.

## 1. Firebase Console

1. Create a Firebase project at https://console.firebase.google.com/ and choose its project ID. Analytics is optional and unused.
2. Under Project settings → General → Your apps, register a **Web app**. This app uses the Firebase JavaScript SDK in Expo Go; an Android `google-services.json` file is not needed for this implementation. Hosting is optional and unused.
3. Copy the Web app SDK configuration into a local `.env`, using `.env.example` as the template:

   | Firebase field | Environment variable |
   | --- | --- |
   | apiKey | EXPO_PUBLIC_FIREBASE_API_KEY |
   | authDomain | EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN |
   | projectId | EXPO_PUBLIC_FIREBASE_PROJECT_ID |
   | storageBucket | EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET |
   | messagingSenderId | EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID |
   | appId | EXPO_PUBLIC_FIREBASE_APP_ID |

   These are public client identifiers, not server credentials. `.env` is ignored by Git. Never put a service-account key, private key or password in it. Restart Expo after changes.
4. Authentication → Get started → Sign-in method: enable **Email/Password**. Email-link authentication is unused. In Authentication settings, enable email enumeration protection if available and configure a suitable password policy. Review the password-reset template and sender identity under Templates. Use Firebase's default hosted reset handler unless you operate your own authorized handler. Test delivery and spam filtering.
5. Firestore Database → Create database → use **production mode**, the default database, and choose the appropriate data location. Deploy the rules below before using the app. Do not enable test-mode open rules.
6. Upgrade to the **Blaze** billing plan to deploy Cloud Functions; configure billing alerts and review quotas. Functions here use `us-central1`; if you change it, update both `functions/index.js` and `src/config/firebase.ts`. Billing alerts are not spending caps.
7. Storage is unused in Phase 1. If you create a Storage bucket, deploy `storage.rules` immediately; all access is denied. If you defer creating a bucket, omit `storage` from deployment and retain the rules for Phase 2. Keep the public storageBucket value from your SDK config in `.env`.

## 2. Install and deploy

Use a supported Node release (the deployed Functions runtime is Node 22). From the app directory:

```powershell
npm install
npm --prefix functions install
npx firebase login
npx firebase use --add
# Select your project and alias it default. Verify the selected project carefully.
npx firebase deploy --only firestore:rules,functions
# Only after a bucket exists:
npx firebase deploy --only storage
```

The CLI may prompt to enable required Google Cloud APIs and configure function artifact retention. Accept the APIs needed for Functions deployment and select a retention period. Firebase's deployed service identity supplies server credentials automatically; do not download a service-account key into this repository. No deployment has been performed by the code implementation.

## 3. Bootstrap the first administrator (trusted operator only)

There is intentionally no client signup or promotion endpoint. An authorized project operator must:

1. In Authentication → Users → Add user, create the administrator with their real email and a unique, securely handled password, or arrange password setup through a reset email. Never commit or hardcode the password. Copy the resulting UID.
2. In Firestore → Data, create collection `users` and a document whose **ID is exactly that UID**. Add these typed fields:

   | Field | Type | Value |
   | --- | --- | --- |
   | email | string | The Auth account's email |
   | displayName | string | Administrator's name |
   | companyId | string | A stable unique company identifier, e.g. your own generated ID |
   | role | string | `admin` |
   | active | boolean | `true` |

3. Sign in on the phone. The Admin tab should show employee management. For additional admins, repeat this trusted Console process. All admins in a company share employee-management authority; they cannot manage other admins through the app.
4. To revoke an administrator, first set their membership `active` to false using the Console, then disable their Auth user. Firestore rules immediately consult membership; changing only an Auth user's disabled flag does not immediately invalidate every existing ID token. Do not delete/reassign companies casually.

Restrict project IAM access: Console operators and Admin SDK credentials bypass Firestore rules. Roles are authoritative **server-controlled Firestore documents**, not editable UI labels or client-supplied claims. The app cannot create or modify these documents directly.

## 4. Provision and manage employees

Sign in as the admin → Admin → **Add Employee**. Fill in all seven fields and select **Create Employee**. Use an international phone number such as `+8801712345678`, without spaces. Employee ID accepts letters, numbers, hyphens and underscores (up to 50 characters). Name, department and designation accept up to 100 characters. The temporary password must contain 12–128 characters including uppercase, lowercase, a number and a symbol. Additional Firebase password-policy requirements may apply.

The callable derives companyId from the caller's server record and hardcodes the new role to employee. It rejects client role/company fields and rejects non-admin, disabled, revoked, or cross-company callers. Only the trusted backend calls Admin SDK `createUser`; the phone does not call the client signup API and the administrator's session stays signed in.

Share the temporary password privately. The employee can sign in with it, then use **Set or reset my password** from the login screen to choose a private password through Firebase's reset email. Password replacement/expiration is **not automatically enforced** in this implementation. Provisioning does not send an email automatically. The temporary password is cleared from the form on submission/cancel and is never written to Firestore, local persistence, or application logs.

Existing email accounts cannot be taken over through this flow; resolve mistaken registrations through a trusted project operator. Firebase email/password APIs may still permit someone to create an unprovisioned Auth identity directly; such identities have no membership, app access or database permissions. This is an authorization boundary, not a claim that public Auth API signup is disabled.

New profiles use the existing `users/{Authentication UID}` path. Fields are `displayName`, `email`, `phoneNumber`, `employeeId`, `department`, `designation`, `companyId`, `role` (all strings), `active` (boolean), and `createdAt`/`updatedAt` (server timestamps). Phone number is unverified contact information, not a phone-auth credential. Employee ID is a business reference, not the document ID or a uniqueness constraint. Existing admin and employee profiles do not require migration; missing contact/organization fields display as not recorded. A realtime, company-scoped listener adds new employees to the list without signing the admin out.

Admin can edit names and disable/enable employees. Disabling denies membership access first, disables Auth, and revokes refresh tokens. If an Auth update fails, membership stays inactive; retry the operation after resolving the error. Accounts are disabled rather than permanently deleted. Name updates also temporarily close membership access during synchronization. Employee email/company/role changes and password resets by admins are deliberately unsupported.

### Why login can work while Add Employee fails

Login uses Firebase Authentication, and profile reads use Firestore. Creation additionally needs the **deployed callable `manageEmployee` in `us-central1` in that same project**. A local `functions/index.js` file does not deploy it. The old UI hid every callable failure under one generic message, making missing deployment, duplicate email, invalid input, permissions and backend failures indistinguishable. The repaired UI preserves success/error messages independently of list updates and reports actionable error categories. A local inspection cannot establish whether a function is deployed or identify an earlier live failure without its error/logs.

During this repair, an unauthenticated request to the configured project's `us-central1/manageEmployee` endpoint returned HTTP 404 (HTML “Page not found”), rather than the callable's expected unauthenticated response. This confirms the app's expected function URL was not available at the time of the check. Verify/deploy the function in the matching project and region; changing Firestore to allow client writes will not fix that endpoint. The local CLI also could not list the project's functions, so live deployment/billing state was not otherwise verified.

Before deploying this repair:

1. In Firebase Console, verify the project ID matches `.env`, Authentication Email/Password is enabled, and the admin's `users/{uid}` profile has `role: admin`, `active: true`, and a nonempty string `companyId`.
2. Upgrade the project to **Blaze (pay as you go)** for Functions deployment. Review Functions/Firestore/build/artifact storage charges and configure budget alerts; alerts do not cap charges. Local emulator tests do not require a paid deployment.
3. Install Node 22 for deployment parity. From this repository, run `npm install` and `npm --prefix functions install`. Do not run `firebase init` over the existing configuration.
4. Sign in with an authorized project operator and verify the target:

   ```powershell
   npx firebase login
   npx firebase projects:list
   npx firebase functions:list --project YOUR_PROJECT_ID
   ```

5. After reviewing billing and the target project, deploy the backend and existing deny-by-default rules:

   ```powershell
   npx firebase deploy --only functions:manageEmployee,firestore:rules --project YOUR_PROJECT_ID
   ```

   Replace `YOUR_PROJECT_ID` with the actual ID. If Windows discovery times out, set `$env:FUNCTIONS_DISCOVERY_TIMEOUT = '60'` and retry. Allow the required APIs during deployment, and configure artifact retention when prompted. Use an authorized operator and a runtime service identity permitted to manage Firebase Auth users and Firestore data; never put service-account credentials in Expo config or `.env`. The deployed runtime obtains credentials from its service identity.
6. Confirm Firebase Console → Functions lists `manageEmployee` in `us-central1`. If deployment fails, read that error first; successful Auth login does not mean Functions are deployed. Restart Expo with `npx expo start --clear` to load the new form and client code.
7. If creation still fails, retain the displayed error code. Inspect the function logs with `npx firebase functions:log --only manageEmployee --project YOUR_PROJECT_ID`. Check deployment/project/region for not-found or unavailable errors; check membership and runtime IAM for permission errors. Do not open Firestore client writes as a workaround.

These code changes do not deploy a live Firebase project or change its billing.

### Partial failure and recovery

Auth and Firestore do not share a transaction. The function creates Auth **disabled**, commits the employee profile while rechecking admin access, then enables Auth. If a later step fails, it removes the new profile and Auth user. It never deletes or overwrites an existing account in response to a duplicate email.

If rollback succeeds, the app says the new account was removed and permits a retry. If cleanup fails, the app returns the newly allocated UID for a trusted operator to investigate, and the backend attempts to disable Auth, revoke tokens, and deactivate any residual profile. Outages can prevent even these cleanup attempts: inspect both systems before retrying. In Console, find that exact UID in Authentication and `users/{uid}`; disable/deactivate it first, then remove only the confirmed incomplete account/profile or repair it deliberately. Never delete an unrelated existing account to resolve a duplicate email.

A lost response can also mean the operation succeeded. On unavailable/timeout errors, check the employee list and Console before retrying. Automatic request-id deduplication and an audit-log UI are not implemented. Passwords are never stored for recovery; use a reset email if the employee's temporary password is unavailable.

## 5. Rules and privacy

- `firestore.rules`: unauthenticated, unprovisioned and inactive users cannot read company data. Active employees can get only their own profile. Active admins can read profiles only in their own company. Admin list queries must include the company filter; rules are not filters.
- All client writes to `users` are denied, even for admins. The callable independently checks authorization because the Admin SDK bypasses rules.
- All other Firestore paths and all Storage paths deny reads/writes, including for admins. Phase 2 must introduce separately tested rules before storing attendance or photos.
- Login tokens persist with React Native AsyncStorage using Firebase's supported persistence adapter. Passwords are not manually stored. AsyncStorage is app-local storage, not a hardware-backed vault. Protect shared devices and sign out when finished. Profile access must be confirmed by a server snapshot before navigation; offline cold starts do not unlock cached roles.
- No custom claims are required. Fake admin claims cannot override the server membership. The existing UI role switch has been removed.

## 6. Verification

```powershell
npx tsc --noEmit
npx expo install --check
npm --prefix functions run check
npm --prefix functions test
npm run test:rules
npm run test:accounts
npx expo export --platform android
npx expo start
```

The Firebase emulators need Java supported by the installed Firebase CLI (install JDK 21 or newer if requested). Both emulator commands use only the isolated `demo-fieldtrack` project, never production. Rules tests cover own-profile access, coworker/other-company denial, scoped admin lists, disabled users, unprovisioned identities, forged claims, role/company/status writes, unknown collections, and Storage denial. Callable integration tests cover employee provisioning, duplicate email rejection, forbidden role/company inputs, unauthorized and cross-company management, and disabling/re-enabling. They do not replace a deployed callable smoke test.

On a physical Android phone with Expo Go:

1. Verify missing configuration shows setup guidance. With config, verify invalid passwords fail and password reset mail arrives.
2. Sign in as admin → Add Employee. Submit empty/invalid fields first: the form should identify invalid email, phone, ID or password. Fill all seven fields with valid values and create an employee. Verify the success message remains visible, the employee appears in the list, and the admin remains signed in. In Console, verify the Auth UID equals the `users` document ID, all profile fields match, role is employee, and no password field exists. Rename, disable and enable the employee.
3. Sign in as employee; confirm no Admin tab or role toggle. Force-close/reopen: the login persists after online membership verification. Sign out/reopen: it stays signed out.
4. Disable an employee while their app is open: access closes. Confirm disabled sign-in fails and re-enabled sign-in works. Test an unprovisioned Auth user too.
5. Create a second company/admin through the Console; verify neither admin can see or manage the other's employees. Use the emulator security suite for malicious direct database requests.
6. Exercise demo foreground GPS check-in/out, camera/gallery visits, local notices/groups/chat and the sample admin overview. Confirm no real attendance/photos/messages reach Firestore or Storage and no background location runs.
7. Create the same email again: expect the specific duplicate-email message and no duplicate account/profile. Confirm the employee can sign in using the supplied temporary password, has no Admin tab, and can replace the password through reset email. Verify the admin can still sign in with the original admin password.
8. Turn off network before submission: expect a connection/unconfirmed-operation error, without a false success. Check the list before retrying. Missing/deployment errors must mention checking `manageEmployee` in `us-central1`. For partial-write and failed-cleanup behavior, run the injected-failure unit tests; there is intentionally no production fault-injection endpoint.

Known limits: no device test or live deployment is implied by automated checks. No account deletion, audit-log UI, MFA, App Check integration, pagination, real activity syncing, or production abuse/load testing is included. Before wider deployment, review callable abuse protection and quotas, operational recovery for Auth/Firestore partial failures, project IAM, retention, and company onboarding procedures.

Dependency review: the server dependency audit passed with zero findings. The app/tooling tree still reports 16 moderate upstream findings in Expo/Firebase CLI dependencies; automatic suggestions include incompatible major downgrades, which were not applied. A scoped `@firebase/firestore` override updates its Node-only `@grpc/grpc-js` dependency within major version 1 to remove the high-severity advisory. Recheck `npm audit` and review upstream fixes before production release. `src/types/firebase-auth-native.d.ts` supplies only the missing native persistence type from Firebase's React Native runtime export; it does not suppress type checking.

### Implementation verification (2026-11-23)

- After the Add Employee repair, passed: `npx tsc --noEmit`, `npx expo install --check`, Android production bundle export, Functions syntax check, seven policy/validation/partial-failure tests, six Firestore/Storage emulator tests, and one callable integration test covering provisioning, all profile fields, temporary-password sign-in, invalid inputs, duplicate emails, authorization, and disable/re-enable behavior.
- Emulators ran with Java 21 and the installed host Node 24; deployment is configured for Node 22. The first callable discovery attempt hit the CLI's ten-second startup timeout. Retrying with `$env:FUNCTIONS_DISCOVERY_TIMEOUT = '60'` passed. Use Node 22 for deployment parity and this setting if a slow Windows machine times out during discovery.
- The machine's C: drive was full. Installs and emulator downloads used ignored caches on the project's F: drive, without deleting user files or changing system Java. If npm reports `ENOSPC`, free space or set `$env:npm_config_cache` to a writable drive with available space. The temporary caches are not committed.
- No Firebase project was deployed and no physical Android device was available. Verify the checklist above against your project before entering real company data.

The implementation is split between `src/config` (public Firebase config/persistence), `src/types` (profiles/native declarations), `src/services` (callable client), `src/screens` (login gate, employee management and preserved demo), and `functions` (trusted account operations/policy). `App.tsx` connects the authenticated session to navigation. Rules and emulator configuration live at the repository root, and authorization tests live in `tests`.

The employee-creation repair changes `src/screens/AddEmployeeForm.tsx` (new form), `EmployeeManagement.tsx` (button, list details and independent status messages), `src/types/account.ts` (typed creation payload and optional profile fields), `src/services/accounts.ts` (typed callable and actionable errors), `functions/index.js`/`provisioning.js` (server validation and account/profile creation with recovery), `functions/provisioning.test.js`/`tests/accounts.test.mjs` (failure and integration tests), and the Functions test script. Login, Firestore/Storage rules, native permissions, demo activity features, and Phase 2 remain unchanged.

Official references: [Expo Firebase guide](https://docs.expo.dev/guides/using-firebase/), [Auth persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence), [callable functions](https://firebase.google.com/docs/functions/callable), [Admin user management](https://firebase.google.com/docs/auth/admin/manage-users), [security rules testing](https://firebase.google.com/docs/rules/unit-tests).
