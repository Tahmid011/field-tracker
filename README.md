# FieldTrack production planning

Start with the [client handover checklist](CLIENT_HANDOVER.md), [deployment runbook](PRODUCTION_DEPLOYMENT.md), [operations plan](PRODUCTION_OPERATIONS.md) and [Android release checklist](ANDROID_RELEASE.md). Production remains on hold. The early phase notes below describe historical development milestones.

## Phase 1: Firebase access controls

See [FIREBASE_SETUP.md](FIREBASE_SETUP.md) for historical Phase 1 setup and verification.

Phase 2 adds Firebase-backed GPS attendance. See [Android attendance testing](DEVELOPMENT_SETUP.md#phase-2-attendance-on-android-studio).

Phase 4 adds employee store visits and company visit history. See [Pixel 7 store visit testing](DEVELOPMENT_SETUP.md#phase-4-store-visits-on-pixel-7).

Phase 9C adds admin [store photo ZIP exports](PHOTO_EXPORT.md) with employee folders, CSV manifests and expiring downloads.

Phase 9D adds [employee expenses and company expense reports](EXPENSES.md) with audited corrections and Excel and CSV exports.

Phase 5 adds company notices and unread counts. See [Pixel 7 notice testing](DEVELOPMENT_SETUP.md#phase-5-notices-on-pixel-7).

Phase 6 adds private employee messages, group chat, photo sharing, voice messages, private read receipts, and in-app chat and notice notifications. See [Pixel 7 chat testing](DEVELOPMENT_SETUP.md#phase-6-chat-on-pixel-7) and [notification testing](DEVELOPMENT_SETUP.md#phase-6-stage-3-notifications-on-pixel-7).

# FieldTrack — Android starter for Codex

This project is a **learning/prototype starter**, not a complete company tracking system.

## Run it

For the Android Studio Pixel 7 emulator, run `./START-FIELDTRACK.bat` to start local Firebase and Expo. Run `./STOP-FIELDTRACK.bat` before shutting down Windows to verify and save a backup. See the [Windows development workflow](DEVELOPMENT_SETUP.md#windows-daily-workflow).

For physical Android testing with the local Firebase emulators, follow the [Windows USB setup](DEVELOPMENT_SETUP.md#physical-android-phone-on-windows-usb) or the [Windows Wi-Fi setup](DEVELOPMENT_SETUP.md#physical-android-phone-on-windows-wi-fi).

The parent folder contains `1-SETUP-WINDOWS.bat`, `2-START-APP.bat`, and `3-OPEN-VSCODE.bat`.
Once setup has finished, from this folder run:

```powershell
npx expo start
```

Scan the QR code using **Expo Go** on an Android phone. Phone + computer should be on the same Wi-Fi. If needed, run `npx expo start --tunnel`.

## What works

- Firebase email/password login with persistent sessions and server-controlled admin/employee roles.
- Foreground GPS permission and on-demand location reading.
- Employee check-in and check-out with foreground GPS, trusted server times, and Firestore history. Admins can review attendance for their company by date and employee.
- Employees can submit store visits with GPS and up to four photos during an active shift. Company admins can filter and review visit records and photos.
- Admins can draft, publish, edit and archive company notices. Employees see published notices and track what they have read.
- Employees can exchange private text messages with coworkers. Company admins manage group chats and can delegate group management to employees.
- Signed-in users receive in-app chat and published notice alerts, with unread counts and notification history synced through Firestore.
- The sample admin employee overview uses local demo data.
- Firebase login, employee management, and attendance can all run against the Local Emulator Suite.

## Not yet implemented

- Live device/deployment verification for your Firebase project.
- Real-time multi-employee map, background shift tracking, geofencing.
- Calls, push notifications, production admin dashboard.

## Codex workflow

Read `AGENTS.md`, `PROJECT_PLAN.md`, and `CODEX_PROMPTS.md`. Ask Codex to implement **one phase at a time**. After each phase, run `npx tsc --noEmit` and `npx expo start`, then test on a physical Android phone. Review all edits before accepting them.

## Privacy and safety

Tracking must be visibly on during agreed shifts only, with clear permission, retention limits and appropriate legal review. Never silently track employees or self-assign admin permission. Firebase security rules should deny by default. Require authenticated authorization for each user's data.

## Notes

Expo Go supports this demo's foreground location and photo features. Background location and native call SDKs require a custom Expo development build. Android background tracking may be restricted when the app is killed or by power settings.

Starter uses the latest Expo `blank-typescript` template downloaded during setup, so it does not ship a potentially outdated hard-coded Expo version.
