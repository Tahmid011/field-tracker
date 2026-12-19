// Public identifiers only. Fill these in after the client approves the Firebase Web app.
const approved = { projectId: '', appId: '' };

function assertReleaseFirebase(mode, host, config) {
  if (mode !== 'production' || host) {
    throw new Error('Release requires explicit production mode and no Firebase emulator host.');
  }
  const { projectId, appId, messagingSenderId, apiKey, authDomain, storageBucket } = config;
  if (!approved.projectId || !approved.appId || projectId !== approved.projectId || appId !== approved.appId ||
      projectId.startsWith('demo-')) {
    throw new Error('Firebase release project and app have not been approved for this build.');
  }
  if (!/^AIza[\w-]{35}$/.test(apiKey ?? '') || !/^\d+$/.test(messagingSenderId ?? '') ||
      !appId.startsWith(`1:${messagingSenderId}:web:`) || authDomain !== `${projectId}.firebaseapp.com` ||
      ![`${projectId}.appspot.com`, `${projectId}.firebasestorage.app`].includes(storageBucket)) {
    throw new Error('Firebase production configuration is missing or inconsistent.');
  }
}

module.exports = { assertReleaseFirebase };
