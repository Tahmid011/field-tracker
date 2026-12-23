# Admin Live Tracking on Samsung

## Phase 3A-2 · Small work zones

Check the [geofence margin and migration rules](GEOFENCING.md) before testing.
With updated local rules, Functions and JavaScript, test a 50 m circle and a
narrow polygon. A precise report with 10 m accuracy needs over 25.08 m of
clearance. The map circle shows the reported 10 m. Verify GPS Unknown near
edges, then check two reliable outside reports about five minutes apart
before expecting an alert. An uncertain fix suspends sending and reminders.
Check that a reliable return closes the same incident. The first updated
report can temporarily replace an older confirmation with Pending Exit.

## Phase 3A-1 · Live GPS precision

Sharing requires a new explicit choice for this shift. Old background consent
cannot restart a higher-precision task. Turn sharing on from Home or the profile
settings, review the prompt and choose **Share this shift**. Background sharing
still requires separate approval, location access and the Android notification.
The active shift, company and consent must match before a fix can be sent.

With Precise access the existing foreground and background subscriptions request
High accuracy every 300,000 ms. Approximate or unclassified access uses Balanced.
High accuracy can use more battery, especially indoors. No extra location request
is made by the map. The latest report stores up to six decimal places, the
device's original accuracy estimate in meters, the fix timestamp and a
permissionAccuracy label. The label describes permission, not a measurement.
The local Firestore rules must accept this optional field before testing writes.

1. Use a test employee. Verify that cancelling the new sharing prompt leaves
   sharing off, even if permissions were already granted.
2. Check in and enable foreground sharing with Precise access. Open the employee
   from admin **Live Tracking**. Compare report time, GPS fix time, age, accuracy
   and coordinates. In **View on Map**, try **Fit accuracy circle**. The circle
   shows reported uncertainty in meters and is separate from work zones.
3. Repeat with Approximate access where permitted. Check the accuracy warning
   and permission label. A precise permission grant cannot guarantee a good fix.
4. Allow background sharing, verify the persistent notification and check for
   roughly five-minute reports with the screen off. Android can delay delivery.
   Compare battery use over similar shifts in the same signal conditions.
5. Verify stale labeling after eight minutes without a fresh fix, and confirm
   Stop Sharing and checkout remove the marker and circle. Legacy reports may
   have rounded accuracy or lack the original fix timestamp.

## Phase 2C-2 · Admin monitoring and Zone Alerts

Use the installed Samsung development client and existing USB Metro. Reload
JavaScript, confirm **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1**,
and sign in as a test admin. Keep the Firebase suite running. No APK install,
backend restart or deployment is part of this check. Use read-only inspection
on existing data. Reserve simulated writes and lifecycle tests for an isolated
demo project with synthetic accounts and no production connections.

1. In **Live Tracking**, swipe the summary cards. Check that the six counts add
   up to **All Employees**. Select Outside Zone, search an ID and switch between
   list and map. All Employees clears both filters and search.
2. Check green Inside, red Outside, orange Pending Exit, amber GPS Unknown,
   blue Unassigned and gray Not Tracking. GPS Live/Stale/Offline is independent.
   Red dots are larger. A mixed group shows the outside count, anchors its
   label on a confirmed outside employee and lists outside employees first.
   Check names, pan, zoom, Fit all and overlapping coordinates.
3. Tap a row or marker, verify the attendance and GPS details, and preview
   assigned zones. **View on Map** focuses the employee with active boundaries.
   Use **Fit employee and zones** to include distant boundaries. **Employee
   Details** opens the matching employee in management.
4. In **Zone Alerts**, check Active, Returned, Monitoring ended and Historical.
   Check Next and Previous with more than 20 records. If the last active
   page empties, the preceding page should appear. Times use Asia/Dhaka.
   An unresolved incident with expired GPS stays open and suspended. It leaves
   the red count at expiry without another snapshot. A historical map action
   always uses the latest eligible point.
5. In isolated testing, keep the admin foregrounded on another tab during a
   new confirmed exit. Verify one banner, tap View, then reconnect. Pending
   exits and stale points must stay silent. Verify that stopping sharing
   removes the marker and closes monitoring without recording a return.
   Check that an employee sign-in has no admin monitoring or alert UI.
6. Open New zone, verify the 500 m default and try a 150 m radius or a narrow
   polygon. Verify the accuracy warning, then cancel without saving.

See [GEOFENCING.md](GEOFENCING.md) for query costs, freshness, foreground-only
delivery, the history index and isolated test commands.

## Phase 2B-2 · Employee work zone assignment

Use the existing Samsung MapLibre development client. Keep the Firebase suite running. Confirm the local Firestore rules have reloaded and the Functions terminal lists `manageZoneAssignments`, `refreshAssignedZone` and `cleanupZoneAssignments`. If any are absent, check local function discovery and rule compilation errors before testing. Reload JS from USB Metro. Verify **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1** before signing in. No APK change or production deployment is needed for local testing.

### Samsung checks

Use dedicated test accounts and disposable test zones. Leave existing customer and employee data alone.

1. Open **Admin → Employee details → Assigned Zones → Assign Zone**. Search by name, preview a circle and a polygon, select both and try closing. Confirm that discarding leaves assignments unchanged. Repeat and choose **Save changes**.
2. Open **Live Tracking → Map View → Zones**. Check the counts. Choose a zone and **Assigned employees**. Search by name or employee ID. Choose **All employees**, add a second test employee and save. Reopen Employee details to check that both screens agree.
3. As the employee, choose **Home → My Work Zones**. Check the work-hour monitoring explanation and **View boundary**. The screen is read-only. Check that another employee sees only their own active zones. Verify the empty state on an unassigned account.
4. Edit a test boundary as admin and verify the employee preview updates after the local trigger runs. Deactivate and reactivate the zone. It should disappear and return without reassignment. Verify deletion remains blocked while any assignment exists.
5. Remove the test assignments in either editor, confirming each removal and saving. Check that the employee view empties and that deletion is available only after the last link is removed.

### Data, lifecycle and costs

All paths below are relative to `companies/{companyId}`.

| Path | Purpose |
| --- | --- |
| `zones/{zoneId}` | Sole geometry record. Only admins can browse, create, edit or delete. Active employees can fetch a specific active zone with their own matching assignment. |
| `zoneAssignments/{employeeUid}~{zoneId}` | Canonical membership with company ID, employee UID, zone ID, assigning admin UID, server `assignedAt` and `updatedAt`. Employee UIDs follow FieldTrack's alphanumeric, underscore and hyphen convention. |
| `zoneAssignmentStats/{zoneId}` | Admin-only derived count, present while at least one link exists. Firestore rules block zone deletion while this document exists. |
| `zoneSignals/{zoneId}` | Shared active flag and update timestamp for assigned employees. No names, geometry, counts or other employees' identities. |

Clients cannot write links, counts or signals. The callable verifies the caller's Auth status, session and admin membership, validates each addition against the current company, active employee and active zone, then commits only changes. Up to 200 changes can be saved per transaction. Larger rosters can be edited in batches. A duplicate add or stale removal aborts the transaction. Removal compares the assignment timestamp so it cannot remove a newer reassignment. Independent edits can merge. Zone geometry keeps its existing version check.

Disabled employees and inactive zones retain paused links. Counts include these links. Re-enabling access after a valid sign-in or reactivating a zone restores eligibility. Removing or transferring the Firestore employee profile, or changing its role, triggers paged cleanup. The profile is the membership authority. An out-of-band Auth-only deletion must also retire the matching Firestore profile. Until cleanup finishes, deletion stays blocked. Do not manually edit derived records. There is no automatic boundary evaluation, GPS change or notification.

Employee details query one employee's links and the assigned subset in batches of up to 30. **Assign Zone** opens the company catalog, shared while employee details stay expanded. The map uses its existing employee roster. Zone counts load with the zone list or selected details, and a zone's links load when its employee picker opens. Assignment queries use the default single-field indexes on `employeeUid` and `zoneId`. Preview and signal queries use document IDs. No new composite index is required.

**My Work Zones** subscribes only while visible and foregrounded. It watches the employee's links, groups assigned status records by up to eight IDs per query and fetches each active boundary with an authorized server read. It reuses unchanged geometry in memory until the view closes or backgrounds. Revocation can require a fresh membership query. Rules may read membership and link documents. Zone edits refresh one shared signal through a trigger, without copying geometry to employees. Changes are asynchronous. Each save reads the caller, affected links, applicable employee and zone records and counts. It writes each changed link, one count per affected zone and a signal on first assignment or last removal. The user-profile trigger skips ordinary updates. Firestore transactions may retry.

The isolated tests below call the backend handlers against a private temporary Firestore instance, use simulated Auth identities and invoke the event handlers directly. Local Functions event delivery, device UI and real Auth still need the Samsung checks.

## Phase 2B-1 · Polygon work zones

Use the existing Samsung development client and USB Metro session. Reload JS and confirm **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1**. Leave the running Firebase suite and existing records intact. The local Firestore rules must include polygon support for saves to succeed.

1. Open **Live Tracking → Map View → New zone** as a test admin. **Circular Zone** remains the default. Choose **Custom Area (Polygon)**.
2. Tap empty map locations in boundary order. The final edge closes automatically. Use **Pan only** to explore without changing the draft, then **Draw** to resume. Check that tapping an employee opens their details without adding a point.
3. Try a crossing outline and a straight line. **Finish drawing** should reject both. Try **Undo** and cancel **Clear** before testing confirmed clearing. To replace a point, tap its number or scroll to the corresponding **Move** button, then tap the new location.
4. Finish a simple boundary with 3–100 distinct points. Review the approximate area, use **Fit preview**, enter a unique test name, choose the status, then **Save zone** and confirm. The dashed orange draft stays local until this step. Switching away from Map View discards unsaved drafts.
5. Reopen **Zones** and select your test record. Check the orange selection, then **Edit zone → Edit boundary**. Move a point, finish, change status and save again. Verify the inactive gray or active blue outline after reloading. Confirm that existing circles still display. Delete only your own test zone after checking cancellation.

### Storage and production limits

Both shapes use the existing company zone listener and version-checked transactions. Circles keep the original untyped center and radius fields. Polygons use `type: "polygon"` and `points`, an ordered list of Firestore GeoPoints without a repeated closing vertex. Saved types cannot be switched. The client builds the GeoJSON ring and estimates area locally on a spherical Earth. Areas are approximate, especially for large boundaries.

Rules enforce the active company admin role, allowed fields, timestamps, creator, type, 3–100 GeoPoints and exact point uniqueness. The app checks the map latitude range (±85°), date-line continuity, zero area, crossings, touching and overlapping edges on input and reload. A modified client could bypass those geometry checks. **Before production use**, validate polygon geometry in a trusted server write path, restrict direct polygon writes accordingly and validate any already stored boundaries. No server function or production rule change was deployed. The local test commands below cover both shapes.

## Phase 2A · Company zones

Use the installed Phase 1 MapLibre development client. No APK rebuild or reinstall is required. Keep the current Geoapify configuration, Firebase suite and USB reverse mappings. Reload JS from your existing USB Metro session, or use the Terminal 2 command under **Manual USB test** if Metro is absent. Confirm **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1** before signing in. If the local Firestore emulator has not loaded the updated `firestore.rules`, zone access can be denied. Leave the suite running and do not switch to production.

1. With a test admin, open **Live Tracking → Map View**. Choose **New zone**. Even with no employee points, you can pan and zoom to the desired area.
2. Press and hold to set the center, or position the crosshair and choose **Use map center**. A dashed orange circle previews the area. Press and hold elsewhere to move it.
3. Enter a single-line name of up to 80 characters and a whole radius of 1–100,000 meters (default 500). Centers are limited to ±85° latitude and ±180° longitude. Choose **Active** or **Inactive** and **Fit preview**. Verify that a blank name and zero radius are rejected. Confirm **Create zone** using a unique test name.
4. Switch to List View and back. Open **Zones** and select the saved zone to focus the map. Blue indicates active, gray inactive and orange the selected zone. Check that employee details and filters still work. Use **Edit zone** below the map to change the center, radius and status. Cancel the confirmation first, then confirm and reload to verify persistence.
5. Choose **Delete zone** on your own test zone. Check cancellation first. Confirm the deletion and verify it disappears. Leave all existing records alone.

Only active company admins can manage the company zone collection. Phase 2B-2 adds individual reads of assigned active zones. The app uses one company zone listener in Map View and requires server confirmation to save. A concurrent edit or deletion makes the old version ineligible for changes. Reopen the latest version.

### Local zone tests

From the project root, use a separate PowerShell session. The rules suite starts its own temporary Firestore process on an unused loopback port with an isolated demo project. It uses the locally cached Firestore emulator JAR. Set `FIELDTRACK_FIRESTORE_JAR` only if that JAR is in a different location.

```powershell
$env:JAVA_HOME = 'D:\SOFTWERE'
npx.cmd tsc --noEmit
node --test --test-concurrency=2 tests/zones.test.mjs tests/tracking-map.test.mjs tests/auth-session.test.mjs tests/foreground-tracking.test.mjs tests/background-tracking.test.mjs tests/attendance-location.test.mjs
node --test tests/zones.rules.mjs
```

## Set up Geoapify Free

1. Create a FieldTrack project in [Geoapify MyProjects](https://myprojects.geoapify.com/) on the Free plan. Use a dedicated client key and monitor the project's daily credits. Check [pricing and limits](https://www.geoapify.com/pricing/) before wider use. Panning, zooming and new viewports can increase usage even with one admin. No Google Maps or Mapbox account is needed.
2. In the app root, add the following line to the ignored `.env.local` and put your key after the equals sign. Leave `.env` and Firebase settings intact.

   ```dotenv
   EXPO_PUBLIC_GEOAPIFY_API_KEY=
   ```

3. Start or restart only the USB Metro process and reload the development client. Expo embeds public variables in JS. **Anyone with the bundle can extract the key.** Keep it out of Git, shared logs, screenshots and tickets. Rotate it in MyProjects if misused. Changing the key requires a JS reload or a new release bundle. A native rebuild is needed for the first migration to MapLibre.

Without a key, Map View explains the missing configuration. A client without native MapLibre asks for an update. List View remains available in both cases. For map load failures check the key, quota and phone internet access, then use **Retry map**. Partial tile failures can leave gaps. A GPS report is independent of basemap availability.

## Data and rendering

List View opens by default. Both tabs use the same authorized employee and latest-location snapshots. Counts cover the roster. Search by name or ID, status filters and **Fit all locations** use matching employees. A confirmed active employee with an unexpired valid report younger than eight minutes can be Live. Marker colors reflect geofence status. While reconnecting, previously confirmed points become Stale and missing points are Unknown. Admin access may need reverification. Offline employees and stopped sessions have no marker. Opening Map View requests no new fixes.

The [Geoapify vector style](https://www.geoapify.com/tutorial/maplibre-react-native-geoapify-map-tiles/) is `https://maps.geoapify.com/v1/styles/osm-bright/style.json?apiKey=…`. The provider receives viewport tile requests, which can reveal the area viewed. Names, employee IDs and GPS reports are handled locally for overlays. Only the explicit external Maps action sends the chosen point to another app. No geocoding, routing, history or per-employee provider requests are used.

MapLibre mounts only in Map View with a key, native support and matching points. A single GeoJSON source draws all dots natively. Visible names are grouped by screen space after camera movement. Each group sits at a real fix and shows one name plus a count. Zoom in or tap a group to find all members, including identical coordinates. Updates leave the camera alone unless the filter or search changes. Keep the Geoapify, OpenMapTiles and OpenStreetMap attribution visible. Use only normal SDK caching subject to [Geoapify terms](https://www.geoapify.com/terms-and-conditions/). No offline packs, bulk tile downloads or additional cache are configured.

## Android development build

This checkout uses Expo SDK 58, React Native 0.88.1 with the New Architecture and `@maplibre/maplibre-react-native` 11.5.2. The [Expo plugin](https://maplibre.org/maplibre-react-native/docs/setup/expo/) is in `app.json`. Use a development client with native autolinking. Expo Go and the old Samsung client lack this integration.

To reproduce from this checkout, use a fresh PowerShell terminal in the project root. Keep the named Pixel and Samsung backups in `.tmp\arm8f`. Gradle replaces its default debug output. Save any other unique APK there under a separate name first. Gradle may need Maven network access.

Keep both init scripts in the order shown. The existing local script shortens CMake staging for the app and Expo Modules Core. MapLibre's longer generated filenames still exceeded the Windows limit under `.tmp\a8f` in this checkout. The second script overrides only the app's staging directory with a project-specific folder under `%TEMP%`. Expo Modules Core keeps `.tmp\e8f`. Neither script requires registry changes.

```powershell
if (!(Test-Path .tmp/arm8f/short-path.gradle)) { throw 'Missing local ARM64 short-path script' }
$env:JAVA_HOME = 'D:\SOFTWERE'
$env:ANDROID_HOME = 'C:\Users\User\AppData\Local\Android\Sdk'
$env:Path = 'D:\SOFTWERE\bin;' + $env:Path
$env:NODE_ENV = 'development'
$env:EXPO_NO_DOTENV = '1'
$env:GRADLE_USER_HOME = 'C:\Users\User\.gradle'
$env:JAVA_TOOL_OPTIONS = '-XX:ActiveProcessorCount=2'
$env:EXPO_PUBLIC_FIREBASE_MODE = 'usb'
$env:EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'fieldtrack-mostafa'
Push-Location android
try {
  .\gradlew.bat :app:assembleDebug -PreactNativeArchitectures=arm64-v8a '-Pkotlin.compiler.execution.strategy=in-process' -I ..\.tmp\arm8f\short-path.gradle -I ..\scripts\maplibre-staging.gradle --no-daemon --offline --max-workers=1 --no-parallel --console=plain
  if ($LASTEXITCODE) { throw 'ARM64 build failed' }
} finally { Pop-Location }
$apk = '.tmp\arm8f\FieldTrack-MapLibre-arm64-v8a-debug.apk'
if (Test-Path $apk) { throw 'Choose a new APK name to preserve the prior build' }
Copy-Item android/app/build/outputs/apk/debug/app-debug.apk $apk -ErrorAction Stop
$tools = Join-Path $env:ANDROID_HOME 'build-tools\37.0.0'
& "$tools\aapt.exe" dump badging $apk | Select-String '^(package:|native-code:|application-debuggable)'
& "$tools\apksigner.bat" verify --verbose --print-certs $apk
```

This uses the populated Gradle cache. If dependencies are missing, omit `--offline` for the first download. A build with two workers alongside Metro timed out starting a Java worker on this machine. Run the build on its own with one worker.

Wait for **BUILD SUCCESSFUL**, package `com.example.fieldtrack`, ABI `arm64-v8a` and successful signature verification. Close this build terminal to discard the Java options and ensure `EXPO_NO_DOTENV` does not suppress the Metro key. No prebuild, clean or installation is part of this command.

## Manual USB test

The Phase 1 build passed `:app:assembleDebug`. The saved MapLibre APK verified with APK Signature Scheme v2, package `com.example.fieldtrack`, 19 ARM64 libraries and SHA-256 `6bcb6345a48d783ec44b8c1841238fccfed03d2da900ff4357ee1791bbd16f26`. MapLibre, image manipulation, image picker, audio, location, task manager, file system and the development launcher/menu were present. This checksum applies only to that build. Physical rendering and Geoapify tile access still require the manual test below.

Only proceed when ready to update the Samsung yourself. Use a working, already running local Firebase suite and existing synthetic test accounts. Leave Firebase, emulator data and Pixel alone. Never uninstall or clear data to work around a signature error.

**Terminal 1**, from the same project root, after verifying the new APK.

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$serial = Read-Host 'Enter the Samsung serial from adb devices'
& $adb devices -l
& $adb -s $serial shell getprop ro.product.cpu.abilist
```

Confirm this serial is authorized and lists arm64-v8a. The following manual update uses `-r` to retain app data. Stop on any failure.

```powershell
& $adb -s $serial install -r .tmp\arm8f\FieldTrack-MapLibre-arm64-v8a-debug.apk
if ($LASTEXITCODE) { throw 'Samsung update failed' }
foreach ($port in 9099,8080,5001,9199,8092) {
  & $adb -s $serial reverse "tcp:$port" "tcp:$port"
  if ($LASTEXITCODE) { throw "Reverse failed on $port" }
}
```

**Terminal 2**, from the project root, start only USB Metro. Keep the phone online for Geoapify tiles.

```powershell
$env:EXPO_PUBLIC_FIREBASE_MODE = 'usb'
$env:EXPO_PUBLIC_FIREBASE_PROJECT_ID = 'fieldtrack-mostafa'
npx.cmd expo start --dev-client --localhost --port 8092
```

Return to **Terminal 1** when Metro is ready.

```powershell
& $adb -s $serial shell am start -W -a android.intent.action.VIEW -d 'exp+fieldtrack://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8092' com.example.fieldtrack
```

- Confirm **Firebase usb**, **fieldtrack-mostafa** and **127.0.0.1** before signing in. Stop if production appears.
- Use an authorized test admin. Open Live Tracking and check List View first. Compare Map View counts and positions using existing test reports. Search by ID, toggle Live/Stale/Offline, pan and zoom, then refit. Check that an employee account cannot open Live Tracking.
- Tap names and overlapping groups. Verify the ID, timestamp, accuracy and coordinates. Only the explicit Maps button should leave the app. With no available points, expect a count or empty state.
- If an existing report ages past eight minutes without a new fix, verify Stale text and loss of any current exit confirmation, then removal at expiry. Disconnect and reconnect the Samsung USB connection, restore its reverse mappings and confirm that Live requires fresh server confirmation. Admin reauthorization may be required.
- Verify attribution links, readable names after zooming, and that new GPS reports leave the chosen viewport in place. Stop only the USB Metro process you started when finished.

## Local checks

Run these from the project root with normal dotenv loading. They do not start or reset Firebase.

```powershell
npx.cmd tsc --noEmit
node --test tests/tracking-map.test.mjs
node --test --test-concurrency=2 tests/foreground-tracking.test.mjs tests/background-tracking.test.mjs tests/attendance-location.test.mjs tests/recovery.test.mjs tests/release.test.cjs
$env:EXPO_PUBLIC_FIREBASE_MODE='usb'
$env:EXPO_PUBLIC_FIREBASE_PROJECT_ID='fieldtrack-mostafa'
npx.cmd expo export --platform android --dev --no-bytecode --max-workers 2 --output-dir .tmp/maplibre-android-export
```

The map tests exercise the data model, load states and grouping with 1,000 employees. They cannot establish on-device frame rates, gesture handling, label placement or successful tile delivery. Verify these with an authorized Samsung test session.
