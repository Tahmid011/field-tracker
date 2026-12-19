# FieldTrack | Production deployment runbook

**Phase 8E · HOLD** — repository review against `4029bba` only. No cloud resources, IAM grants, billing, deployments, accounts, restores or builds were performed. Follow the [client approval record](CLIENT_HANDOVER.md) before spending money or handling employee data. Use this runbook in place of the historical Phase 1 examples. Never use a developer's default project.

## 1. Establish the deployment boundary

1. Client sponsor names two recovery custodians, billing owner, privacy lead and release approver. Record jurisdiction, processing locations, payroll timezone and approved service costs in the ticket. Attendance uses `Asia/Dhaka` and one check-in per employee per day. All four callable endpoints are fixed to `us-central1` in [Functions](functions/index.js) and [the app](src/config/firebase.ts). If unsuitable, stop for a coordinated region or attendance change before creating databases.
2. After written approval, the client creates a dedicated Google Cloud project under its organization, adds Firebase and records project ID and number. Keep development local. Use a separately approved isolated staging project for cloud rehearsal, with separate identifiers and synthetic accounts. No shared buckets, keys, aliases or copied exports. Confirm [Blaze funding and alerts](PRODUCTION_OPERATIONS.md) before provisioning paid services.
3. Create the default Firestore Native database in production mode and a private default Storage bucket in approved locations. Check residency, latency and regional transfer costs first. Start closed, require uniform bucket-level access and public access prevention, inspect inherited IAM and remove unintended public access. Verify Admin SDK default bucket resolution against the same bucket the Web app identifies. Do not issue public object URLs or download tokens.
4. Enable Email/Password Authentication, configure approved reset domains, sender and recovery mailbox, test password policy against employee creation and resets. Review public sign-up exposure, enumeration protection, rate limits and abuse response. An Auth identity alone grants no company membership. Verify the approved controls in staging. App Check enforcement needs a compatible client rollout and is not configured here.
5. Enable required APIs through the client platform team, including Functions v2, Cloud Run, Cloud Build, Artifact Registry, Firestore, Firebase Rules, Auth, Storage, Logging and Monitoring. Verify build service identities, artifact cleanup, quotas and audit destinations. No separate notification delivery service is required.
6. Register a Firebase **Web app** for the JS SDK. Complete the release checks below. Prepare from a clean reviewed tag using both committed lockfiles, Node 22 for Functions, a pinned compatible Firebase CLI and an isolated CI identity. Verify installed SDK compatibility, dependency advisories and exactly what the CLI will upload from `functions/`. Exclude local env, credentials, backups and fixtures from releases.

## 2. Assign least privilege

Use client groups with MFA, short-lived grants and access reviews. Prefer workload identity federation for CI and managed runtime credentials. No downloaded JSON keys. Keep emergency administration separate, logged and recovery-tested. Use [Firebase roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product), [Functions IAM](https://cloud.google.com/functions/docs/reference/iam/roles) and [Firestore permissions](https://cloud.google.com/firestore/docs/security/iam) to validate these starting scopes with a staging rehearsal.

| Principal | Scope and approval |
| --- | --- |
| Client platform and finance | Platform owner handles IAM, API activation and service agents. Finance links the approved billing account and manages budgets. No standing Owner or Editor for developers. |
| Rules and index releaser | Time-bound Firebase Rules Admin and Cloud Datastore Index Admin. Verify TTL field permissions, service usage and project lookup separately. Require peer review because rules and TTL can expose or erase data. |
| Functions releaser | Cloud Functions Developer with Service Account User only on necessary runtime/build identities. Separate approval for Cloud Run invoker policy changes. Validate build and artifact access separately. Treat deploy plus impersonation as privileged. |
| Runtime | Current code specifies no dedicated service account. Inspect effective default grants before first deploy. Remove broad grants or require a reviewed runtime identity change. Grant Firestore data access (Cloud Datastore User or narrower), Auth user lookup and required logging. Only employee management needs Auth create/update/delete and token revocation. Visits need bucket object get/list/create and chat get/create. No bucket administration. |
| Bootstrap and recovery | Temporary named Auth user administrator and scoped Firestore data operator under dual control. Revoke after verification. Separate backup scheduler, restore operator and approved media deletion permissions. |
| Support and Company Admin | Support gets monitoring read access and filtered logs only. Company and Group Admin roles operate inside FieldTrack. Neither needs cloud IAM. |

The Admin SDK bypasses client rules. A shared runtime identity inherits the union of handler permissions. Document that exposure or split identities in a separately reviewed change. Check that mobile callable transport is reachable under organization policy while unauthenticated requests fail in the handlers. Never grant app users Cloud IAM to fix an invocation error.

## 3. Release environment

Use [.env.production.example](.env.production.example) as a name list. Populate the client-controlled EAS production environment and clean preflight shell from **one** approved Web app. Verify key ownership, supported API restrictions and quota use in the console. These values are visible to users of the bundle.

| Variable | Required value |
| --- | --- |
| `EXPO_PUBLIC_FIREBASE_MODE` | `production` |
| `EXPO_PUBLIC_FIREBASE_PROJECT_ID` | Client project ID |
| `EXPO_PUBLIC_FIREBASE_APP_ID` | Approved Web app ID matching the sender |
| `EXPO_PUBLIC_FIREBASE_API_KEY` | Matching public Firebase Web API key |
| `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` | Project ID followed by `.firebaseapp.com` |
| `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET` | Exact default bucket name without scheme, ending in `.firebasestorage.app` or `.appspot.com` |
| `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Numeric sender ID as text |

Omit `EXPO_PUBLIC_FIREBASE_EMULATOR_HOST` and all emulator routing variables. Never put secrets, passwords or signing material in Expo variables. Keep backend secrets in client-managed secret storage. [release.cjs](src/config/release.cjs) deliberately has blank approved IDs. A future reviewed change must pin the public project and app IDs after approval. Never weaken the check to test staging. Use a separately reviewed staging target and verify its identifiers cannot ship.

[app.config.js](app.config.js) checks `FIELDTRACK_RELEASE=1` and non-development EAS profiles. Non-development JS independently checks before initialization. [eas.json](eas.json) routes **both internal APK and production AAB to production**. Use only approved synthetic pilot data there. Confirm actual runtime destination, reset links, region and bucket before employee access. Follow [Android release](ANDROID_RELEASE.md) for preflight and signing.

## 4. Rehearse and deploy one gate at a time

Future authorized operator only. In staging first, run TypeScript, Android JS export, release, policy, provisioning, session, recovery and GPS regressions. Run the rules, accounts, notices, chat and visit suites only against disposable isolated emulators. Never point destructive fixtures at cloud or the development suite. Record results, prior Git tag, effective rules, function options, IAM, indexes, TTL states and recovery point. Review any existing resources before applying changes.

Each row is a **separate** future Firebase CLI operation using `firebase deploy --project <approved-project-id> --only <target>` from the repository root. Replace placeholders manually after two people verify the target ID, number, principal and [firebase.json](firebase.json). Stop on unexpected deletions, permission expansion, deployment errors or failed checks. No force flags.

| Order and target | Required verification before continuing |
| --- | --- |
| 1 · `firestore:rules` | [Firestore rules](firestore.rules) deny unknown paths, unauthenticated access, profile edits and direct attendance/visit writes. Test same-company and foreign-company reads. |
| 2 · `storage` | [Storage rules](storage.rules) deny all direct client reads and writes, including authenticated SDK requests. Confirm private bucket IAM independently. |
| 3 · `firestore:indexes` | Compare [index definitions](firestore.indexes.json) first. This also manages TTL. Review existing expired records before activation. Wait for all indexes ready and both policies active. |
| 4 · `functions:manageEmployee` | Confirm authenticated active admin, same-company employee management only and failed provisioning reconciliation. |
| 5 · `functions:recordAttendance` | Check server time, open shift transaction, duplicate refusal and checkout cleanup. |
| 6 · `functions:storeVisit` | Check active shift, upload resume, single commit and restricted photo retrieval. |
| 7 · `functions:chat` | Check participant authorization, media access, message deduplication, unread counters and group delegation. |

Verify deployed version, region and logs after each handler. Perform authenticated checks with staging fixtures or after step 5 below for a new project, before opening access. All four are Node 22 second-generation callables with `maxInstances: 10` each. `storeVisit` sets a 60-second timeout. Check the following data paths with the real cloud query planner.

- Collection indexes in field order are `attendance(companyId ASC, employeeUid ASC, day DESC)`, `visits(companyId ASC, createdAt DESC)` and `visits(companyId ASC, employeeUid ASC, createdAt DESC)`. Exercise company/day attendance, employee history and both visit filters.
- `attendanceState/{uid}` holds the open shift. `attendanceLocations` and `liveLocations` have unindexed `expiresAt` TTL overrides. Check [retention and recovery](PRODUCTION_OPERATIONS.md) separately.
- Under `companies/{companyId}`, verify `notices`, `noticeReaders`, `privateChats`, `chatGroups`, room messages, internal sequence, receipts, `chatReaders` and nested `notificationReaders`. Some authorized group, moderation, notice, receipt and live-point writes go directly through rules. Notifications are in-app records.

## 5. Bootstrap and onboard

1. Obtain two-person approval for a named admin and verified client mailbox. Assign one stable unique company ID using 1–128 ASCII letters, digits, underscores or hyphens. Check for collisions across tenants. Never reuse another company's ID.
2. In the verified project create a fresh Auth identity with an inaccessible random initial password. Record its UID in a restricted change ticket. Before granting membership, verify the owner via a trusted channel and have them set their own password through the approved reset flow. An unprovisioned identity must fail company access.
3. In a trusted operator console create exactly `users/{uid}` keyed by that Auth UID. Set `email` and `displayName` to verified strings, `companyId` to the approved string, `role` to `admin` and `active` to boolean `true`. Verify fields and UID with the second reviewer. Never overwrite an existing profile. No password in Firestore. No public bootstrap endpoint.
4. Require a fresh sign-in. Verify the intended company and employee management with an approved test employee. Confirm revoked sessions and foreign access fail using isolated fixtures. On mismatch set membership inactive, disable Auth, revoke refresh tokens and investigate before retrying. Remove operator grants and record evidence.
5. Default migration is **empty production**. Never run seeds, import emulator backups, or copy test accounts, passwords, chats, GPS, photos or drafts. Approve a minimal HR roster, deduplicate by company, employee ID and verified email, then provision a small batch through `manageEmployee`. Use private one-time delivery and verify password reset operationally. Reconcile UID, profile, company and active state before each batch. Do not retry uncertain creates blindly. Historical imports require a separate lawful mapping, staging rehearsal, reconciliation and reversal plan.

## 6. Cutover and rollback

Release manager records approval only after [acceptance](CLIENT_HANDOVER.md). Start with a small pilot and monitor through a full shift. Stop expansion for wrong-project traffic, access leakage, duplicate records, failed tracking stops, unexpected cost or unreliable writes. Preserve evidence and notify client incident leads.

For an exposure, contain affected access first, including callable access if needed. Rules alone cannot stop Admin SDK writes. Restore the last reviewed secure rules and compatible handler versions by explicit target from the prior tag. For a first deployment keep access closed until fixed. Retain compatible indexes and avoid reverting TTL blindly. TTL reversal cannot recover deleted records. Revalidate old and new clients and reconcile partial operations before reopening. Use the [recovery procedure](PRODUCTION_OPERATIONS.md) for data damage and a higher Android version code for any corrective app release.
