# Copy-and-paste prompts for Codex

Open **fieldtrack-app** in VS Code, open the **Codex – OpenAI** sidebar extension, sign in, and paste one prompt at a time. Alternatively run `codex` in the project folder after installing `npm install -g @openai/codex`.

## First prompt: inspect and improve the starter

Read AGENTS.md, README.md and PROJECT_PLAN.md. Inspect the current FieldTrack Expo React Native TypeScript starter. Run TypeScript and Expo dependency checks, fix any real errors without introducing Firebase yet, and refactor the large App.tsx into clear screens/components/services while preserving all current demo behavior. Show me the changed files, checks run, and how to verify on Android. Do not introduce background tracking or real company data.

## Second prompt: secure authentication

Implement PROJECT_PLAN.md Phase 1 only. First tell me exactly how to create a Firebase project and which public client config fields to copy. Implement Firebase email/password login with persisted sessions and secure server-enforced admin/employee roles. Include deny-by-default Firestore security rules and emulator tests. Do not self-assign admin role on the phone. Tell me which steps I must perform in the Firebase Console. Keep Expo Go compatibility if possible, and run type checks.

## Third prompt: attendance and store visits

Implement PROJECT_PLAN.md Phase 2 only. Replace temporary attendance and visit arrays with real Firebase records. On check-in/out read foreground GPS with permission and save server timestamps. Upload store photos to secured Firebase Storage and save visit metadata to Firestore. Restrict access by authenticated company membership and test the rules. Show loading/errors, avoid duplicate submissions, and keep the app runnable on Android.

## Fourth prompt: admin website and notices

Implement PROJECT_PLAN.md Phase 3. Build a separate responsive admin web dashboard (React/Next.js) in this repository, enforce server-side admin authorization, and show employee attendance/visits and company notices. Admin may publish notices; employees can read them in the app. Provide setup commands and security tests. Do not expose all employees' private data to regular employees.

## Fifth prompt: opt-in real-time shift tracking

Design and implement PROJECT_PLAN.md Phase 4. Tracking should happen ONLY with informed consent and during an active shift, and be visibly indicated with an ongoing Android foreground notification. Use supported Expo native development build APIs; explain and configure background permissions, device limits, update frequency, data retention and cost. Do not make any hidden persistent tracking. Admin map should only show authorized employees with active shifts. Include practical real-device tests and stop-tracking behavior.

## Sixth prompt: real chats and admin groups

Implement PROJECT_PLAN.md Phase 5. Use Firestore for direct messages and company group chats. Admin can create/manage groups, employees can message only users/rooms authorized by server rules, and messages sync across devices with pagination. Add proper notification handling. Include Firestore security rule tests and type checks.

## Seventh prompt: voice/video calls

Implement PROJECT_PLAN.md Phase 6 calling, but first compare maintained SDK options, Android compatibility, permission requirements and expected usage costs. After I choose an SDK, integrate secure voice/video calls into the app using a development build. Don't pretend that a UI-only Call button is functional.

## Debug prompt (when errors happen)

Please inspect the actual terminal error below, reproduce it if possible, and make the smallest safe code change that fixes it. Then run `npx tsc --noEmit` and `npx expo install --check`, explain the root cause in simple language, and show the exact commands I should run next. Error: [paste complete error here].
