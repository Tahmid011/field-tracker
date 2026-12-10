# Production deployment later

No production deployment or billing change is part of local development. Keep `EXPO_PUBLIC_FIREBASE_MODE=production` for the client when targeting the live project. The app will then use the existing public Firebase configuration and the production `manageEmployee` callable in `us-central1`.

Before the client is ready to pay for hosting:

1. Create or confirm the production Firebase project and billing owner. Cloud Functions deployment requires the Blaze plan; review quotas, budgets, alerting, data retention, and region costs before upgrading.
2. Enable Email/Password Authentication, create Firestore in production mode, and restrict project IAM. Keep service-account credentials out of source control and Android configuration.
3. Create the first administrator in live Authentication and manually create `users/{uid}` with `email`, `displayName`, `companyId`, `role: admin`, and `active: true`.
4. Review and deploy the existing rules and only the required function:

   ```powershell
   npx firebase login
   npx firebase use fieldtrack-mostafa
   npx firebase deploy --only firestore:rules,functions:manageEmployee --project fieldtrack-mostafa
   ```

5. Confirm `manageEmployee` is listed in `us-central1`. The app's production mode does not connect any emulator. Run a controlled admin/employee smoke test against a non-sensitive test company before onboarding real employees.
6. Build and distribute the Android app only after reviewing permissions, privacy notice, data retention, account recovery, and Firebase rules. Do not include the Admin SDK or a service-account private key in Expo variables or an APK.

The emulator adapter and production adapter share the same Firebase modules and callable contract. Switching environments changes endpoints, not business logic or authorization policy. Phase 2 remains separate: no attendance, visit, photo, or location records are uploaded by this local setup.
