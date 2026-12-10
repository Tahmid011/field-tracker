# FieldTrack product plan for Codex

## Technology

- Mobile: Expo, React Native, TypeScript (Android first)
- Backend: Firebase Authentication, Cloud Firestore, Cloud Storage; Cloud Functions for privileged operations
- Admin website (later): React / Next.js using secure admin authentication and the same backend
- Maps (later): react-native-maps or Expo Maps (check current compatibility and pricing)
- Native background tracking (later): Expo development builds, expo-location / Task Manager, Android foreground service + notification
- Calls (later): evaluate Agora / Twilio / another maintained video/voice SDK, usage costs and native build requirements

## Phases and acceptance criteria

### Phase 0 — Basic on-phone prototype (already included)
- App launches in Expo Go and displays tabs.
- User can request GPS and check in/out locally.
- User can take or choose a photo and save a local visit.
- Notices and group/direct chat demo UI works locally.

### Phase 1 — Real login and access controls
- Set up Firebase project and client env config.
- Implement email/password Auth and sign-out with persistent sessions.
- Admin provisions employee accounts, rather than public self-registration.
- Employee and admin roles are stored and enforced securely through server-controlled data/claims and Firestore rules.
- Deny-by-default security rules with emulator tests.

### Phase 2 — Attendance and visit cloud records
- Check-in/out save authoritative server timestamps and GPS data to employee-specific documents.
- Save store visit photo to Firebase Storage with access restricted to employee/admin.
- Save visits to Firestore and display history across restarts.
- Handle offline and duplicate submission scenarios.

### Phase 3 — Admin dashboards, notices, and reports
- Show employees and their latest authorized visit/shift activity.
- Secure notice creation and read receipts (optional).
- Export attendance CSV safely.
- Add responsive admin web dashboard.

### Phase 4 — Real-time tracking, carefully scoped
- Clearly ask for location permission and explain shift-based updates.
- During active shifts, upload coordinates periodically at battery-conscious intervals.
- Show employee opt-in tracking state and one-tap stop at check-out.
- Display active authorized employee positions on admin map; define retention/access audit policy.
- Use Expo development build and correct Android foreground service permission + notification.

### Phase 5 — Real messaging and groups
- One-to-one chats between authorized employees.
- Admin creates groups and controls membership.
- Cloud Firestore messages, paging, unread counts, timestamps and membership-based rules.
- Push notifications (development build if necessary for the SDK/version).

### Phase 6 — Voice/video calls, testing, deployment
- Evaluate service costs and SDK compatibility first.
- Build calls with secure session invitation and rejection/end flows.
- Test Android network changes, background restrictions, permission revocation and device performance.
- Make APK/AAB builds and get company review before distribution.

## Suggested initial Firestore model (review before implementing)

- `users/{uid}`: displayName, email, companyId, employeeStatus, *non-authoritative UI role label*; secure roles enforced using verified claims/server-side policy
- `attendance/{id}`: employeeUid, companyId, action, serverTimestamp, geopoint
- `visits/{id}`: employeeUid, companyId, storeName, photoPath, geopoint, serverTimestamp
- `notices/{id}`: companyId, title, body, postedBy, createdAt
- `rooms/{roomId}`: companyId, memberUids, type, createdBy
- `rooms/{roomId}/messages/{messageId}`: senderUid, text, createdAt
- `activeLocations/{uid}`: companyId, lastKnownLocation, updatedAt, shiftId (restrict to agreed active shifts)

These collections are a design proposal, not created by the demo starter.
