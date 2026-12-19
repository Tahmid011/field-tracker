# FieldTrack Android delivery checklist

**Hold for client approval.** Neither delivery profile is enabled for a real Firebase project yet. All signing, provisioning and distribution steps below are future work.

## Identity and artwork

- [ ] Confirm FieldTrack, ownership of the pin and check design, and the installed package `com.example.fieldtrack`. This looks like a placeholder. Verify availability and suitability in Play Console before registration. Changing the ID creates a separate app with separate local data. Check any previous delivery and signing certificate first.
- [ ] Review [Play artwork](assets/play-icon.png) (512 px) and [launcher artwork](assets/icon.png) (1024 px). The original vector paths in `scripts/render-brand.ps1` regenerate all five PNGs on Windows. The 1024 px adaptive and monochrome layers use the same transparent silhouette within [Android's safe circle](https://developer.android.com/develop/ui/views/launch/icon_design_adaptive). Android chooses themed icon colors. The splash uses an orange mark on cream.
- [ ] Keep the marketing version and Android code in `app.json` (currently 1.0.0 and 1). Check the highest previously distributed code and [increase versionCode](https://developer.android.com/studio/publish/versioning) for every update. EAS reads the local value.

## Backend and build environment

- [ ] After approval, establish a separate client-owned production Firebase project and Web app for the JS SDK. Confirm region, enable email/password Auth, configure Firestore, Storage and Functions in the expected locations (callables use us-central1). Plan IAM, initial admin provisioning, retention, backups and recovery. Review and test rules, indexes and Functions before deployment. Obtain billing approval for Blaze for [Storage](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) and [Functions deployment](https://firebase.google.com/docs/functions/get-started). Set usage alerts and monitor costs. Alerts do not cap spending.
- [ ] In a reviewed change set the approved public projectId and appId in `src/config/release.cjs`. Copy all seven names from [.env.production.example](.env.production.example) into the client’s [EAS production environment](https://docs.expo.dev/eas/environment-variables/usage/) and trusted local preflight environment. Use explicit production mode, the matching Web API key, auth domain, project ID, bucket, sender ID and app ID. Omit EXPO_PUBLIC_FIREBASE_EMULATOR_HOST entirely. Verify key ownership and API restrictions in the console. Local checks validate format and identifier consistency only. Custom domains or buckets need review.
- [ ] Keep the existing emulator launcher for development. Both EAS profiles enforce the release check, including the internal APK which contacts **production**. Use approved test accounts and synthetic data. Standalone non-development JS also refuses invalid configuration before Firebase initialization. Keep local env files, credentials, keystores and backups outside Git and build uploads. EXPO_PUBLIC values ship in the bundle. Keep server secrets in managed secret storage.

## Native and privacy review

Review the final **merged release manifest** and actual runtime prompts on supported Android versions. SDK 58 config introspection cannot see every library permission.

| Access | Purpose and checks |
| --- | --- |
| Coarse/fine and background location, foreground service and location service | Attendance and visit fixes, explicit active-shift sharing. Test denial, revocation, checkout and logout. Verify the ongoing Android notification and POST_NOTIFICATIONS handling. No push setup. |
| RECEIVE_BOOT_COMPLETED | Task Manager registration. Confirm reboot cannot resume unauthorized tracking. |
| CAMERA and photo selection | User-initiated visit and chat photos. Verify picker flows, library-added camera permission and legacy READ/WRITE_EXTERNAL_STORAGE caps through API 32. Check for unexpected broad media access. |
| RECORD_AUDIO and MODIFY_AUDIO_SETTINGS | Voice message recording and playback. Background recording and playback are disabled. |
| INTERNET and VIBRATE | Firebase connectivity and device feedback. Verify merged usage. |

- [ ] Resolve SYSTEM_ALERT_WINDOW from development tooling before submission. Inspect dev-client schemes, exported components, cleartext exceptions, backup policy (local manifest allows backups), sensitive drafts and session data. Require a non-debuggable build without dev launcher UI, emulator traffic or unnecessary permissions. Check target API and current Play policies.

## Signing and distribution after approval

1. Use a clean reviewed checkout with no ignored native folders or local data. The existing generated Android release block uses **debug signing** and must not be shipped. Link the client-owned EAS project, review owner and project ID, pin the approved CLI version and inspect the upload contents. Install with `npm ci`. Run TypeScript, regression tests, isolated rule tests and Android export. In PowerShell with production variables supplied, run `$env:FIELDTRACK_RELEASE='1'` then `npx expo config --type public` in a dedicated shell.
2. Verify existing signing history before creating anything. For Play, enroll in [Play App Signing](https://developer.android.com/studio/publish/app-signing) and configure the matching upload key via EAS credentials. For direct APK updates retain the original signing key. Assign client custodians, encrypt independent offline backups, store passwords separately and document recovery and certificate fingerprints. An upload-key APK may be incompatible with Play-signed installs. Use separate test devices.
3. Request an [internal APK](https://docs.expo.dev/build-reference/apk/) with `npx eas-cli build --platform android --profile internal` using the approved CLI. Check `apksigner verify --verbose --print-certs FieldTrack.apk` against the expected certificate. On Pixel 7 check circular and themed icons, [cold-start splash](https://docs.expo.dev/versions/v58.0.0/sdk/splash-screen/), permissions, sign-in, offline recovery, media and shift start/stop. Expo Go and Metro cannot verify these native visuals.
4. Build the AAB with `npx eas-cli build --platform android --profile production`. Verify with `jarsigner -verify -verbose -certs FieldTrack.aab` and compare the signer to the upload certificate. Prepare the Play developer account, listing, screenshots, privacy policy, Data safety form, content rating, reviewer access and [background location declaration](https://support.google.com/googleplay/android-developer/answer/9799150) with prominent disclosure, justification and demonstration video.
5. Upload to [Play internal testing](https://support.google.com/googleplay/android-developer/answer/9859348), add testers and share the opt-in link. Verify Play-signed installs and upgrades before separate rollout approval. Archive the source tag, artifacts, checksums and verification record. If issues arise, halt rollout and ship compatible known-good code with a higher versionCode and the same signing identity. Preserve backend compatibility and user data.
