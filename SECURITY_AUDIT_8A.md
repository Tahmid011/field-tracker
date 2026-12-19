# FieldTrack Phase 8A security and stability review

Scope covers the tracked Android client, Auth integration, Firestore and Storage rules, and the four callable functions. Verification uses disposable local demo projects and test doubles. Production IAM, deployed rules, bucket policies, Android service behavior and Git history were outside this review.

| Severity | Finding and disposition |
| --- | --- |
| Critical | None confirmed in the reviewed code and test scenarios. |
| High | **Fixed in source.** Re-enabling a suspended employee could restore Firestore access to a pre-suspension token. Disabling now writes a server timestamp. Rules and callables require a later sign-in. A sign-in in the same second can require another attempt. |
| High | **Fixed in source.** Stored GPS consent could survive an account recovery logout or be restored before the current shift was confirmed. Logout, invalid sessions and denied membership revoke sharing. Restoration checks the environment, account and confirmed shift. Existing unscoped consent requires fresh opt-in. |
| High | **Fixed in source.** Visit photo authorization was checked only before download. The function now checks the requesting profile again before returning bytes. |
| Medium | **Fixed in source.** Provisioning rollback now checks a random operation ID inside a transaction before removing or disabling a profile. A conflicting record is preserved and flagged for operator review. Group removal must actually remove the role key. |
| Medium | **Open.** Persisted Auth sessions, visit drafts, chat outboxes and local media rely on app-private storage. Review Android backup exclusions, encryption and retention before shared-device use. Actual GPS position and photo provenance remain client assertions. |
| Low | **Reduced.** Visit failures no longer emit record IDs or raw errors to client logs. Server logs still contain operational identifiers. Restrict log access and retention. |

## Access and reliability checks

- Membership and company come from server-owned profiles. Employee reads are restricted to their own records, published company notices and participating conversations. Company admins can inspect company groups but must join to read messages. Delegated admins manage ordinary members and moderate their assigned groups only. Notifications and notice receipts are recipient-specific.
- Storage rules deny direct SDK access. Visit photos require ownership or company administration. Chat photos and voice require participation and an unremoved message. Media checks do not provide full decoding or malware scanning.
- Attendance transactions prevent duplicate transitions. Checkout removes the open state and live point. Logout stops sharing without closing a shift. The last reported point can remain visible as stale. Visit and chat retries reuse stable IDs. An ambiguous new notice or group creation should be reconciled against the list before retrying.

## Verification

All 56 tests passed. The isolated emulator suites covered rules and Storage (9), accounts and attendance (2), notices (4), visits (2) and chat (6). Local tests covered policy and provisioning (9), sessions (2), background GPS (8), photo access (1), chat media and voice (6), backup fixtures (3) and four local Attendance tests excluded from this commit. The chat suite caught a Firestore expression-limit regression during hardening. Reusing the verified membership fixed it and the affected suites passed on rerun.

`npx tsc --noEmit` and `npx expo export --platform android` passed on the working tree. An additional TypeScript check using the indexed Attendance files passed. The Android export was a JavaScript bundle check only.

## Before production

1. Release the rules and functions together under change control. No deployment was made. Existing profiles need no backfill for normal use. Prior suspensions have no recorded cutoff. For manual suspension, including administrators, disable membership, set `sessionsRevokedAt` to a trusted timestamp and revoke Auth sessions. See [Firebase session management](https://firebase.google.com/docs/auth/admin/manage-sessions).
2. Verify production service identities, private bucket access, Auth signup policy and abuse limits. Review App Check and rate limits for callable uploads. Keep local emulators on trusted networks. The tracked-file scan found no matching private key or live credential patterns.
3. Verify TTL policies for live and attendance locations, orphaned upload cleanup and backup retention. Expiry fields alone do not remove documents. Review historical group access when adding or re-adding members and reconcile interrupted Auth and Firestore account updates.
4. Validate the persistent Android notification, permissions, checkout, logout, expired sessions and account switches in the installed development build. Automated tests simulate native GPS callbacks.
