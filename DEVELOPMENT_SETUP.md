# Free local development with Firebase Emulator Suite

The app supports these Firebase client modes.

- `production` (the default): the existing Firebase project and deployed callable URL.
- `development`: emulator-backed development mode. It uses the same local endpoints as emulator mode and is safe for day-to-day app work.
- `usb`: all four Firebase services use `127.0.0.1` on Android and reach Windows through ADB reverse. `start-expo-usb.bat` selects this mode using the existing Firebase values from `.env`.
- `emulator`: explicit emulator/CI mode. Auth, Firestore, Functions, and Storage are redirected to local ports. The local app still uses the Firebase project ID `fieldtrack-mostafa` as an emulator namespace; emulator traffic does not reach the live project.

The client has no Admin SDK, service-account key, or role-granting capability. The Functions emulator runs the existing trusted `manageEmployee` backend locally. The production function remains configured for `us-central1` and is not deployed by these instructions.

## One-time setup on Windows

Install Node 22, Java 21+, and the Firebase CLI if needed:

```powershell
npm install
npm --prefix functions install
npm install -g firebase-tools
```

Keep your existing `.env` with the production public Firebase values. Copy `.env.emulator.example` only as a reference; do not commit `.env`. Emulator mode is selected by the start script, so production values remain available for normal Expo runs.

## Start local Firebase

Open a terminal in the repository and run:

```powershell
.\start-emulators.bat
```

The emulator terminal prints the Emulator UI URL. The services use Auth `9099`, Firestore `8080`, Functions `5001`, and Storage `9199`. Use `fieldtrack-mostafa` for both the emulator suite and the app so they share the same local project.

In a second terminal, seed local accounts:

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

To stop, press Ctrl+C in the Firebase terminal and wait for the export to finish. The launcher saves local data under `.firebase/emulator-data` and imports it on the next start. You can also pass the path of a verified recovery export to `start-emulators.bat` as its first argument.

If Firebase CLI reports a Windows rename error while exporting, check the `firebase-export-*` directory named in the error. If it contains `firebase-export-metadata.json` and the service directories listed in that metadata, copy it into `.firebase` and pass the copied path to the launcher.

## Physical Android phone on Windows USB

Keep the existing `.env`. Enable USB debugging, authorize the Windows PC on the phone, and stop any previous Expo session.

1. In terminal 1, start Firebase and wait for all four emulators and `manageEmployee` to load.

   ```powershell
   .\start-emulators.bat
   ```

2. In terminal 2, seed the local admin if needed, check that ADB shows the phone as `device`, then forward the four ports.

   ```powershell
   .\seed-emulator.bat
   adb devices
   adb reverse tcp:9099 tcp:9099
   adb reverse tcp:8080 tcp:8080
   adb reverse tcp:5001 tcp:5001
   adb reverse tcp:9199 tcp:9199
   adb reverse --list
   ```

   With multiple devices attached, use `adb -s SERIAL reverse ...` with the phone's serial from `adb devices`.

3. In terminal 3, start Expo and scan its QR code in Expo Go. Expo uses the tunnel for Metro while Firebase uses USB.

   ```powershell
   .\start-expo-usb.bat
   ```

4. Check that the sign-in screen shows `Firebase usb`, `fieldtrack-mostafa`, and `127.0.0.1`. Sign in as `admin.local@fieldtrack.local` using the seed output. Open **Employee management**, create an employee with a unique test email, and confirm the employee appears in the list while the admin remains signed in. Sign out and test the new employee's temporary password. Confirm the employee cannot open **Employee management**. Check the Firebase Emulator UI for the new Auth user and matching Firestore profile.

5. To check Storage connectivity, open `http://127.0.0.1:9199/` on the phone. An HTTP response confirms the port is reachable. The Storage rules test is listed below.

Run the ADB reverse commands again after reconnecting if the mappings are missing. You can switch back to Wi-Fi by stopping Expo and using the Wi-Fi launcher below.

## Physical Android phone on Windows Wi-Fi

1. Connect Windows and Android to the same trusted Wi-Fi. Use a Private network profile on Windows. Guest Wi-Fi can block traffic between devices.
2. Run `ipconfig` and check the **Wi-Fi** IPv4 and subnet. The current machine was observed at `192.168.0.150` on `192.168.0.0/24`.
3. If Windows Firewall blocks access, open PowerShell **as Administrator** and run the following. Substitute the current address/subnet if they change. To limit the exception to one phone, use the phone's Wi-Fi IPv4 as `-RemoteAddress`.

   ```powershell
   Get-NetConnectionProfile -InterfaceAlias 'Wi-Fi'
   New-NetFirewallRule -DisplayName 'FieldTrack Firebase LAN' -Direction Inbound -Action Allow -Protocol TCP -InterfaceAlias 'Wi-Fi' -Profile Private -LocalAddress '192.168.0.150' -RemoteAddress '192.168.0.0/24' -LocalPort 9099,8080,5001,9199
   ```

   The emulator listeners accept IPv4 connections on all interfaces so both the phone and local seed script can connect. Keep Windows Firewall enabled and check for existing broader inbound allow rules. Avoid Public-profile exceptions, router port forwarding and public tunnels for these ports. Remove the exception when finished with `Remove-NetFirewallRule -DisplayName 'FieldTrack Firebase LAN'`.

4. Stop prior Expo and Firebase sessions with **Ctrl+C** in their terminals. Run `.\start-emulators.bat` in terminal 1 and wait for all four emulators and the `manageEmployee` function to start. Run `.\seed-emulator.bat` in terminal 2 for a fresh local dataset and save the printed local login privately.
5. In terminal 3 run `.\start-expo-emulator.bat`. It detects the Windows `Wi-Fi` IPv4 address. If the adapter has a different name, set `$env:FIELDTRACK_EMULATOR_HOST = '192.168.0.150'` first, substituting your current address. The launcher sets emulator mode and runs `npx expo start --go --tunnel --clear`.
6. Scan the new QR code from Expo Go. Check the sign-in screen for the emulator mode and expected Wi-Fi IP. Sign in as the local admin, open **Employee management**, and add a test employee. Sign out and sign in with the new employee's temporary password.
7. Storage listens on port 9199 for emulator testing. Verify reachability in the phone browser with `http://192.168.0.150:9199/`. Any HTTP response shows the connection reached the listener. A timeout indicates a connectivity problem. Repeat with ports 9099, 8080 and 5001 if needed.

Expo tunnels the Metro development server. Firebase requests travel directly over Wi-Fi. If Expo Go stays on its own loader, check the Expo terminal for an Android bundle request or error. On Windows, check Metro at `http://127.0.0.1:8081/status` or use the port printed by Expo. If Metro works locally but never sees the phone request, troubleshoot the Expo tunnel and Expo Go connection. If the FieldTrack sign-in screen opens, its diagnostics identify the Firebase host and any Auth or Firestore verification failures.

Boot the Pixel 7 virtual device in Android Studio. With Expo stopped, run `.\start-emulators.bat` in terminal 1 and wait for `Loaded functions definitions from source: manageEmployee` and the emulator readiness table. In terminal 2 run `.\start-expo-emulator.bat android-studio`. It opens Expo Go through local Metro and sends all four Firebase services to `10.0.2.2`. Sign in with the existing local admin account. Run the seed script only for a fresh local dataset.

From Windows, you can check callable registration without modifying accounts:

```powershell
node -e "fetch('http://127.0.0.1:5001/fieldtrack-mostafa/us-central1/manageEmployee',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:{}})}).then(async r=>console.log(r.status,await r.text()))"
```

HTTP 401 with `UNAUTHENTICATED` confirms the callable is registered. HTTP 404 means the route is missing. Check the Functions startup log for discovery errors. The Windows launcher gives discovery up to 90 seconds. A connection error means the listener is unreachable.

## Phase 2 attendance on Android Studio

1. Start Firebase with `.\start-emulators.bat` and wait for `manageEmployee` and `recordAttendance` to load. Use a verified export as the first argument if you are restoring local accounts. Start the Pixel 7 app with `.\start-expo-emulator.bat android-studio` in a second terminal.
2. Sign in with an existing local **employee**. Open **Attendance**. In the virtual device, open **Extended controls → Location → Single points**, select a point, and click **Set location**. [Android Emulator location controls](https://developer.android.com/studio/run/emulator-extended-controls)
3. Tap **Check in**, grant location while using the app, and confirm the shift opens. Relaunch the app and confirm the shift persists. Tap **Check out** and confirm the completed shift shows its times and worked duration. Check-in stays disabled for that attendance day.
4. Sign in as a local **admin**. Open **Attendance**, apply the check-in date as `YYYY-MM-DD`, and filter using the employee's name, email, or employee ID. Employees without a shift show **No check-in recorded**. Verify that the **Admin** tab still lists employees and offers **Add Employee**.
5. With a local employee who hasn't checked in today, deny the permission or switch off Android location services and try again. Verify the app explains the failure and keeps attendance unchanged. Disconnect the emulator from the host or stop the Functions emulator to exercise the connection error. Reconnect and refresh before retrying. If simulated fixes don't arrive, follow [Expo's Android Emulator location setup](https://docs.expo.dev/versions/v58.0.0/sdk/location/#enable-emulator-location).

One shift is allowed per employee per Bangladesh calendar day. Overnight shifts are listed on the check-in date and must be closed before another shift opens. Employees see up to 31 recent shifts. The function owns attendance timestamps and validates membership and coordinates. GPS is reported by the device and cannot establish physical presence by itself.

Run `npx.cmd tsc --noEmit` and `npm.cmd --prefix functions test` from PowerShell. With the development emulators stopped, set `$env:FUNCTIONS_DISCOVERY_TIMEOUT = '90'` and run `npm.cmd run test:accounts` and `npm.cmd run test:rules`. These commands use the separate `demo-fieldtrack` project.

Before a production rollout, apply the Firestore rules and indexes in the target project, verify that the attendance history index and the `attendanceLocations.expiresAt` TTL policy are active, and smoke-test company isolation with separate staging accounts. The TTL policy schedules each GPS document for deletion 30 days after capture. Attendance timestamps and durations use a separate collection. Local testing writes the expiry field and does not verify production TTL deletion. [Firestore TTL behavior](https://firebase.google.com/docs/firestore/ttl)

## Pixel 7 foreground live tracking

Use the local emulator suite with the current Firestore rules and Functions source. Open Android Studio's Pixel 7 virtual device and run `start-expo-emulator.bat android-studio` from PowerShell. Allow Expo Go local-network access if Android prompts for it.

1. Sign in as a test employee. Tap **Allow live sharing for this shift**, then **Check in** on Attendance and grant location permission. In the emulator's extended controls, select **Location** and send a GPS fix.
2. Keep the employee app open and sign in as a same-company admin on a second device or app session connected to the same emulators. Open **Live Tracking** and check the employee name, ID, rounded coordinates, and update time. Send another fix after about 35 seconds to verify the update.
3. Background the employee app or tap **Stop live sharing**. Updates stop and the last point becomes **Stale** after two minutes. Return to the app to resume an opted-in shift, or use the sharing button again after stopping it. Turn off Android location services to verify the employee sees a settings message.
4. Check out and confirm the live point disappears. For another active shift, sign out and verify that its last update time stops changing.

Live sharing uses `watchPositionAsync` while the app is in the foreground. It overwrites one rounded point per employee. Checkout removes that point. After an interrupted shift, the admin screen hides the point at its 24-hour expiry. Physical deletion of expired points requires an active Firestore TTL policy and is asynchronous.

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

1. Sign in as an employee, turn on live sharing, and check in. Tap **Allow background sharing for this shift** and read the disclosure. Continue, select **Allow all the time** in Android location settings, and allow notifications. Confirm the FieldTrack location notification appears.
2. Press Android Home or lock the Pixel. From **Extended controls → Location**, send a fix. Leave the employee logged in and open the Firestore Emulator UI on your PC at `http://127.0.0.1:4000`. Check that `liveLocations/{employeeUid}` updates. Send another fix after at least 60 seconds. Check the time in `updatedAt`.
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
