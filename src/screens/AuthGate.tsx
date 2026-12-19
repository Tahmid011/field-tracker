import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { Action, Brand, Card, Field } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import { FirebaseError } from 'firebase/app';
import { onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { emulatorHost, firebase, firebaseMode, firebaseStartup, firebaseStartupError, isEmulator } from '../config/firebase';
import { Profile } from '../types/account';
import { stopBackgroundTracking } from '../services/backgroundTracking';
import { setTransferProfile } from '../services/transfers';

function connectionMessage(service: 'Auth' | 'Firestore', port: number) {
  if (isEmulator && emulatorHost === '10.0.2.2') {
    return `Unable to reach Firebase ${service} at ${emulatorHost}:${port}. Run START-FIELDTRACK.bat on Windows and check the app's Local Network permission on the Android emulator.`;
  }
  return isEmulator
    ? `Unable to verify Firebase ${service} at ${emulatorHost}:${port}. Check that the emulators are running and ${firebaseMode === 'usb' ? `ADB reverse forwards TCP port ${port} on your phone` : 'your phone can reach Windows over Wi-Fi'}.`
    : `Unable to verify Firebase ${service}. Check your internet connection and try again.`;
}

const invalidSession = new Set([
  'auth/invalid-refresh-token', 'auth/invalid-user-token', 'auth/user-token-expired', 'auth/user-disabled', 'auth/user-not-found',
]);
const resetConfirmation = 'If the account is eligible, a password setup/reset email has been sent.';

function revokeSharing() {
  // Invalidate in-flight fixes immediately, even from the session recovery screen.
  void stopBackgroundTracking().catch(() => console.warn('[FieldTrack] Location service cleanup failed.'));
}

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
  const [reconnecting, setReconnecting] = useState(false);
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
    let previousUid: string | undefined;
    let disposed = false;
    let refreshFailed = false;
    const unsubscribeAuth = onAuthStateChanged(client.auth, next => {
      refreshFailed = false;
      setTransferProfile(null);
      setReconnecting(false);
      if (!next || (previousUid && previousUid !== next.uid)) revokeSharing();
      previousUid = next?.uid;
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
        if (disposed || client.auth.currentUser !== next || snapshot.metadata.hasPendingWrites) return;
        if (snapshot.metadata.fromCache) {
          setReconnecting(true);
          if (receivedServerSnapshot) {
            setTransferProfile(null);
            setProfile(null);
            setLoading(false);
            setMessage('');
          }
          return;
        }
        receivedServerSnapshot = true;
        refreshFailed = false;
        setReconnecting(false);
        clearTimeout(verificationTimeout);
        const data = snapshot.data();
        if (data?.role !== 'employee' || data.active !== true) revokeSharing();
        if (data?.active === true && ['admin', 'employee'].includes(data.role) && typeof data.companyId === 'string' && data.companyId.trim()) {
          const confirmed = { ...data, uid: next.uid } as Profile;
          setTransferProfile(confirmed);
          setProfile(confirmed); setMessage('');
        } else { setTransferProfile(null); setProfile(null); setMessage('Company access is unavailable. Contact your administrator.'); }
        setLoading(false);
      }, error => {
        if (disposed || client.auth.currentUser !== next) return;
        setTransferProfile(null);
        setReconnecting(false);
        if (error.code === 'permission-denied' || error.code === 'unauthenticated') revokeSharing();
        clearTimeout(verificationTimeout);
        setProfile(null);
        setLoading(false);
        setMessage(error.code === 'permission-denied'
          ? 'Firestore denied company access. Check that this account has an active company profile.'
          : connectionMessage('Firestore', 8080));
      });
    });
    const subscription = AppState.addEventListener('change', state => {
      const current = client.auth.currentUser;
      if (state !== 'active' || !current) return;
      void current.getIdToken(true).then(() => {
        if (!disposed && client.auth.currentUser === current && refreshFailed) {
          refreshFailed = false;
          setAttempt(value => value + 1);
        }
      }).catch(async error => {
        if (disposed || (client.auth.currentUser && client.auth.currentUser !== current)) return;
        setTransferProfile(null);
        setProfile(null);
        if (error instanceof FirebaseError && invalidSession.has(error.code)) {
          revokeSharing();
          try {
            if (client.auth.currentUser === current) await signOut(client.auth);
            if (!disposed && !client.auth.currentUser) setMessage('Your session expired. Sign in again with your existing account.');
          } catch {
            if (!disposed) setMessage('The session expired. Select Sign out and sign in again.');
          }
          return;
        }
        refreshFailed = true;
        setReconnecting(true);
        setMessage('Could not verify your session. Retry when connected.');
      });
    });
    return () => {
      setTransferProfile(null);
      disposed = true;
      clearTimeout(verificationTimeout);
      unsubscribeAuth();
      unsubscribeProfile();
      subscription.remove();
    };
  }, [attempt]);
  async function logout() {
    setTransferProfile(null);
    revokeSharing();
    try { await signOut(firebase!.auth); setPassword(''); }
    catch { setProfile(null); setMessage('Sign-out failed. Retry verification or sign out again.'); }
  }
  async function submit(reset = false) {
    setBusy(true); setMessage('');
    try {
      if (reset) {
        await sendPasswordResetEmail(firebase!.auth, email.trim());
        setMessage(resetConfirmation);
      } else { await signInWithEmailAndPassword(firebase!.auth, email.trim(), password); setPassword(''); }
    } catch (error) {
      setMessage(error instanceof FirebaseError && error.code === 'auth/network-request-failed'
        ? connectionMessage('Auth', 9099)
        : reset ? 'Unable to send email. Check the address and try again later.' : 'Unable to sign in. Check your email and password.');
    }
    finally { setBusy(false); }
  }
  if (profile && user) return <View style={styles.screen}>
    {children(profile, () => { void logout(); })}
    {!!message && <Text accessibilityRole="alert" style={type.error}>{message}</Text>}
  </View>;
  const canSignIn = !busy && !!email.trim() && !!password;
  const canReset = !busy && !!email.trim();
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <StatusBar barStyle="dark-content" />
    <View style={styles.form}>
      <Brand />
      <Card style={styles.card}>
        {reconnecting && <Text accessibilityLiveRegion="polite" style={type.link}>Offline or reconnecting · Waiting for Firebase</Text>}
        {!firebase ? <Text style={type.error} accessibilityRole="alert">{firebaseStartupError}</Text> : loading ? <>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={styles.center} accessibilityLiveRegion="polite">{user ? 'Verifying company access…' : 'Restoring session…'}</Text>
        </> : user || sessionPending ? <>
          <Text style={type.heading}>Company access</Text>
          <Action label="Retry verification" onPress={() => setAttempt(value => value + 1)} />
          {user && <Action secondary label="Sign out" onPress={() => void logout()} />}
        </> : <>
          <View style={{ gap: space.xs }}>
            <Text accessibilityRole="header" style={type.title}>Welcome back</Text>
            <Text style={type.body}>Sign in with your company account.</Text>
          </View>
          <Field label="Email" icon="mail" placeholder="name@company.com" keyboardType="email-address"
            autoComplete="email" value={email} onChangeText={setEmail} />
          <Field label="Password" icon="lock" placeholder="Enter your password" secureTextEntry autoComplete="current-password"
            value={password} onChangeText={setPassword} returnKeyType="go" onSubmitEditing={() => { if (canSignIn) void submit(); }} />
          <Action label={busy ? 'Please wait…' : 'Sign in'} disabled={!canSignIn} onPress={() => void submit()} />
          <Pressable accessibilityRole="button" disabled={!canReset} style={styles.reset} onPress={() => void submit(true)}>
            <Text style={[type.link, !canReset && { color: colors.muted }]}>Set or reset my password</Text>
          </Pressable>
        </>}
        {!!message && <Text accessibilityRole="alert" style={[type.error, message === resetConfirmation && { color: colors.green }]}>{message}</Text>}
      </Card>
      {isEmulator && <Text style={styles.diagnostics}>{firebaseStartup}</Text>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: space.xl,
    paddingTop: (StatusBar.currentHeight ?? 0) + 32, paddingBottom: 48 },
  form: { width: '100%', maxWidth: 440, alignItems: 'center', gap: space.xxl },
  card: { width: '100%', padding: space.xl, gap: space.lg },
  reset: { alignItems: 'center', justifyContent: 'center', minHeight: 48, marginVertical: -space.sm },
  center: { ...type.body, textAlign: 'center' },
  diagnostics: { ...type.caption, textAlign: 'center', borderRadius: radius.sm, padding: space.sm },
});
