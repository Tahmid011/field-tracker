const { assertReleaseFirebase } = require('./src/config/release.cjs');

// EAS config evaluation and the local preflight share the device-side check.
module.exports = ({ config }) => {
  const env = process.env;
  if (env.FIELDTRACK_RELEASE === '1' || (env.EAS_BUILD_PROFILE && env.EAS_BUILD_PROFILE !== 'development')) {
    assertReleaseFirebase(env.EXPO_PUBLIC_FIREBASE_MODE, env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST, {
      apiKey: env.EXPO_PUBLIC_FIREBASE_API_KEY,
      authDomain: env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
      projectId: env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
      storageBucket: env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.EXPO_PUBLIC_FIREBASE_APP_ID,
    });
  }
  return config;
};
