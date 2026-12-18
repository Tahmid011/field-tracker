import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Profile } from '../types/account';
import EmployeeManagement from './EmployeeManagement';
import { CompanyAttendance, EmployeeAttendance } from './Attendance';
import LiveTracking from './LiveTracking';
import StoreVisits from './StoreVisits';
import Notices from './Notices';
import Chat from './Chat';
import Notifications from './Notifications';
import { useNotices } from '../services/notices';
import { useNotifications } from '../services/notifications';
import { useForegroundTracking } from '../services/useForegroundTracking';
import type { FieldNotification } from '../types/notification';
type Tab = 'Home' | 'Attendance' | 'Live Tracking' | 'Visits' | 'Notices' | 'Chat' | 'Admin' | 'Notifications';

function ActionButton({ label, onPress, secondary = false, disabled = false }: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, secondary && styles.buttonSecondary, disabled && styles.buttonDisabled]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{label}</Text>
    </Pressable>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      {children}
    </View>
  );
}

export default function DemoApp({ profile, logout }: { profile: Profile; logout: () => void }) {
  const role = profile.role;
  const tracking = useForegroundTracking(profile);
  const [tab, setTab] = useState<Tab>('Home');
  const [target, setTarget] = useState<FieldNotification>();
  const noticeFeed = useNotices(profile);
  const notificationFeed = useNotifications(profile, noticeFeed);
  const currentPerson = profile.displayName;

  function navigate(next: Tab) {
    setTarget(undefined);
    setTab(next);
  }

  function openNotification(item: FieldNotification) {
    setTarget(item);
    setTab(item.kind === 'notice' ? 'Notices' : 'Chat');
  }

  const tabs: Tab[] = role === 'admin'
    ? ['Home', 'Attendance', 'Live Tracking', 'Visits', 'Notices', 'Chat', 'Admin']
    : ['Home', 'Attendance', 'Visits', 'Notices', 'Chat'];
  function renderTabContent() {
    if (tab === 'Home') {
      return (
        <>
          <Panel title="Today's overview">
            <Text style={styles.bodyText}>Hello, {currentPerson}.</Text>
          </Panel>
          <Panel title="Quick actions">
            <ActionButton label={role === 'admin' ? 'View company attendance' : 'Open my attendance'} onPress={() => setTab('Attendance')} />
            <ActionButton label={role === 'admin' ? 'View company visits' : 'Record a store visit'} secondary onPress={() => setTab('Visits')} />
            <ActionButton label="Open messages" secondary onPress={() => navigate('Chat')} />
          </Panel>
          <Panel title="Coming in the next phases">
            <Text style={styles.bodyText}>Push notifications and voice/video calls.</Text>
          </Panel>
        </>
      );
    }

    if (tab === 'Attendance') {
      return role === 'admin' ? <CompanyAttendance profile={profile} /> : <EmployeeAttendance profile={profile} onCheckout={tracking.stop} />;
    }

    if (tab === 'Live Tracking' && role === 'admin') {
      return <LiveTracking key={profile.companyId} companyId={profile.companyId} />;
    }

    if (tab === 'Visits' || tab === 'Chat') return null;

    if (tab === 'Notices') return <Notices profile={profile} feed={noticeFeed} initialNotice={target?.kind === 'notice' ? target.id : undefined} />;

    if (tab === 'Notifications') return <Notifications profile={profile} feed={notificationFeed} onOpen={openNotification} />;

    return (
      <>
        <EmployeeManagement profile={profile} />
        <Panel title="Attendance dashboard">
          <ActionButton label="View company attendance" onPress={() => setTab('Attendance')} />
        </Panel>
        <Panel title="Live map preview (demo only)">
          <Text style={styles.bodyText}>Employee overview</Text>
          <Text style={styles.muted}>These are placeholder employees, not real tracked people.</Text>
          {['Amina — Sample field representative', 'Rafi — Sample sales representative', 'Nabil — Sample supervisor'].map(person => (
            <View style={styles.listItem} key={person}><Text style={styles.listTitle}>{person}</Text></View>
          ))}
        </Panel>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.brand}>FIELDTRACK</Text>
        <Text style={styles.headerCaption}>Company field team management</Text>
        <View style={styles.roleRow}>
          <Pressable onPress={() => navigate('Notifications')} accessibilityRole="button"
            accessibilityLabel={`Notifications, ${notificationFeed.unread} unread`} style={styles.roleButton}>
            <Text style={styles.roleButtonText}>Notifications{notificationFeed.unread ? ` (${notificationFeed.unread})` : ''}</Text>
          </Pressable>
          <Pressable onPress={() => { tracking.stop(); logout(); }} style={styles.roleButton}><Text style={styles.roleButtonText}>{role} · Sign out</Text></Pressable>
        </View>
        {role === 'employee' && tracking.enabled &&
          <Text accessibilityLiveRegion="polite" style={styles.headerCaption}>{tracking.message}</Text>}
      </View>
      <View style={styles.tabBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabBarContent}>
          {tabs.map(item => (
            <Pressable key={item} onPress={() => navigate(item)} style={[styles.tab, tab === item && styles.activeTab]}>
              <Text style={[styles.tabText, tab === item && styles.activeTabText]}>{item === 'Notices' && noticeFeed.unread ? `Notices (${noticeFeed.unread})` : item}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {tab !== 'Notifications' && notificationFeed.latestUnread && <Pressable accessibilityRole="button"
        onPress={() => navigate('Notifications')} style={styles.notificationBanner}>
        <Text numberOfLines={1} style={styles.notificationTitle} accessibilityLiveRegion="polite">{notificationFeed.latestUnread.title}</Text>
        <Text numberOfLines={1} style={styles.notificationDetail}>{notificationFeed.latestUnread.detail} · View notifications</Text>
      </Pressable>}
      {tab === 'Chat' && <Chat profile={profile} initialRoom={target && target.kind !== 'notice' ? { kind: target.kind, id: target.roomId } : undefined} />}
      <ScrollView style={[styles.main, tab === 'Chat' && styles.hidden]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {role === 'employee' && tab !== 'Notifications' && <Panel title="Location sharing">
          {!tracking.enabled && <Text style={styles.bodyText}>{tracking.message}</Text>}
          {(!tracking.enabled || tab === 'Attendance') &&
            <Text style={styles.muted}>{tracking.backgroundOn
              ? 'Company admins can see your latest location during this shift while Android background sharing is enabled.'
              : 'Company admins can see your latest location while FieldTrack is open during your shift.'}</Text>}
          <ActionButton secondary label={tracking.enabled ? 'Stop live sharing' : 'Allow live sharing for this shift'}
            onPress={tracking.enabled ? tracking.stop : tracking.enable} />
          {tracking.canEnableBackground && <ActionButton secondary disabled={tracking.backgroundBusy}
            label="Allow background sharing for this shift"
            onPress={() => Alert.alert(
              'Share location in the background?',
              'During this shift, FieldTrack can send your approximate location to company admins while the screen is off or another app is open. Android will show a persistent notification. In Android settings, select Allow all the time. You can stop sharing here or by checking out.',
              [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue to permissions', onPress: () => { void tracking.enableBackground(); } }],
            )} />}
          {!!tracking.backgroundError && <Text accessibilityRole="alert" style={styles.muted}>{tracking.backgroundError}</Text>}
        </Panel>}
        <Text style={styles.pageTitle}>{tab === 'Visits' && role === 'admin' ? 'Admin visits' : tab}</Text>
        {renderTabContent()}
        <StoreVisits profile={profile} visible={tab === 'Visits'} />
        <Text style={styles.footer}>FieldTrack · Firebase login and attendance · Foreground GPS</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f2f5fa' },
  header: { backgroundColor: '#0e1932', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 18 },
  brand: { fontSize: 26, color: '#ffffff', fontWeight: '900', letterSpacing: 2 },
  headerCaption: { color: '#bdc9e4', marginTop: 3, fontSize: 13 },
  roleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 16 },
  roleButton: { borderColor: '#8394b7', borderWidth: 1, borderRadius: 9, paddingVertical: 8, paddingHorizontal: 11 },
  roleButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  tabBar: { backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: '#e5eaf2' },
  tabBarContent: { paddingHorizontal: 10 },
  tab: { paddingVertical: 14, paddingHorizontal: 13, marginHorizontal: 2 },
  activeTab: { borderBottomWidth: 3, borderBottomColor: '#2767de' },
  tabText: { color: '#64748b', fontWeight: '600' },
  activeTabText: { color: '#2057c4' },
  notificationBanner: { paddingHorizontal: 16, paddingVertical: 9, backgroundColor: '#e4edff', borderBottomWidth: 1, borderBottomColor: '#ccdffb' },
  notificationTitle: { fontWeight: '800', color: '#2057c4', fontSize: 14 },
  notificationDetail: { color: '#405777', fontSize: 12, marginTop: 2 },
  main: { flex: 1 },
  hidden: { display: 'none' },
  content: { padding: 16, paddingBottom: 40 },
  pageTitle: { color: '#0e1932', fontSize: 24, fontWeight: '800', marginBottom: 12 },
  panel: { padding: 16, backgroundColor: '#ffffff', borderRadius: 16, marginBottom: 14, borderWidth: 1, borderColor: '#e6ecf4' },
  panelTitle: { color: '#0e1932', fontSize: 17, fontWeight: '800', marginBottom: 12 },
  bodyText: { color: '#27364b', fontSize: 14, lineHeight: 22, marginBottom: 8 },
  muted: { color: '#75849a', fontSize: 12, lineHeight: 19, marginBottom: 8 },
  button: { backgroundColor: '#2463de', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 13, alignItems: 'center', marginTop: 9 },
  buttonSecondary: { backgroundColor: '#ecf3ff', borderWidth: 1, borderColor: '#ccdffb' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  buttonSecondaryText: { color: '#2256b6' },
  listItem: { borderTopWidth: 1, borderTopColor: '#e9eef5', paddingVertical: 12 },
  listTitle: { fontSize: 14, fontWeight: '700', color: '#22324b', marginBottom: 4 },
  footer: { color: '#8a97a9', textAlign: 'center', fontSize: 11, paddingTop: 12 },
});

