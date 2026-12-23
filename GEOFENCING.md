# FieldTrack geofencing

## Phase 3A-2 · Dynamic GPS uncertainty

The publisher includes `coordinateDecimals: 6` alongside `permissionAccuracy` in
the existing live location write. Rules require the integer 6 and a valid
permission label, sharing ID and fix time when the field is present. Existing
clients can omit the new field. No backfill, new listener, polling or additional
write is needed. Load matching rules and Functions before the updated client.
Keep the Phase 3A-1 consent and five-minute tracking settings.

The backend computes clearance from each assigned active boundary in meters.
For a precise six-decimal fix the margin is **device accuracy + 0.08 m + 15 m**.
The grid allowance rounds up half the diagonal of a 0.000001° cell at the
equator (about 0.079 m). The existing 15 m drift allowance covers some
short-term GPS movement and noise. This is a conservative decision heuristic,
not a guaranteed error bound. The map circle still shows device accuracy alone.

| Report | Margin | Result at the center of a 50 m circle |
| --- | ---: | --- |
| Precise, 6 decimals, 5 m accuracy | 20.08 m | INSIDE |
| Precise, 6 decimals, 10 m accuracy | 25.08 m | INSIDE |
| Precise, 6 decimals, 40 m accuracy | 55.08 m | UNKNOWN |
| Legacy, 80 m stored accuracy | 175 m | UNKNOWN |

The entire uncertainty disk must fit strictly inside one zone to confirm entry.
It must clear every active zone to qualify for exit. Touching the boundary
counts as uncertain. With 5 m accuracy a position 75 m from a 50 m circle's
center qualifies for pending exit. A position 70 m away stays UNKNOWN.
The editor warns for radii up to 215.08 m or estimated polygon widths up to
430.16 m, based on the worst accepted precise reading. The warning is advisory.

### Migration and alerts

* The evaluation writes `precisionMode` on the existing state. Only `precise6`
  uses the smaller allowance. Untagged three-decimal reports (`legacy`) and
  Phase 3A-1 precise reports without a declared grid (`unmarked`) retain
  `max(80, accuracy) + 80 + 15`. Trailing zeros and decimal digit counts
  never select a model. Reports without session evidence remain ineligible.
* Explicit approximate or unknown access, unsupported precision metadata,
  missing, nonpositive or nonfinite accuracy and accuracy over 200 m yield
  UNKNOWN during assigned monitoring. The raw GPS report can still be visible.
* Older evaluated states without a mode are suspended until reevaluated on
  a new fix. A changed mode breaks the exit sequence. Two fresh reliable
  exterior samples of the same mode must satisfy both timestamp checks.
  An existing incident stays open through uncertainty or reconfirmation.
  Only an eligible OUTSIDE state enables alerts, notices or reminders.
  A reliable interior can resolve the incident immediately.

## Phase 2D-4 history and manual reminders

Open **Admin → Live Tracking → Zone Alerts → Return Notice History**.
Select a name or employee ID from the current roster to filter across pages.
The search uses the existing roster locally. Sent, Read and Acknowledged
filter the current receipt state of each delivery. The newest deliveries
appear first with times in Asia/Dhaka. New records capture the employee name
and ID at send time. Older entries fall back to the roster and the sender UID
if a name was unavailable. Former employees remain in unfiltered history.

History listens to one page of 20 deliveries plus one lookahead document.
The document cursor handles ties in sentAt. A second query watches only
distinct incidents on the visible page. An open incident can have suspended
GPS confirmation. Only RETURNED displays a return timestamp. Other closed
incidents show when monitoring ended. If an active reminder's initial notice
is off page, one batched ID query checks the original delivery for eligibility.
Leaving history releases these listeners. The status and descending sentAt
index is in `firestore.indexes.json` alongside the employee indexes.

**Send Reminder** is available from the selected employee, Active alerts and
the latest delivery in history. Each tap explicitly requests the original
message again. There is no scheduler, automatic reminder retry or push.
The server rechecks active company admin access, employee membership, live
sharing, attendance, assignment versions and a fresh confirmed OUTSIDE
incident. Read and acknowledgement do not confirm a GPS return.

The callable `sendReturnReminder({companyId, incidentId, sequence})` accepts
only the next positive integer sequence. It reads the original notice in
the send transaction and checks server time against its sentAt or latest
lastReminderAt plus 30 minutes. The same transaction creates
`returnNotices/{incidentId}~{sequence}` and advances lastReminderSequence
and lastReminderAt on the original. Competing requests cannot both advance
the same sequence. Replaying a previous request after the cooldown also
fails. Each reminder has its own sender, message snapshot, timestamps and
receipts. The employee inbox uses the delivery document ID for banners,
pending receipts and acknowledgment retries.

### Daily operation estimates

Assume one assignment and one unchanged active zone per employee, one
successful read and one acknowledgement per delivery, no retries and one
admin viewing every initial delivery once in history after receipts settle.
These are estimates of document operations from the code, excluding index
entry charges, listener setup, rule-dependent reads and unrelated tracking.

| Initial notices/day | Callable reads | Writes | Function calls | History reads | Extra manual reminders in example | Extra reads / writes / calls |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 65 | 15 | 15 | 10 | 1 | 13 / 4 / 3 |
| 20 | 260 | 60 | 60 | 40 | 4 | 52 / 16 / 12 |
| 50 | 650 | 150 | 150 | 102 | 10 | 130 / 40 / 30 |

The reminder example assumes an admin chooses to remind 20% of recipients.
Sending reads the actor, incident, member, shift, GPS, state, original notice,
assignment and zone. Both receipt calls read the actor and delivery. Each
initial lifecycle writes three times. A reminder adds the original's cooldown
update for four writes in its own lifecycle. Each additional assignment
normally adds two reads per send. The history column assumes one incident
per initial notice with two lookahead reads across three pages at 50.
Additional history pages can read up to 21 deliveries, 20 incidents and
20 missing originals. Live changes, filter changes and reconnects add reads.
Budget separately for each employee's foreground unread query, including
empty query minimums, and for active admin status listeners. A foreground
recipient typically sees a query addition and removal for each notice.

### Samsung verification checklist

Use the installed development client, updated JavaScript and callable code
with isolated synthetic accounts. Keep the development Firebase suite and
Metro running. Do not change the phone clock or edit real GPS records.

1. Check in with sharing enabled and obtain a fresh confirmed outside test
   incident. Send an edited initial notice from the admin account.
2. Check the employee banner, badge, exact message, sender and Dhaka time.
   Open the notice and compare the admin's Read timestamp. Acknowledge once.
   Verify that the incident remains open.
3. Open history, select the employee by name and ID, switch receipt filters,
   and navigate pages. Check that a second employee cannot read the message.
4. Verify the disabled cooldown. After 30 minutes of continued confirmed
   outside reports, check that no reminder appeared automatically. Tap
   **Send Reminder** twice quickly. Verify one new unread delivery and a new
   cooldown. Check that the first receipt remains unchanged.
5. Interrupt connectivity during a receipt and reconnect in the same session.
   Verify the badge and receipt recover without a second banner.
6. Verify stale GPS or stopped sharing prevents reminders. Compare a real
   return with a checkout. Only a real return should have a return time.

## Phase 2D-3 employee return notices

Open **Home → Return Notices** or use the notification bell. One foreground
listener queries the employee's own SENT records. It drives the Home badge,
bell total and banner. The first verified snapshot establishes the unread
count. New arrivals show an eight-second banner without message text. A
batch shows the newest arrival once. The inbox retains every unread item.
**Read notices** fetches 20 items per page plus one lookahead document on
demand. The composite index uses employeeUid, status and descending sentAt.

Opening a notice calls `markReturnNoticeRead`. Only tapping **Acknowledge**
requests `acknowledgeReturnNotice`. The app waits for server confirmation.
Neither action resolves an incident. **View My Zone** opens the employee's
existing assigned zone viewer without collecting GPS. New notices include
the sender name from the verified admin profile. Older notices display
**Company admin** until the read callable can verify a same-company sender.

The inbox waits for verified access after a connection loss. Pending receipt
requests and banner IDs survive reconnection in memory for the same Firebase
Auth user and company. They do not persist across sign-out or process death.
Reopen a notice after a cold start to verify its status. There is no push delivery.

Run `node --test tests/employee-returns.test.mjs tests/return-notice-ui.test.mjs`
and the isolated backend checks below. With synthetic accounts in an isolated
demo project, keep the employee app in the foreground while an admin sends.
Check the badge and banner, open the message, verify Read on the admin side,
then acknowledge and check the incident stays open. Test reconnect and open
**Read notices** to verify the saved receipt.

## Phase 2D-2 admin return notices

In **Admin → Live Tracking**, open an employee from the list, a map marker or
**Zone Alerts → Active**. **Send Return Notice** immediately sends the Bangla
default. **Edit message** opens the prefilled text for this incident only.
**Use default message** discards the edit. The shared template and validation
live in `functions/returnNoticeMessage.js`. The editor and callable accept
nonblank plain text up to 500 UTF-16 code units. The server trims outer whitespace.

Sending requires live, matching GPS and a fresh confirmed OUTSIDE incident.
The button checks expiry again at tap time and locks during delivery. One
company-scoped listener checks the selected incident or up to 20 IDs on the
active page. It waits for a server snapshot before enabling delivery and
releases the listener on dismissal or navigation away. Sent, read and
acknowledged times use Asia/Dhaka. An open suspended incident can still show
receipts. The reminder action uses the same eligibility checks.

Run `node --test tests/return-notice-ui.test.mjs` and `npx tsc --noEmit`.
For Samsung testing, use the existing development client with a test admin and
an isolated demo project running the updated callable. Reload JavaScript.
Check that pending and expired incidents disable sending. Use a fresh incident
to send once, then reopen the same incident from the other two views and check
**Notice Sent** and the same time. Test edits on a different synthetic incident.
Receipt times stay pending until the recipient calls the corresponding backend functions.

## Phase 2D-1 private return notice backend

These callable Functions run in `us-central1`. The server derives the sender
from Firebase Auth and the recipient from the incident. Clients cannot supply
identities, timestamps or status overrides. Only the initial send accepts text.

| Callable | Request | Result |
| --- | --- | --- |
| `sendReturnNotice` | `{companyId, incidentId, message?}` | Active company admin creates the initial SENT notice. Omitting the message uses the Bangla default. |
| `sendReturnReminder` | `{companyId, incidentId, sequence}` | Active company admin manually sends the next eligible reminder |
| `markReturnNoticeRead` | `{companyId, noticeId}` | Active recipient moves SENT to READ |
| `acknowledgeReturnNotice` | `{companyId, noticeId}` | Active recipient moves READ to ACKNOWLEDGED |

All return `{noticeId, status}`. Receipt responses can also include `senderName`.
The initial notice ID equals the incident ID.
A transaction checks the open incident, fresh OUTSIDE status via `currentStatus`,
active membership, open shift, sharing ID, exact live revision and current
assignment and boundary versions. Changes awaiting trigger reconciliation
block delivery. Concurrent or repeated initial sends cannot create another
notice. A duplicate on an otherwise eligible incident returns `already-exists`.

`companies/{companyId}/returnNotices/{noticeId}` is a private inbox separate
from company announcements. Active company admins can read it. Employees
must query with `employeeUid == currentUser.uid`. Read pages use descending
`sentAt`. The composite indexes are in `firestore.indexes.json`. All
direct client writes are denied. Documents contain the submitted return request,
incident reference, sender, recipient, status and server timestamps. They carry
no automatic location or boundary fields. Initial notices use `kind: INITIAL`
and `sequence: 0`. Reminders use `kind: REMINDER` and a positive sequence.

SENT means the server committed the inbox document. Reading and acknowledging
are explicit calls, safe to retry without changing the original timestamps.
They remain available after incident closure. Neither changes the incident,
GPS session or employee location.

Run `node --test tests/zones.rules.mjs` for isolated rules and transaction
checks and `node tests/geofence.emulators.mjs` for authenticated callable
requests against a trigger-generated incident. Both use disposable demo data.

## Phase 2C-2 admin monitoring

Open **Admin → Live Tracking**. The dashboard joins the authorized employee
roster, latest GPS and one company-scoped `geofenceStates` stream. Counts
cover the entire roster before search and filtering. A missing state is
Not Tracking. Cached or unverified results cannot establish an exit.
The backend remains the sole evaluator. The app never tests a point against
a boundary. It checks the backend deadline, report time, shift and sharing
identity and suppresses stopped points. Reports arriving before their result
may temporarily show GPS Unknown. One shared timer handles expiry and elapsed
time between snapshots. The latest eligible stale point can still be inspected
under the existing retention policy. It cannot show a confirmed current exit.

The **Zone Alerts** count includes only confirmed current outside employees.
Active also lists unresolved incidents whose current confirmation is suspended.
An incident includes wall time since confirmation, including gaps. Monitoring
ended and Returned use different backend resolutions. Historical includes all
resolved incidents ordered by resolution time. History uses server pages of
20 with a one-document lookahead and snapshot cursors. Pages are reused while
the alert view is open. Refresh to include newly resolved incidents. There is
no historical location replay. For a former employee outside the current roster,
the app withholds profile and map actions. Current profile names and IDs can
differ from those at incident time.

The filtered history queries use a local collection index on
`geofenceIncidents(resolution ASC, resolvedAt DESC)` in `firestore.indexes.json`.
Verify index availability separately before any future production rollout.
The emulator can accept queries without enforcing production composite indexes.
Existing rules restrict state and incident reads to active same-company admins
and deny all client writes. Neither the engine nor these rules changed in 2C-2.

### Foreground delivery

One admin-only listener watches incidents with null resolution, bounded by
the backend's single open incident per employee. The first server snapshot
after login, resume or reconnection establishes a silent baseline. A new ID
is queued once. Before displaying it the app reads the employee and state
from the server, checks membership, incident identity and fresh OUTSIDE status.
The banner ends at resolution, expiry or eight seconds. View opens Zone Alerts.
The queue and seen IDs belong to the signed-in admin and company in memory.
The app drops queued alerts when backgrounded or offline. Failed validation,
events during disconnection and background incidents can appear in the list
without a banner. There is no persistent inbox write, native push, FCM or
closed-app delivery. Membership loss and logout unmount the authenticated UI.

### Additional admin reads

Assume 300 employees with state documents, one uninterrupted viewing session
per day, one state update per employee every five minutes and 312 workdays.
These estimates exclude the existing roster, live GPS and map catalog listeners.

| Time in Live Tracking | Initial states | Updates | Additional reads/day | Reads/year |
| --- | ---: | ---: | ---: | ---: |
| 30 minutes | 300 | 1,800 | 2,100 | 655,200 |
| 8 hours | 300 | 28,800 | 29,100 | 9,079,200 |

The monitoring interface adds **zero writes and zero Function invocations**.
Each foreground session also reads the initial open incident set (allow at
least one read for an empty query). Budget about four reads per new incident
that opens and resolves during the session, including the two validation reads.
For three such incidents and an initially empty set, add roughly 13 reads to
either daily total. Additional opens, reconnects, permission checks, zone changes,
shift ends and queries for details or history are extra. Selected details read
the latest attendance record and that employee's assignment links. List and
individual previews load assigned geometry in batches. Map details reuse the
open catalog. There is no polling or subscription per employee in the roster.
History costs up to 21 document reads per newly requested page, before any
applicable rule or index charges.

### Verification

Run `node --test tests/geofence-monitoring.test.mjs tests/tracking-map.test.mjs`
and the isolated `node --test tests/zones.rules.mjs` suite below. The latter
also checks cursor pagination with tied timestamps, resolution filters and
access denial. See [Samsung checks](ADMIN_MAP.md) for the device workflow.

## Phase 2C-1 geofence engine

Phase 2C-1 evaluates existing shift GPS reports. It introduced no alerts, map changes,
return notices, new location requests, scheduled scans or third-party geofencing calls.

## What counts as evidence

Check-in creates `attendanceState/{uid}`. Checkout atomically deletes that document
and `liveLocations/{uid}`. Check-in, check-out and visit photos never supply geofence fixes.
Previously the Stop Sharing action only cancelled local watches, Android registration
and consent. Reading the last location alone could have kept a stopped session alive.

The existing five-minute publisher now includes the original device timestamp
`fixAt` and a non-secret `sharingId` on the same write. The ID follows the handoff
to the background task. Explicit stops, foreground-only pauses and permission failures
signal `sharingStoppedAt` on the existing document, without sending coordinates or
changing the GPS update time. Rules allow only the owner to add this server timestamp
to the matching session. A delayed stop cannot overwrite a different ID. Local
revocation never waits for the network. Old map clients may still publish legacy
documents, which supply no geofence evidence.

The original publisher limits fix age to 40 seconds. Rules and the backend allow
60 seconds behind server acceptance for transport and up to 10 seconds ahead for clock
skew. Devices outside that tolerance can have their writes rejected. Both the device
fix time and server acceptance time must advance. A distinct stationary fix may have
identical rounded coordinates. A session ID correlates reports, it does not authenticate
them. FieldTrack verifies the active profile, role, company, shift and Firestore write
policy. As with existing GPS reporting, a modified device can misrepresent a sensor
reading or its timestamp. There is no device attestation. Account disabling must use
the existing FieldTrack path that disables the membership and revokes sessions.
An out-of-band Auth-only change has no Firestore membership trigger.

## Decisions

* One reliable interior is enough for `INSIDE`. Circle clearance uses haversine
  distance with the editor's 6,371,008.8 m sphere. Polygon clearance uses closest
  segments and a ray crossing test on unwrapped Web Mercator edges. Scale uses
  the smallest local meters per projected unit within 300 m of the sample.
* The backend checks circle radius 1–100,000 m and polygon size 3–100, distinct
  Firestore GeoPoints, valid bounds, nonzero area and simple edges in both source
  and projected coordinates. Spans of 180° or more and fixes beyond ±85° latitude
  are ambiguous. A malformed active shape or missing target blocks an exterior
  determination. Inactive zones are ignored. No active links gives `UNASSIGNED`.
* The Phase 3A-2 uncertainty calculation above applies to circles and polygons.
  A 150 m circle can establish a reliable interior with sufficiently accurate
  precise fixes. Legacy reports still need at least 175 m of clearance.
* An exterior fix starts `PENDING_EXIT`. A second consecutive reliable exterior
  fix confirms `OUTSIDE` only when both clocks advance by at least four minutes
  and less than eight. This accommodates normal five-minute jitter. An early
  exterior restarts pending. Missing intermediate revisions, uncertain fixes,
  stale gaps, shift, membership, sharing or assignment changes break the chain.
  A late event for an overwritten fix is ignored. Skipping a fix can delay detection.
* **Read current status with `currentStatus(snapshot.data(), Date.now())` from
  `functions/geofenceStore.js`.** A missing state or absent sharing proof means
  `NOT_TRACKING`. Missing or invalid GPS during sharing gives `UNKNOWN`.
  `validUntil` is the earliest of device time plus eight minutes, acceptance plus
  eight minutes and document expiry. An expired stored observation is logically
  unknown without a timer write. Raw status and an open incident alone are
  insufficient evidence. Offline stops, process death and sign-out can prevent
  delivery of the stop signal. Local publishing stops, the last observation ages
  out, and a new sharing session starts with fresh evidence.
* One confirmed incident stays open while outside. During uncertainty or staleness
  it is suspended. Reconfirmation reuses the incident. A reliable interior resolves
  it with `RETURNED`, return time and elapsed milliseconds since confirmation,
  including any intervening uncertainty. The elapsed time cannot establish
  continuous absence. Checkout, stops, loss of membership, deactivation,
  scope and session changes resolve without a return or duration. A subsequent
  exit gets a new incident. A version change, even a rename of an active zone,
  conservatively invalidates the old scope.

## Data and access

Only the Functions Admin SDK writes these company subcollections. Only active
same-company admins with valid sessions can read them. All client writes are denied.

* `companies/{companyId}/geofenceStates/{employeeUid}` holds a single latest
  observation, shift and sharing identifiers, active zone IDs, version digest,
  sample and document revision watermarks, expiry, pending time and incident pointer.
* `companies/{companyId}/geofenceIncidents/{id}` holds confirmed incidents with
  employee, company, shift, zone references, first exterior and confirmation
  times, resolution, duration and server audit timestamps. It has no GPS or
  geometry. Define an incident retention period before production use.

A transaction rereads the authoritative live revision, user, attendance, state,
the employee's canonical assignment links and referenced zones. The state and
incident transition commit together. Only a live revision can count a sample.
The active zone digest includes link and zone versions. A bounded 512-entry cache
per Firestore instance avoids downloading warm polygon bodies. A projected
transactional read verifies the document update time every time. A changed
revision needs a full reread. No asynchronous signal is a source of authority.

The existing membership cleanup and zone signal handlers also reconcile affected
states. Zone edits page through just that zone's links in groups of 100, with up
to ten concurrent reconciliations per page. Assignment changes target the linked
employee. Attendance and live deletes may both arrive. Reconciliation is idempotent.
There are no triggers on results. Existing single-field employeeUid and zoneId
indexes suffice. No new composite index or migration is required.

## Incremental operations

Planning estimates, excluding preexisting GPS, attendance and UI work, network
transfer, security rule reads, retries, index storage and future consumers.
For N assigned zones including inactive links, each normal report costs one
invocation, four direct reads, max(1,N) assignment reads and N zone reads,
plus one overwritten state. A changed warm zone can add one read.
An unchanged unassigned scope skips the state write.

300 employees × 96 updates × 312 working days, all sharing and assigned one zone.

| Increment | Daily reads | Daily writes | Daily invocations | Annual reads | Annual writes | Annual invocations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GPS events only | 172,800 | 28,800 | 28,800 | 53,913,600 | 8,985,600 | 8,985,600 |
| One check-in and checkout per person | 1,500 | 300 | 900 | 468,000 | 93,600 | 280,800 |
| Combined | 174,300 | 29,100 | 29,700 | 54,381,600 | 9,079,200 | 9,266,400 |

The lifecycle estimate assumes one attendance create and two delete events,
one four-read closure and one state-only no-op. Concurrent retries can add reads.
Each separate delivered stop or pause can add a metadata write, one invocation,
four reads, one state write and a live listener update per subscribed admin.
Each assignment event adds one invocation and at least a state read. Zone edits
add a link query plus reconciliation per affected employee. Existing membership
and zone events reuse their functions. Each extra assigned zone adds 57,600
reads/day or 17,971,200/year for this workforce. At 1,000 with one zone the
GPS path alone is 576,000 reads, 96,000 writes and 96,000 invocations per day.

Each confirmed exit followed by a return adds two incident writes to the baseline,
no separate incident read or function. Three such exits/day add six writes/day
or 1,872/year. At an illustrative 1–2 KiB per small document, 300 current states
use about 0.3–0.6 MiB and 936 incidents/year about 0.9–1.8 MiB before indexes.
Long IDs and many links increase size. Actual charges depend on the Firebase plan and usage.

## Safe local verification

Run from the project root with installed dependencies. The JDK selection below
is local to this PowerShell session. Both emulator commands use new synthetic
demo projects and loopback ports. Neither imports nor exports the development
data. The trigger runner copies runtime files into an ignored, unique directory
under `.tmp`, links installed dependencies and uses a private CLI config store.
Its temporary suite shuts down automatically. Do not point these tests at a
running app project.

```powershell
$env:JAVA_HOME = 'D:\SOFTWERE'
npx.cmd tsc --noEmit
node --test functions/geofence.test.js functions/policy.test.js functions/provisioning.test.js
node --test --test-concurrency=2 tests/zones.test.mjs tests/tracking-map.test.mjs tests/auth-session.test.mjs tests/foreground-tracking.test.mjs tests/background-tracking.test.mjs tests/attendance-location.test.mjs
node --test tests/zones.rules.mjs
node tests/geofence.emulators.mjs
```

The rules suite uses a standalone Firestore JAR and directly invokes transaction
handlers, including simultaneous retries. The trigger suite runs installed
Firebase CLI Auth, Firestore and Functions emulators. It writes synthetic records
with the Admin SDK and waits for actual Firestore events. To avoid a five-minute
sleep, it backdates the synthetic pending evidence before the second fix.
The rules suite separately tests employee writes. Neither test exercises a real
phone, actual GPS or production services. The local CLI used host Node 24 for
the project's Node 22 runtime. Verify on Node 22 before rollout.

The app requires matching local rules and Functions plus the updated JavaScript
publisher. Verify local rule reload and discovery of evaluateLiveFix,
endGeofenceShift and refreshGeofenceAssignment before manual testing. If the
running suite does not reload, use the isolated runner. No native build is needed.
For an optional authorized development check, reload Metro on the existing
Samsung client, check in a test employee with an assigned large zone, explicitly
enable sharing and inspect the company state from the local emulator UI.
Check that Stop Sharing or checkout resolves without a return. There is no new
screen or notification in this phase.
