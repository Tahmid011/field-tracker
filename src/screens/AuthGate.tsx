import React, { useEffect, useState } from 'react';
import { AppState, Button, SafeAreaView, Text, TextInput, View } from 'react-native';
import { FirebaseError } from 'firebase/app';
import { onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { emulatorHost, firebase, firebaseMode, firebaseStartup, firebaseStartupError, isEmulator } from '../config/firebase';
import { Profile } from '../types/account';

function connectionMessage(service: 'Auth' | 'Firestore', port: number) {
  if (isEmulator && emulatorHost === '10.0.2.2') {
    return `Unable to reach Firebase ${service} at ${emulatorHost}:${port}. Run START-FIELDTRACK.bat on Windows and check the app's Local Network permission on the Android emulator.`;
  }
  return isEmulator
    ? `Unable to verify Firebase ${service} at ${emulatorHost}:${port}. Check that the emulators are running and ${firebaseMode === 'usb' ? `ADB reverse forwards TCP port ${port} on your phone` : 'your phone can reach Windows over Wi-Fi'}.`
    : `Unable to verify Firebase ${service}. Check your internet connection and try again.`;
}

const invalidLocalSession = new Set([
  'auth/invalid-refresh-token', 'auth/invalid-user-token', 'auth/user-token-expired', 'auth/user-disabled', 'auth/user-not-found',
]);

export default function AuthGate({ children }: { children: (profile: Profile, logout: () => void) => React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [sessionPending, setSessionPending] = useState(true);
  useEffect(() => {
    const client = firebase;
    if (!client) return;
    setLoading(true);
    setSessionPending(true);
    setMessage('');
    let verificationTimeout = setTimeout(() => {
      setLoading(false);
      setMessage(`Session verification timed out. ${connectionMessage('Auth', 9099)}`);
    }, 12000);
    let unsubscribeProfile = () => {};
    const unsubscribeAuth = onAuthStateChanged(client.auth, next => {
      clearTimeout(verificationTimeout);
      setSessionPending(false);
      unsubscribeProfile(); setProfile(null); setUser(next); setMessage('');
      setLoading(!!next);
      if (!next) return;
      verificationTimeout = setTimeout(() => {
        setLoading(false);
        setMessage(connectionMessage('Firestore', 8080));
      }, 12000);
      let receivedServerSnapshot = false;
      unsubscribeProfile = onSnapshot(doc(client.db, 'users', next.uid), { includeMetadataChanges: true }, snapshot => {
        // Do not authorize navigation from an offline cached membership.
        if (snapshot.metadata.fromCache) {
          if (receivedServerSnapshot) {
            setProfile(null);
            setLoading(false);
            setMessage(connectionMessage('Firestore', 8080));
          }
          return;
        }
        receivedServerSnapshot = true;
        clearTimeout(verificationTimeout);
        const data = snapshot.data();
        if (data?.active === true && ['admin', 'employee'].includes(data.role) && typeof data.companyId === 'string') {
          setProfile({ ...data, uid: next.uid } as Profile); setMessage('');
        } else { setProfile(null); setMessage('Company access is unavailable. Contact your administrator.'); }
        setLoading(false);
      }, error => {
        clearTimeout(verificationTimeout);
        setProfile(null);
        setLoading(false);
        setMessage(error.code === 'permission-denied'
          ? 'Firestore denied company access. Check that this account has an active company profile.'
          : connectionMessage('Firestore', 8080));
      });
    });
    let disposed = false;
    const subscription = AppState.addEventListener('change', state => {
      const current = client.auth.currentUser;
      if (state !== 'active' || !current) return;
      void current.getIdToken(true).catch(async error => {
        if (disposed || (client.auth.currentUser && client.auth.currentUser !== current)) return;
        setProfile(null);
        if (isEmulator && error instanceof FirebaseError && invalidLocalSession.has(error.code)) {
          try {
            if (client.auth.currentUser === current) await signOut(client.auth);
            if (!disposed && !client.auth.currentUser) setMessage('Your saved local session expired. Sign in again with your existing account.');
          } catch {
            if (!disposed) setMessage('The saved local session expired. Select Sign out and sign in again.');
          }
          return;
        }
        setMessage('Session verification failed. Sign out and try again.');
      });
    });
    return () => {
      disposed = true;
      clearTimeout(verificationTimeout);
      unsubscribeAuth();
      unsubscribeProfile();
      subscription.remove();
    };
  }, [attempt]);
  async function logout() {
    try { await signOut(firebase!.auth); setPassword(''); }
    catch { setMessage('Sign-out failed. Please try again.'); }
  }
  async function submit(reset = false) {
    setBusy(true); setMessage('');
    try {
      if (reset) {
        await sendPasswordResetEmail(firebase!.auth, email.trim());
        setMessage('If the account is eligible, a password setup/reset email has been sent.');
      } else { await signInWithEmailAndPassword(firebase!.auth, email.trim(), password); setPassword(''); }
    } catch (error) {
      setMessage(error instanceof FirebaseError && error.code === 'auth/network-request-failed'
        ? connectionMessage('Auth', 9099)
        : reset ? 'Unable to send email. Check the address and try again later.' : 'Unable to sign in. Check your email and password.');
    }
    finally { setBusy(false); }
  }
  if (profile && user) return <View style={{ flex: 1 }}>{children(profile, () => { void logout(); })}{!!message && <Text accessibilityRole="alert">{message}</Text>}</View>;
  return <SafeAreaView style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#f2f5fa' }}>
    <Text style={{ fontSize: 28, fontWeight: 'bold', marginBottom: 20 }}>FieldTrack</Text>
    {isEmulator && <Text style={{ marginBottom: 12 }}>{firebaseStartup}</Text>}
    {!firebase ? <Text accessibilityRole="alert">{firebaseStartupError}</Text> : loading ? <Text>{user ? 'Verifying company access...' : 'Restoring session...'}</Text> : user || sessionPending ? <>
      <Button title="Retry verification" onPress={() => setAttempt(value => value + 1)} />
      {user && <Button title="Sign out" onPress={() => void logout()} />}
    </> : <>
      <Text>Sign in with your administrator-provisioned account.</Text>
      <TextInput accessibilityLabel="Email" placeholder="Email" autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={email} onChangeText={setEmail} style={{ padding: 14 }} />
      <TextInput accessibilityLabel="Password" placeholder="Password" secureTextEntry autoCapitalize="none" autoComplete="current-password" value={password} onChangeText={setPassword} style={{ padding: 14 }} />
      <Button title={busy ? 'Please wait…' : 'Sign in'} disabled={busy || !email.trim() || !password} onPress={() => void submit()} />
      <Button title="Set or reset my password" disabled={busy || !email.trim()} onPress={() => void submit(true)} />
    </>}
    {!!message && <Text accessibilityRole="alert" style={{ marginTop: 16 }}>{message}</Text>}
  </SafeAreaView>;
}
