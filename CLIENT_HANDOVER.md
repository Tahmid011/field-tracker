# FieldTrack | Client handover and acceptance

**Phase 8E status — planning complete, release on hold.** Baseline `4029bba`. Repository configuration was reviewed. All boxes below require future evidence. Approval to investigate, spend, deploy, process employee data and publish are separate decisions. Record names, dates and restricted evidence references in the client's ticket system. Never attach passwords, signing keys, employee records or live locations.

## Decision record

| Gate | Accountable owner | Evidence required to proceed |
| --- | --- | --- |
| [ ] Commercial authorization | Sponsor and finance | Approved scope, user counts, service regions, Blaze and vendor budgets, billing alerts, spending escalation and separate staging allowance |
| [ ] Ownership | Client IT | Client organization controls Git repository, CI, Firebase/Google Cloud, billing, EAS, Play Console, support domain and recovery mailboxes. Two custodians tested recovery with MFA. |
| [ ] Privacy | HR and privacy lead | Approved payroll day, consent and denial process, background location justification, privacy notice, processor agreements, retention matrix, deletion channel, legal holds and incident contacts |
| [ ] Security | Security owner | Effective IAM and callable access reviewed, private bucket verified, abuse controls decided, cross-company and revoked-session tests passed, backup restore demonstrated, [8A risks](SECURITY_AUDIT_8A.md) resolved or explicitly accepted |
| [ ] Backend | Platform owner | [Deployment gates](PRODUCTION_DEPLOYMENT.md) passed in staging. Production change window, reviewed release IDs, project inventory, named initial Company Admin, roster and recovery points approved. Empty start unless migration separately authorized. |
| [ ] Android | Release manager | [Android checklist](ANDROID_RELEASE.md) complete, identity and signing history verified, native blockers below closed, Play policy evidence and opt-in tester list ready |
| [ ] Pilot and launch | Client product owner | Acceptance matrix passed, support staffed, pilot completed through a full shift, rollback rehearsed, separate written go-live decision and rollout limits recorded |

### Android release blockers and update procedure

- [ ] Approve brand and `com.example.fieldtrack` before registration. Confirm availability and prior installs. A package change needs a migration decision.
- [ ] Replace the local generated release configuration's debug signing path with the approved clean release process. Verify the actual signer. Document Play App Signing, upload key and any direct APK signer separately. Client custodians test recovery from encrypted offline backups and record fingerprints and vault references only.
- [ ] Inspect the final merged manifest, including library permissions. Resolve overlay access (`SYSTEM_ALERT_WINDOW`), debug/dev-client schemes, exported components, cleartext and unnecessary permissions. Review camera, legacy media, microphone, boot handling and foreground/background location against actual prompts.
- [ ] Resolve backup policy before distribution. The local manifest allows backup. Verify exclusions for Auth, drafts, outboxes and media, including device-to-device transfer. Test a restore on a controlled device with dummy content.
- [ ] Confirm launcher masks, themed icon and cold splash on a signed standalone build. Verify the release points only to the approved project. Both delivery profiles require production configuration. Never use an internal APK as evidence of staging isolation.
- [ ] Start from `1.0.0` / code `1` only if unused. For each update check the highest published code, increase it, tag the reviewed commit, archive checksums, release notes and signer evidence, test upgrade without data loss on the same distribution channel, then promote the tested artifact incrementally. Halt for regressions and publish a compatible correction with a higher code. Do not assume a debug or direct APK can upgrade a Play-signed install.
- [ ] Verify Play developer account, current target API, privacy URL, Data safety, deletion requirements, content rating, reviewer access, background permission forms/video and listing assets. Test the Play internal track installation and update before authorizing wider distribution.

## Physical-device acceptance record

Run on a Pixel 7 and at least one other supported Android device with different battery management. Use approved synthetic accounts in two isolated companies, a second device for the admin observer and a reviewed native test build. Confirm destination first. Never interrupt shared Firebase services. Record build code, Android version, device, network, test duration, result, defect ID and redacted evidence per row. **All rows pending.**

| ID | Procedure | Pass condition |
| --- | --- | --- |
| A1 | Fresh install, cold launch, themed icons, large text, keyboard, back navigation, rotation lock and update from prior signed version | Correct orange branding and splash, readable controls, no dev launcher, no lost authorized records |
| A2 | Reset password, sign in as admin and employee, disable then re-enable, reopen offline and switch accounts with pending work | Server membership required, no inherited session, stale authorization or cross-account replay. Confirm employee and delegated Group Admin cannot gain Company Admin access. |
| A3 | Test both companies, group membership removal and re-entry, private chat, attendance, notices, visits, media and live locations | Only authorized records and files visible. Direct bucket access denied. Historical access meets written policy. |
| A4 | Toggle airplane mode before and during check-in and checkout. Double tap, reconnect by mobile data, then switch to Wi-Fi and refresh | No false success. Reconcile ambiguous responses against server state before retry. One shift and one matching checkout, no duplicate attendance points. |
| A5 | Verify preview, orientation and readability against [photo acceptance steps](PHASE_8G.md). Interrupt a multi-photo visit between uploads, background and reopen, restore network during the same shift and retry | Draft, photos and visit ID survive supported recovery. One visit, no duplicate confirmed uploads. Closed-shift failure is explicit. |
| A6 | Queue text, photo and voice in private and group chats. Interrupt sends and reconnect twice. Publish a notice from a second device while offline | Pending state visible, one message per ID, one unread increment per eligible recipient, cached and synced content distinguishable, no duplicate notifications or broken deep links |
| A7 | Deny location, permit foreground only, then explicitly opt into shift sharing and background permission. Lock screen, walk, stop, use battery saver and test weak signal | No hidden tracking. Visible service notification, usable foreground and background updates around five-minute targets while moving and stationary. Record OS delays. |
| A8 | Interrupt data for over eight minutes while GPS is available. Check admin display, restore connectivity and compare timestamps | Last point leaves live status at 480 seconds subject to display refresh. Fresh fixes resume without replaying a route. |
| A9 | In separate runs stop sharing, revoke permission, check out, log out, suspend remotely, reboot and force-stop. Repeat suspension while disconnected | Check service notification, GPS indicator and server timestamps. No unauthorized restart or new accepted writes after revocation. Measure offline detection delay and verify stop once suspension is known. Document OS restrictions. |
| A10 | Compare matched full shifts with and without optional sharing on both devices. Include stationary, moving, screen-off and reconnect periods | Record battery percentage/hour, heat, bytes, write counts, maximum fix gap and checkout accuracy. Client approves thresholds and investigates excessive drain or stale intervals. |

Block launch on tenant leakage, unauthorized tracking, duplicate or lost records, incorrect signing or wrong backend. Retest resolved defects. Document limitations of OS task termination and any offline work that cannot be recovered.

## Transfer and support

- [ ] Walk client operators through [costs, privacy, recovery and maintenance](PRODUCTION_OPERATIONS.md). Record approved maximum loss and recovery windows, alert recipients, restore drill date, orphan review owner and next access review.
- [ ] Demonstrate staff onboarding, reset, suspension, reassignment of admin duties, denied GPS permissions, offline retry, visit reconciliation and escalation. Provide approved employee instructions and privacy contacts.
- [ ] Transfer the reviewed repository tag, license inventory, config templates, service ownership map, release artifacts when available, runbooks and known-issue register. Have the client independently locate them and perform a supervised recovery exercise.
- [ ] Use delegated account access and the client vault. Rotate temporary access, revoke vendor grants no longer required and check recovery contacts. List residual support privileges and expiry.
- [ ] Agree support hours, timezone, support end date, severity response targets, escalation phone/email, maintenance windows and change approval authority. Route exposure, tracking violations or widespread attendance failure immediately to incident lead and privacy lead. Route individual blocked shifts to support and HR for an approved correction process. Track routine UI issues in the backlog.

| Sign-off | Name and date | Evidence or unresolved decision |
| --- | --- | --- |
| Client sponsor and billing owner | Pending | Spending and release authorization |
| Security and privacy leads | Pending | Access, data lifecycle and incident response |
| Release and support leads | Pending | Recovery drill, acceptance results and custody transfer |
| Client product owner | Pending | Final go/no-go, pilot scope and next review |
