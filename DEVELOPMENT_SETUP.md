# Free local development with Firebase Emulator Suite

The app supports these Firebase client modes.

- `production` (the default): the existing Firebase project and deployed callable URL.
- `development`: emulator-backed development mode. It uses the same local endpoints as emulator mode and is safe for day-to-day app work.
- `usb`: all four Firebase services use `127.0.0.1` on Android and reach Windows through ADB reverse. `start-expo-usb.bat` selects this mode using the existing Firebase values from `.env`.
- `emulator`: explicit emulator/CI mode. Auth, Firestore, Functions, and Storage are redirected to local ports. The local app still uses the Firebase project ID `fieldtrack-mostafa` as an emulator namespace; emulator traffic does not reach the live project.

The client has no Admin SDK, service-account key, or role-granting capability. The Functions emulator runs the existing trusted `manageEmployee` backend locally. The production function remains configured for `us-central1` and is not deployed by these instructions.

## One-time setup on Windows

Install Node 22 LTS, Java 21+, Android SDK Platform-Tools, and the Android Emulator. From `fieldtrack-app`, install the versions pinned by the lockfiles if dependencies are missing.

```powershell
npm.cmd ci
npm.cmd --prefix functions ci
```

Keep your existing `.env` with the production public Firebase values. Copy `.env.emulator.example` only as a reference; do not commit `.env`. Emulator mode is selected by the start script, so production values remain available for normal Expo runs.

## Windows daily workflow

```powershell
.\START-FIELDTRACK.bat
.\STOP-FIELDTRACK.bat
```

Start uses Expo Go on the Pixel 7 emulator. Run `.\START-FIELDTRACK.bat dev-client` to use an already installed FieldTrack development build for background GPS. Boot Pixel 7 in Android Studio Device Manager if it is offline. On Android versions that expose a Local Network permission, allow it in Settings for Expo Go or FieldTrack. The startup script checks the permission when it is declared by the installed app.

Firebase binds to Windows ports `9099`, `8080`, `5001`, and `9199`. Pixel 7 reaches them through `10.0.2.2`. Each managed Firebase process has private temporary Storage files. The launcher verifies both callables by sending requests without credentials and expecting `UNAUTHENTICATED`. Metro uses a free port from `8081` through `8091`. Startup and shutdown identify managed processes through their private local control pipes. A healthy suite is reused and unrelated listeners are reported by port and PID. Logs are in `.firebase/dev`.

Pause app writes and active GPS sharing before running Stop, and wait for backup verification before closing Windows. Stop closes the managed Metro process, exports Firebase to a fresh timestamped directory under `.firebase/backups`, and shuts Firebase down after verifying the files. If export fails, Firebase stays running and all earlier backups remain available. A fresh start restores the latest verified backup, with `.firebase/recovered-export` among the supported recovery locations. If no usable backup exists, startup halts instead of opening an empty database. A forced Windows shutdown can lose writes since the last verified backup.

For the first migration from an existing manually started suite, run Stop and wait for the verified backup path. Press Ctrl+C once in the original Firebase and Expo terminals when prompted, wait for them to exit, then run Start. If the terminals are unavailable, you can do a normal Windows restart after the verified backup is saved and then run Start.

Additional local commands:

```powershell
node scripts/fieldtrack-dev.cjs backup
node scripts/fieldtrack-dev.cjs verify-backup '.firebase/backups/<timestamp-directory>'
node scripts/fieldtrack-dev.cjs reset-admin
```

The reset command prompts for an existing local admin email and hides password input. It checks the active Firestore admin profile and updates the same Auth UID. Sign in again after a reset. Keep backups private because Firebase Auth exports contain password hashes and account records.

## Start Firebase without Metro

Open a terminal in the repository and run:

```powershell
.\start-emulators.bat
```

Open the Emulator UI at `http://127.0.0.1:4000` when available. Use `fieldtrack-mostafa` for both the emulator suite and the app so they share the same local project. This command accepts an explicit verified backup path for manual recovery during a fresh start.

The seed script is for creating test accounts in an intentionally empty, separate setup. For daily use, sign in with the accounts from the restored backup.

```powershell
.\seed-emulator.bat
```

The script invokes Node directly and uses the ignored project-local npm cache, so it does not depend on free space in the Windows system npm cache.

The seed script refuses to run without Auth and Firestore emulator variables and the expected local project ID. It creates or updates:

- `admin.local@fieldtrack.local` with an admin profile in `users/{emulator UID}`.
- `employee.one@fieldtrack.local` and `employee.two@fieldtrack.local` as employees in the same local company.

It prints the generated local admin password. These Auth users and profiles exist only in the emulator. If you set `FIELDTRACK_SEED_PASSWORD` before running the seed script, it uses that local-only value; never use a production password.

In a third terminal, start Expo in emulator mode:

```powershell
.\start-expo-emulator.bat
```

The app connects Auth, Firestore, Functions, and Storage to the local host. `Admin → Employee management → Add Employee` calls the local `manageEmployee` function, creates an emulator Auth user, writes `users/{uid}`, and updates the local employee listener. The admin session is not replaced. The script selects `emulator`; you can set `EXPO_PUBLIC_FIREBASE_MODE=development` for the same local behavior when integrating with another development launch command.

To stop Firebase, run `.\STOP-FIELDTRACK.bat` and wait for the verified backup path. If you started Expo separately for a physical device, stop it from its own terminal too.

If Firebase CLI reports a Windows rename error while exporting, check the `firebase-export-*` directory named in the error. If it contains `firebase-export-metadata.json` and the service directories listed in that metadata, copy it into `.firebase` and pass the copied path to the launcher.

## Physical Android phone on Windows USB

### Phase 8F · Samsung Android QA

Use the project root in Windows PowerShell. Keep the existing .env, emulator data and backups. Use dedicated test accounts and synthetic records. Don't run the seed or reset scripts. The older start-expo-usb.bat launches Expo Go. Full background and media QA needs a compatible FieldTrack **development client** with expo-location, expo-task-manager, expo-image-manipulator, expo-image-picker, expo-audio and expo-file-system.

**Terminal 1** · Unlock the phone, enable USB debugging, connect a data cable and accept the PC authorization prompt. Select the Samsung serial with status device, even if an emulator is also running.

```powershell
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
& $adb devices -l
$serial = Read-Host 'Samsung serial from the device list'
& $adb -s $serial shell getprop ro.product.manufacturer
& $adb -s $serial shell getprop ro.product.cpu.abilist
& $adb -s $serial shell pm path com.example.fieldtrack
```

Stop if the package is missing, the APK lacks a matching ABI, or the client predates the native image manipulator. Obtain a current compatible development APK before full QA. A matching version number alone is insufficient. Do not uninstall the app or clear its storage.

Reuse the existing Firebase suite. The project launcher checks a running suite and uses a verified backup on cold start. Stop on a verification error. Port 8092 is reserved here for a separate USB Metro. Use a different free port consistently if necessary.

```powershell
.\start-emulators.bat
if ($LASTEXITCODE -ne 0) { throw 'Check Firebase before continuing' }
& $adb -s $serial reverse --list
foreach ($port in 9099,8080,5001,9199,8092) {
  & $adb -s $serial reverse "tcp:$port" "tcp:$port"
  if ($LASTEXITCODE -ne 0) { throw "USB reverse failed on $port" }
}
& $adb -s $serial reverse --list
```

**Terminal 2** · Start only Metro. Keep it open. If prompted to change ports, decline and check the mappings.

```powershell
$env:EXPO_PUBLIC_FIREBASE_MODE = 'usb'
$env:EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'fieldtrack-mostafa'
npx.cmd expo start --dev-client --localhost --port 8092
```

**Terminal 1** · Once Metro is ready, launch the installed client.

```powershell
& $adb -s $serial shell am start -W -a android.intent.action.VIEW -d 'exp+fieldtrack://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8092' com.example.fieldtrack
```

Confirm **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1** in the development startup log or sign-in screen before submitting anything. Stop if production appears. Allow Local Network if Android requests it. Repeat the reverse mappings after reconnecting. Stop only the USB Metro with Ctrl+C after testing.

### Manual checklist · leave unchecked until observed

Record model, Android / One UI version, app build, battery mode, timestamps and any failures. Use a second authorized client for admin checks.

- [ ] **Attendance** · Deny then allow precise location. Check in with a fresh fix within 100 m. Verify one entry with server time in employee and admin history.
- [ ] **Sharing** · Opt in during the shift. Observe at least two update opportunities in the foreground and two with the screen locked after granting background location and notifications. Compare admin timestamps against the five-minute target. Check the persistent Android notification, no employee cadence banner and the stop control in Profile & settings. Record delays under normal Samsung battery settings.
- [ ] **Visits** · Try camera, crop and large gallery images. Submit one and four photos. Verify readability, orientation, each new image below 500,000 bytes, intact originals and correct admin history.
- [ ] **Expenses** · Submit ৳10.10 and ৳0.20 on the same day. Check ৳10.30, invalid amounts, other-employee isolation, correction history and matching admin totals.
- [ ] **Excel / CSV** · Save and reopen attendance and expense reports from Android Files. Check today, 7, 30, 90 days, custom boundaries, employee and category filters, all pages, Dhaka dates, totals and sharing.
- [ ] **ZIP** · With an existing admin test account, keep the emulator export panel open. Check single and multiple parts where fixtures exist, cancel and retry, inspect employee folders, numbered names, historical files and each manifest. Never delete source photos to simulate a missing file.
- [ ] **Chat** · Test direct and group text, image preview, voice permission denial, recording, playback, unread counts and account isolation.
- [ ] **Offline** · With USB connected, remove just the phone's Functions mapping using `& $adb -s $serial reverse --remove tcp:5001`. Try a test submission, restore with `& $adb -s $serial reverse tcp:5001 tcp:5001` and retry. Check for duplicates. Repeat for Firestore on 8080 to check offline report failure and stale admin location at eight minutes without a fresh fix. Restore all mappings. Airplane mode alone can leave USB active.
- [ ] **Stop** · Stop sharing, verify notification removal and no further reports. Test permission revocation, then check out and verify server time, elapsed duration and stopped tracking. Sign out of test accounts.

## Physical Android phone on Windows Wi-Fi

1. Connect Windows and Android to the same trusted Wi-Fi. Use a Private network profile on Windows. Guest Wi-Fi can block traffic between devices.
2. Run `ipconfig` and check the **Wi-Fi** IPv4 and subnet. The current machine was observed at `192.168.0.150` on `192.168.0.0/24`.
3. If Windows Firewall blocks access, open PowerShell **as Administrator** and run the following. Substitute the current address/subnet if they change. To limit the exception to one phone, use the phone's Wi-Fi IPv4 as `-RemoteAddress`.

   ```powershell
   Get-NetConnectionProfile -InterfaceAlias 'Wi-Fi'
   New-NetFirewallRule -DisplayName 'FieldTrack Firebase LAN' -Direction Inbound -Action Allow -Protocol TCP -InterfaceAlias 'Wi-Fi' -Profile Private -LocalAddress '192.168.0.150' -RemoteAddress '192.168.0.0/24' -LocalPort 9099,8080,5001,9199
   ```

   The emulator listeners accept IPv4 connections on all interfaces so both the phone and local seed script can connect. Keep Windows Firewall enabled and check for existing broader inbound allow rules. Avoid Public-profile exceptions, router port forwarding and public tunnels for these ports. Remove the exception when finished with `Remove-NetFirewallRule -DisplayName 'FieldTrack Firebase LAN'`.

4. Run `.\start-emulators.bat` to start or reuse all four Firebase emulators. Sign in with the existing local account from the verified backup.
5. In terminal 3 run `.\start-expo-emulator.bat`. It detects the Windows `Wi-Fi` IPv4 address. If the adapter has a different name, set `$env:FIELDTRACK_EMULATOR_HOST = '192.168.0.150'` first, substituting your current address. The launcher sets emulator mode and runs `npx expo start --go --tunnel --clear`.
6. Scan the new QR code from Expo Go. Check the sign-in screen for the emulator mode and expected Wi-Fi IP. Sign in as the local admin, open **Employee management**, and add a test employee. Sign out and sign in with the new employee's temporary password.
7. Storage listens on port 9199 for emulator testing. Verify reachability in the phone browser with `http://192.168.0.150:9199/`. Any HTTP response shows the connection reached the listener. A timeout indicates a connectivity problem. Repeat with ports 9099, 8080 and 5001 if needed.

Expo tunnels the Metro development server. Firebase requests travel directly over Wi-Fi. If Expo Go stays on its own loader, check the Expo terminal for an Android bundle request or error. On Windows, check Metro at `http://127.0.0.1:8081/status` or use the port printed by Expo. If Metro works locally but never sees the phone request, troubleshoot the Expo tunnel and Expo Go connection. If the FieldTrack sign-in screen opens, its diagnostics identify the Firebase host and any Auth or Firestore verification failures.

Boot the Pixel 7 virtual device in Android Studio and run `.\START-FIELDTRACK.bat`. Wait for Firebase readiness and Metro, then sign in with the existing local admin account in Expo Go.

From Windows, you can check callable registration without modifying accounts:

```powershell
node -e "fetch('http://127.0.0.1:5001/fieldtrack-mostafa/us-central1/manageEmployee',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:{}})}).then(async r=>console.log(r.status,await r.text()))"
```

HTTP 401 with `UNAUTHENTICATED` confirms the callable is registered. HTTP 404 means the route is missing. Check the Functions startup log for discovery errors. The Windows launcher gives discovery up to 90 seconds. A connection error means the listener is unreachable.

## Phase 2 attendance on Android Studio

1. Run `.\START-FIELDTRACK.bat` and wait for both callables and Metro to become ready on Pixel 7.
2. Sign in with an existing local **employee**. Open **Attendance**. In the virtual device, open **Extended controls → Location → Single points**, select a point, and click **Set location**. [Android Emulator location controls](https://developer.android.com/studio/run/emulator-extended-controls)
3. Tap **Check in**, grant location while using the app, and confirm the shift opens. Relaunch the app and confirm the shift persists. Tap **Check out** and confirm the completed shift shows its times and worked duration. Check-in stays disabled for that attendance day.
4. Sign in as a local **admin**. Open **Attendance**, apply the check-in date as `YYYY-MM-DD`, and filter using the employee's name, email, or employee ID. Employees without a shift show **No check-in recorded**. Verify that the **Admin** tab still lists employees and offers **Add Employee**.
5. With a local employee who hasn't checked in today, deny the permission or switch off Android location services and try again. Verify the app explains the failure and keeps attendance unchanged. Disconnect the emulator from the host or stop the Functions emulator to exercise the connection error. Reconnect and refresh before retrying. If simulated fixes don't arrive, follow [Expo's Android Emulator location setup](https://docs.expo.dev/versions/v58.0.0/sdk/location/#enable-emulator-location).

One shift is allowed per employee per Bangladesh calendar day. Overnight shifts are listed on the check-in date and must be closed before another shift opens. Employees see up to 31 recent shifts. The function owns attendance timestamps and validates membership and coordinates. GPS is reported by the device and cannot establish physical presence by itself.

Run `npx.cmd tsc --noEmit` and `npm.cmd --prefix functions test` from PowerShell. With the development emulators stopped, set `$env:FUNCTIONS_DISCOVERY_TIMEOUT = '90'` and run `npm.cmd run test:accounts` and `npm.cmd run test:rules`. These commands use the separate `demo-fieldtrack` project.

Before a production rollout, apply the Firestore rules and indexes in the target project, verify that the attendance history index and the `attendanceLocations.expiresAt` TTL policy are active, and smoke-test company isolation with separate staging accounts. The TTL policy schedules each GPS document for deletion 30 days after capture. Attendance timestamps and durations use a separate collection. Local testing writes the expiry field and does not verify production TTL deletion. [Firestore TTL behavior](https://firebase.google.com/docs/firestore/ttl)

## Phase 8C network recovery on Pixel 7

Use existing test accounts and the installed development build. Keep the running Firebase suite and Metro available. Airplane mode on a virtual device may leave the host connection reachable. Verify that Firebase connectivity actually drops.

1. Interrupt a check-in or checkout. Wait for the offline or verification message. Restore connectivity, use **Retry verification** if needed, then refresh attendance before trying again. Only a confirmed shift should appear. No attendance action is queued.
2. Interrupt a multiple-photo submission. Return to **Visits** on the original account and tap **Retry visit**. Confirm one record, the same photos and resumed upload progress. An ambiguous upload is checked for a receipt before resending.
3. Interrupt a text, photo or voice send. Reopen the original room after reconnecting. Use **Retry send** and verify one message and one recipient notification. Sign out and switch accounts before another retry. The other account should have no access to the pending item.
4. Check that old notices and notifications are labeled while syncing. Compare unread counts after repeated reconnects. Verify that an old GPS point goes stale after eight minutes and that reconnecting uses fresh fixes. Recheck sharing consent after verification. Checkout and logout must stop sharing.

Firestore listeners handle transient reconnects. If company access cannot be confirmed, the app locks company screens until server verification. This can return the user to Home. Saved submissions require explicit retry. Requests already accepted by Firebase can finish after disconnect or logout.

Phase 8C adds no persistent queue. Existing device storage holds one submitted visit draft per account and one pending message per room. Unsubmitted form edits and unsent composer text can be lost when the app unmounts. Visit photo references depend on Android retaining the original picker files. Clearing device storage or evicting cached media can prevent recovery. Encrypted durable media and draft storage require a separate security review. GPS fixes are never queued for replay.

## Pixel 7 foreground live tracking

Use the local emulator suite with the current Firestore rules and Functions source. Open Android Studio's Pixel 7 virtual device and run `start-expo-emulator.bat android-studio` from PowerShell. Allow Expo Go local-network access if Android prompts for it.

1. Sign in as a test employee. Tap **Allow live sharing for this shift**, then **Check in** on Attendance and grant location permission. In the emulator's extended controls, select **Location** and send a GPS fix.
2. Keep the employee app open and sign in as a same-company admin on a second device or app session connected to the same emulators. Open **Live Tracking** and check the employee name, ID, rounded coordinates, and update time. Send a moving fix after five minutes and a stationary fix after another five minutes. Check both timestamps.
3. Background the employee app or tap **Stop live sharing**. Updates stop and the last point becomes **Stale** after eight minutes. Return to the app to resume an opted-in shift, or use the sharing button again after stopping it. Turn off Android location services to verify the employee sees a settings message.
4. Check out and confirm the live point disappears. For another active shift, sign out and verify that its last update time stops changing.

Live sharing uses `watchPositionAsync` while the app is in the foreground. It overwrites one rounded point per employee. Checkout removes that point. After an interrupted shift, the admin screen hides the point at its 24-hour expiry. Physical deletion of expired points requires an active Firestore TTL policy and is asynchronous.

### Phase 8G GPS performance

See [Phase 8G measurements and device checks](PHASE_8G.md) for the Phase 8B comparison, photo testing and native rebuild requirement.

- Both modes target 300 seconds. Fresh stationary fixes still publish. The latest rounded point becomes stale after 480 seconds. Keep permission and shift checks separate from reporting.
- Attendance and visit captures retain their separate high-accuracy requests. The visit form shares the tracking hook's confirmed shift even when sharing is off. Fewer local listener callbacks do not imply an equal reduction in billed Firestore reads.
- Run `node --test tests/foreground-tracking.test.mjs tests/background-tracking.test.mjs` from the app directory. These tests simulate callbacks, lifecycle changes and transactions. They cannot measure actual GPS wakeups, radio activity, billed operations or battery life.
- On a physical Pixel 7, compare equal-duration stationary and moving runs on both builds with similar screen brightness, signal strength and battery settings. Record battery change and live-point time gaps separately for foreground and screen-off use. Check weak signal, offline recovery, permission withdrawal, checkout and logout. Android scheduling can delay callbacks. A missing fresh fix must be allowed to go stale.

## Pixel 7 Android background sharing

Open the Pixel 7 virtual device from Android Studio. Install JDK 21 and point `JAVA_HOME` at it. Use Android Studio's SDK Manager to install Android SDK Platform 37, Build Tools 37.0.0, and NDK (Side by side) 27.1.12297006 if Gradle cannot install them. From the project root in PowerShell, set the development build to use the already-running FieldTrack Firebase emulators:

```powershell
npm.cmd ci
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe).Source)
$env:JAVA_TOOL_OPTIONS = '-Djava.net.preferIPv4Stack=true'
$env:EXPO_PUBLIC_FIREBASE_MODE = 'emulator'
$env:EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'fieldtrack-mostafa'
$env:EXPO_PUBLIC_FIREBASE_EMULATOR_HOST = '10.0.2.2'
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
npx.cmd expo run:android --device emulator-5554 --port 8082
```

Use the device ID printed by ADB if it differs. Use the existing public Firebase config in your local `.env`. Gradle may download Android dependencies on the first build. This builds and installs the app locally. To reopen an installed build with Metro only, use the same environment variables and run `npx.cmd expo start --dev-client --localhost --port 8082 --android`. Use Expo Go for foreground-only testing.

## Phase 4 store visits on Pixel 7

1. Boot Pixel 7 and run `.\START-FIELDTRACK.bat dev-client` with the existing Firebase Emulator Suite. Confirm that the Functions emulator lists `storeVisit` and that the app displays the emulator Firebase mode. Use the installed development build.
2. Sign in with an existing employee test account. Open **Visits** before checking in and verify **Submit visit with GPS** is disabled. Set a location in the emulator's Extended Controls and check in from **Attendance**.
3. In **Visits**, enter a store name and address, add an optional note, then take two photos. Confirm both previews appear. Submit and open the saved visit in **My visit history**. Verify its timestamp, GPS, and both photos.
4. Start another visit and interrupt the app's connection during upload. Reconnect, reopen **Visits**, and tap **Retry visit**. Verify the draft produces one history entry. A retry can reuse uploaded photos. If Android has cleared an unuploaded source photo from its cache, discard the unfinished draft and retake the photos.
5. Sign in with a same-company admin account and open **Visits**. Filter by the employee and the visit date in Dhaka time. Open the visit details and check the photo strip. Verify a different employee cannot see the visit in their history.

### Phase 3C-1 · Visit photo gallery

Use the existing development client with updated JavaScript and the local
`storeVisit`, `deleteVisitPreview` and `archiveVisitPreview` Functions. No new
native module is required. Test with synthetic visits and authorized accounts.

1. Submit portrait and landscape photos. Check orientation and readable details in both **My visit history** and **Company visit history**.
2. Expand one visit, scroll the strip, open a thumbnail, pinch to zoom, pan, reset to fit and swipe. Check the counter, Close and Android Back. Verify an older visit waits for **View original**.
3. Retry an interrupted upload and check one visit with one preview per new photo. Confirm the ZIP includes only numbered main photos and the manifest. Use the isolated integration suite for deletion tests.

The app derives JPEG thumbnails from the reviewed photos with Expo ImageManipulator
before upload. Both dimensions are bounded to 320 px. The encoder tries lower
quality and then 240 px if needed. The maximum is 40,000 bytes and simple scenes
can be smaller than 20 KB. The main photo still has an exclusive 500,000-byte
limit. The same callable receives both images and uses create-only writes.
Receipt recovery checks the preview before accepting a paired upload. Existing
main paths, content keys and export filenames stay unchanged.

Only the server sets the ordered `photoThumbnails` availability flags on the
visit. Each derivative lives under the existing visit directory at
`thumbs/{index}-{photoKey}.jpg`. Both reads use authenticated callable checks.
The thumbnail path also checks that the parent exists. Deleting or archiving
a parent triggers removal of its preview. Check bucket region, event delivery,
versioning, backups and soft delete before any rollout. No expiry policy for
originals is installed by this feature. The same retention review applies to
both objects. The server checks thumbnail JPEG headers, dimensions and size.
It cannot prove a client-supplied preview depicts the submitted original.

Only the expanded, server-confirmed visit requests visible previews. Tapping
or changing viewer pages requests one full photo. Simultaneous requests share
one download. The app cache holds up to 48 data URIs and 8 million characters
for five minutes per verified session, with no gallery files written to disk.
Already displayed images can remain visible until the viewer or details close.

**Capacity estimate.** At 300 employees × 10 photos per workday, 3,000 previews
add about 60–120 MB/day or 5.4–10.8 GB over 90 upload days (8.1 GB at 30 KB).
For 90 calendar days multiply the daily figure by the actual workdays.
Each preview adds one Storage write and one metadata lookup on submission,
with no separate upload callable or Firestore document write. One uncached
preview view adds a callable, three Firestore document reads, a parent existence
check and a thumbnail download. At one view per photo that is 3,000 calls,
9,000 Firestore reads and 6,000 Storage reads/day. Base64 adds about one third
to image transport. Budget separately for full-photo opens, retries and cleanup.
Deleting 3,000 paired originals typically adds 3,000 thumbnail deletes, 6,000
metadata checks and 6,000 trigger invocations including the thumbnail events.
Bucket-wide triggers also receive unrelated deletion or archive events and
immediately skip them. Actual billing depends on usage and bucket settings.

Run `npx.cmd tsc --noEmit` and `npm.cmd run test:visits` for automated checks. The visit suite uses an isolated demo project, separate emulator ports, and its own Storage scratch directory.

### Phase 3C-2 · Saved visit locations

Use the existing development client and updated local `storeVisit` callable.
When a new visit fix has been saved to the draft, the foreground app can
make one device reverse-geocoding request using just that latitude and longitude.
The device provider may use its network service. Waiting ends after two seconds
or when the app leaves the foreground. Late results are ignored. A retry with
a saved fix skips the lookup. The optional `placeName` is client-supplied
display text, limited to 160 characters in the existing visit write. GPS
and the required employee-entered store address remain separate.

On Samsung, compare a new visit in **My visit history** and **Company visit
history**. Check that an older visit without a name shows the store address.
Open **GPS Details** to compare the recorded values. **View on Map** requests
Geoapify tiles for the saved area only while the map is mounted. Pan, zoom and
recenter on the marker. Check the accuracy circle and Dhaka visit time.
**Get Directions** passes the saved destination to an external navigation
app, a maps handler or a browser. A maps handler may require tapping Directions
again. With no handler, copy the coordinates from the expanded details.
Viewing history requests no location permission and performs no geocoding.

Run `node --test tests/visit-location.test.mjs tests/recovery.test.mjs` and
the isolated visits suite above to check retries, accuracy and authorization.

## Phase 5 notices on Pixel 7

1. Open the updated app against the local Firebase emulators. As an admin, open **Notices**, enter a title and message, choose a priority, and tap **Save draft**.
2. Open the draft's details and tap **Publish notice**. Sign in as an employee from the same company. Verify the Notices tab shows an unread count, then open the notice and check its message, priority and publication time. Tap **Mark as read** and confirm the count drops and stays cleared after reload.
3. As an admin, edit and save the published text. Confirm the employee sees the update. Archive the notice and confirm it disappears from the employee board. To watch the updates live, keep an employee session open on a second emulator or device.

Run `npm.cmd run test:notices` to check the rules and real-time lifecycle in an isolated Firestore emulator.

## Phase 6 chat on Pixel 7

1. Reload the installed app against the local emulators. As an employee, open **Chat** → **New private conversation**, search for a same-company coworker by name or employee ID, and send a text. Open the same coworker again and verify the same thread appears.
2. As that coworker, open **Chat**, check the preview and unread count, then open the thread and confirm the count clears. Reply and verify delivery across both accounts. Use **Load older messages** after the first 25 messages.
3. As a company admin, create a group and add employees in **Group settings**. Promote one to **Group Admin**. As that employee, edit the description, add or remove a regular member, and remove a test message. Confirm the admin can demote the employee and archive the group. An archived group keeps its history for members. A company admin must join a group before viewing or moderating its messages.
4. Interrupt the connection during a send. Reconnect, reopen the same thread, and tap **Retry send** if confirmation is pending. Confirm the message appears once. Company admins should have no private-chat section.

Run `npm.cmd run test:chat` to exercise Auth, Firestore rules and chat transactions on separate local emulator ports.

### Chat photos, voice messages and read receipts

1. On the installed Pixel 7 build, reload from Metro. In a private chat, tap **Photo**, take or select a JPEG/PNG, open the preview, and send it. As the recipient, open the thumbnail full-screen. Verify the sender sees **Sent** change to **Read** when the recipient opens the conversation. Verify a group member can receive a photo and an authorized moderator can remove it.
2. Interrupt the connection during a photo send. Reopen the thread after reconnecting, tap **Retry send**, and check that the photo appears once.
3. Voice needs one new Android development build with `expo-audio`. The prior Pixel 7 APK has FileSystem and the microphone permission declaration but lacks the Expo Audio module. When ready to build, run `npx.cmd expo prebuild --platform android` to update the generated native project, then `npx.cmd expo run:android --device emulator-5554 --no-bundler` to install it. Use the existing emulator suite and Metro.
4. On the new build, tap **Microphone** and **Record**. Try denying and then granting permission. Check the timer, stop and preview, then send. As the recipient, play, pause, and replay the clip. Start another recording and cancel or background the app. Verify no recording continues or becomes a sendable draft. A recording stops by two minutes.

Run `npm.cmd run test:chat-media` for upload progress and retry tests and for the recording and playback controls with mocked native audio. The chat emulator suite also verifies private Storage access and Stage 2 message integrity.

### Phase 6 Stage 3 notifications on Pixel 7

Use the existing Firebase emulator data and installed Android app. Stage 3 uses JavaScript and Firestore only. If the daily launcher is already running, allow the Functions emulator to reload its chat function and the Firestore emulator to load the updated rules, then reload the app from Metro. Otherwise start `.\START-FIELDTRACK.bat dev-client` using the existing backup. The usual stop launcher makes a verified backup if a restart is needed. No new APK is required for Stage 3.

1. Keep an employee signed in on Pixel 7, on Home. From a second device/session connected to the same emulators, sign in as a same-company employee and send a private text to the first employee. Check the recipient's header **Notifications (1)** and alert banner (the count may include other unread notifications). The sender receives no alert for their own message.
2. Tap **Notifications** and confirm that the private message entry shows the sender and time. Tap **Mark as read**, confirm the count decreases, reload the app, and check the history still contains one read entry. Send another message and tap **Open chat** from history to open the conversation and mark that notification read. Chat-only unread counts and private message read receipts still follow the conversation's existing read flow.
3. As an admin, create or use a test group with the first employee as a member. Send a group message and verify the employee receives it. Send a message as the employee and verify other active members receive it, including participating admins. Check that a same-company nonmember, a nonmember admin, and an employee from another company receive no group alert. Remove the member and verify the group alerts disappear from their history and badge. Messages sent during their absence should never appear as notifications if they rejoin.
4. As an admin, save a notice draft and confirm it creates no alert. Publish it and confirm a same-company employee receives a company notice notification. A different same-company admin can receive the notice too. The author receives no alert. Edit the published notice, reload the recipient app, and check the entry remains unique. Mark it read in Notifications or the employee's notice board and verify those counts agree. Archive it and confirm it disappears from the notification history.
5. Take Pixel 7 offline, send messages from the other session, then reconnect and reopen FieldTrack. Check that each eligible message appears once. Force-stop the app and send another message. The Android tray will receive no Stage 3 alert. Reopen FieldTrack and confirm that the message appears in the in-app history. Sign out and sign in with another account to check history isolation.

Chat notifications are created for new sends after this update, including photo and voice messages. Older chat messages and their existing unread counts are preserved. Chat alerts persist their own read state. Each eligible recipient has a notification document whose ID is the message ID, written atomically with the message and its chat receipt; retries reuse the same message transaction. Server rules restrict notification access to the owning user with current membership. Notification history shows currently accessible group and private alerts and currently published notices. Existing published notices use their existing read receipts and appear immediately; archived notices and inaccessible room alerts are hidden. Chat notification documents contain sender metadata and time, and opening the conversation retrieves message content through the existing authorization rules.

Run `npx.cmd tsc --noEmit`, `npm.cmd run test:chat`, `npm.cmd run test:notices`, and `npx.cmd expo export --platform android --output-dir .tmp/phase6-stage3-android`. The two emulator suites use separate demo projects on the isolated test ports and should be run sequentially. They do not need your daily emulator data.

#### Production Android push notifications (future work)

Stage 3 displays in-app alerts from authenticated Firestore listeners. When FieldTrack is reopened, the listeners sync missed messages and notices. Android system-tray push delivery would require the following additional integration:

- Install a compatible `expo-notifications` version through `npx expo install`, configure its native plugin, and build the Android app again. Expo Go on Android cannot receive remote push on SDK 53 or later. An Android device or Google Play-enabled virtual device is required for push tests. [Expo setup](https://docs.expo.dev/push-notifications/push-notifications-setup/) and [Notifications SDK](https://docs.expo.dev/versions/latest/sdk/notifications/).
- Create notification channels for chat and notices and request `POST_NOTIFICATIONS` on Android 13 and later. Handle denied permission and disabled channels gracefully. Configure a Firebase Android application matching the Android package and supply its `google-services.json` client configuration to the build. [Android permission](https://developer.android.com/develop/ui/compose/notifications/notification-permission) and [Expo FCM credentials](https://docs.expo.dev/push-notifications/fcm-credentials/).
- Use direct FCM HTTP v1 through a trusted backend (or Expo Push Service with its FCM v1 credentials). Keep all service-account credentials in the protected server environment. Register each authenticated installation's push token, scope it to the current company and user, and handle sign-out, account changes, token refresh and invalid registrations. [FCM server environment](https://firebase.google.com/docs/cloud-messaging/server-environment) and [registration management](https://firebase.google.com/docs/cloud-messaging/manage-tokens).
- Send only after a successful message transaction or notice publication, with a durable per-event/recipient/device idempotency record. Check the recipient's current active membership and room access before sending, exclude the sender/author, and use generic notification text for lock-screen privacy. Handle retryable failures and delivery receipts. On notification tap, verify the signed-in account and source authorization before opening the destination. Reconcile the existing Firestore history on foreground delivery and launch. [Expo receiving notifications](https://docs.expo.dev/push-notifications/receiving-notifications/).
- Use user-visible notification payloads for background and terminated app delivery. Android can delay or suppress delivery under battery restrictions, offline conditions and force-stop (reopening is required after force-stop). Test foreground, background, lock screen, terminated, denied permissions, reconnect, and multi-account sign-out on actual devices. [Expo delivery behavior](https://docs.expo.dev/push-notifications/what-you-need-to-know/) and [FCM Android receiving](https://firebase.google.com/docs/cloud-messaging/android/receive-messages).
- Plan Firestore read/write costs, pagination and retention for notification history and retry records before production use. Firebase's Emulator Suite has no FCM emulator, so use a mocked sender for local tests and a separately approved staging Firebase project for real push tests. FCM itself has no charge. Deploying Firebase Cloud Functions requires the Blaze plan and can incur usage and infrastructure charges. [Local Emulator Suite supported services](https://firebase.google.com/docs/emulator-suite), [Firebase pricing](https://firebase.google.com/pricing), and [Functions deployment requirements](https://firebase.google.com/docs/functions/get-started).

The current notification feature has no new native dependency, production push credentials, paid service, or cloud deployment.

1. Sign in as an employee, turn on live sharing, and check in. Tap **Allow background sharing for this shift** and read the disclosure. Continue, select **Allow all the time** in Android location settings, and allow notifications. Confirm the FieldTrack location notification appears.
2. Press Android Home or lock the Pixel. From **Extended controls → Location**, send a fix. Leave the employee logged in and open the Firestore Emulator UI on your PC at `http://127.0.0.1:4000`. Check that `liveLocations/{employeeUid}` updates. Send another fix after five minutes. Check the time in `updatedAt`.
3. Temporarily take the Pixel offline. The last update should stop changing. Reconnect and send a fresh fix. Android may delay deliveries in Battery Saver or when the app is restricted.
4. Return to the app and stop sharing, then confirm the notification is gone and the timestamp stops changing. You can also revoke the Android background location permission and reopen FieldTrack to verify the service stops. Check out and confirm the live location document disappears. After that, you can sign in as an admin on the same Pixel and open **Live Tracking**.

Android can terminate the process, delay updates, or suspend GPS. A force-stop ends tracking. Reopen FieldTrack, verify the shift and notification, and enable sharing again if needed. Offline fixes are discarded. The task rechecks remote shift changes on the next location callback with a connection. For this local debug build, keep Metro reachable from the emulator.

## Tests

```powershell
npx tsc --noEmit
npx expo install --check
npm --prefix functions test
npm run test:rules
npm run test:accounts
npx expo export --platform android
```

The tests use the emulator project `demo-fieldtrack` where appropriate and never write to production. They cover profile access, role/company isolation, blocked client writes, Storage denial, employee validation, duplicate email handling, temporary-password sign-in, rollback, and callable authorization.

## Troubleshooting

If the app says the function is missing, confirm the emulator terminal loaded `manageEmployee`, that `start-expo-emulator.bat` is running with mode `emulator`, and that the device can reach port `5001`. If the app shows the production function 404, it was started without emulator mode; stop Expo and use the emulator script. If Firestore says permission denied, seed the admin profile in the emulator and sign in with the printed local credentials. Local users are separate from live Authentication users.
