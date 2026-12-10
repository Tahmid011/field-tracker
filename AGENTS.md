# Project instructions for Codex

You are editing FieldTrack, a React Native + Expo + TypeScript Android app for employees who visit stores and company admins who oversee field work.

Read `README.md`, `PROJECT_PLAN.md`, and `CODEX_PROMPTS.md` before starting feature work.

## Required engineering behavior

1. Work in small verifiable phases. Explain touched files and test commands. Do not implement everything in a single unreviewable change.
2. Keep the app working on Android. Use `npx expo install` for Expo-native dependencies, and ensure TypeScript checks pass via `npx tsc --noEmit`.
3. Separate UI components/screens, type definitions, services, and configuration as features grow. Avoid adding dependencies without reason.
4. The current admin/employee toggle is only a demonstration. Do not treat it as authentication. Replace it with server-verified roles before storing real company data.
5. Use Firebase Authentication, Firestore, and Cloud Storage for the first backend. Never embed Firebase service-account private keys in the app. Set deny-by-default Firestore/Storage security rules and test authorization, including attempts to access other employees' data.
6. Location tracking must be explicit and shift-based: start/check-in, clearly visible tracking state, stop/check-out, permission awareness, limited retention, minimized precision/cadence where feasible. Never implement secret, permanent, or unauthorized background monitoring.
7. Start with foreground location using Expo Go. For actual background updates follow official Expo development-build requirements, Android foreground-service notification requirements, and battery restrictions. Do not claim Expo Go can perform background tracking.
8. Calling requires a third-party SDK and a development build, and should be implemented only after messaging is working. Do not fake working calls.
9. Before committing generated code, review functionality, security rules, build and permission checks, and explain remaining limitations.
10. Never store passwords or credentials in source control. Use `.env` only for public client configuration; server secrets must live in a protected server environment.

## MVP goals

- Employees securely sign in and see their attendance and visit history.
- Employee attendance records use server time and approved foreground GPS.
- Employees take store photos and submit store name / GPS / timestamps to secured storage.
- Admin can see company-authorized employees' attendance and store reports.
- Admin can post notices, create groups; authenticated employees can send individual/group messages.
- Live map during active, consented shift and calls are later milestones, with suitable security, performance and consent review.

## Do not claim demo data is real

Mock roles, notices, groups, messages, employee list, and temporary attendance/visits in App.tsx are explicitly local demo data. Update every related label when those are replaced with working cloud features.
