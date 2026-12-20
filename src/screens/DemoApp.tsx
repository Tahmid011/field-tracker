import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Profile } from '../types/account';
import type { FieldNotification } from '../types/notification';
import { useNotices } from '../services/notices';
import { useNotifications } from '../services/notifications';
import { useForegroundTracking } from '../services/useForegroundTracking';
import { Action, Card, Icon } from '../ui/controls';
import { BottomTabs, Header, type Tab } from '../ui/Navigation';
import { colors, radius, space, type } from '../ui/theme';
import Dashboard from './Dashboard';
import EmployeeManagement from './EmployeeManagement';
import { CompanyAttendance, EmployeeAttendance } from './Attendance';
import LiveTracking from './LiveTracking';
import StoreVisits from './StoreVisits';
import Notices from './Notices';
import Chat from './Chat';
import Notifications from './Notifications';
import EmployeeExpenses from './EmployeeExpenses';
import CompanyExpenses from './CompanyExpenses';

function Sharing({ tracking, compact }: { tracking: ReturnType<typeof useForegroundTracking>; compact?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (compact && !expanded && !tracking.backgroundError) {
    return <Pressable accessibilityRole="button" accessibilityLabel="Location sharing settings"
      onPress={() => setExpanded(true)} style={[styles.row, styles.sharing]}>
      <Icon name="gps" size={18} />
      <Text style={styles.statusText}>{tracking.enabled ? 'Location sharing settings' : tracking.message}</Text>
      <Icon name="chevron" size={18} />
    </Pressable>;
  }
  return <Card>
    <View style={styles.row}>
      <Icon name="gps" />
      <Text style={type.heading}>Location sharing</Text>
    </View>
    {!tracking.enabled && <Text style={type.body}>{tracking.message}</Text>}
    <Text style={type.caption}>{tracking.backgroundOn
      ? 'Company admins can see your latest location during this shift while Android background sharing is enabled.'
      : 'Company admins can see your latest location while FieldTrack is open during your shift.'}</Text>
    <Action secondary label={tracking.enabled ? 'Stop live sharing' : 'Allow live sharing for this shift'}
      onPress={tracking.enabled ? tracking.stop : tracking.enable} />
    {tracking.canEnableBackground && <Action secondary disabled={tracking.backgroundBusy}
      label="Allow background sharing for this shift"
      onPress={() => Alert.alert(
        'Share location in the background?',
        'During this shift, FieldTrack can send your approximate location to company admins while the screen is off or another app is open. Android will show a persistent notification. In Android settings, select Allow all the time. You can stop sharing here or by checking out.',
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue to permissions', onPress: () => { void tracking.enableBackground(); } }],
      )} />}
    {!!tracking.backgroundError && <Text accessibilityRole="alert" style={type.error}>{tracking.backgroundError}</Text>}
    {compact && !tracking.backgroundError && <Action secondary label="Close settings" onPress={() => setExpanded(false)} />}
  </Card>;
}

export default function DemoApp({ profile, logout }: { profile: Profile; logout: () => void }) {
  const admin = profile.role === 'admin';
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tracking = useForegroundTracking(profile);
  const [tab, setTab] = useState<Tab>('Home');
  const [target, setTarget] = useState<FieldNotification>();
  const noticeFeed = useNotices(profile);
  const notificationFeed = useNotifications(profile, noticeFeed);

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [tab]);

  function navigate(next: Tab) {
    setTarget(undefined);
    setTab(next);
  }

  function openNotification(item: FieldNotification) {
    setTarget(item);
    setTab(item.kind === 'notice' ? 'Notices' : 'Chat');
  }

  const sharing = !admin && <Sharing tracking={tracking} compact={tab === 'Visits'} />;
  const latest = notificationFeed.latestUnread;

  function renderTabContent() {
    switch (tab) {
      case 'Home':
        return <Dashboard profile={profile} navigate={navigate} onCheckout={tracking.stop}>{sharing}</Dashboard>;
      case 'Attendance':
        return admin ? <CompanyAttendance profile={profile} /> :
          <EmployeeAttendance profile={profile} onCheckout={tracking.stop}>{sharing}</EmployeeAttendance>;
      case 'Live Tracking':
        return admin && <LiveTracking key={profile.companyId} companyId={profile.companyId} />;
      case 'Expenses':
        return admin ? <CompanyExpenses profile={profile} /> : <EmployeeExpenses profile={profile}
          toTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} />;
      case 'Notices':
        return <Notices profile={profile} feed={noticeFeed} initialNotice={target?.kind === 'notice' ? target.id : undefined} />;
      case 'Notifications':
        return <Notifications profile={profile} feed={notificationFeed} onOpen={openNotification} />;
      case 'Admin':
        return admin && <>
          <EmployeeManagement profile={profile} />
          <Action label="View company attendance" onPress={() => navigate('Attendance')} />
          <Action secondary label="Live tracking" onPress={() => navigate('Live Tracking')} />
        </>;
      case 'Visits':
      case 'Chat':
        return null;
    }
  }

  return <View style={styles.screen}>
    <Header profile={profile} unread={notificationFeed.unread} navigate={navigate}
      settings={!admin && <Sharing tracking={tracking} compact />}
      signOut={() => { tracking.stop(); logout(); }} />
    {noticeFeed.cached && <View style={[styles.row, styles.status]}>
      <Icon name="clock" size={17} />
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>Offline or reconnecting · Showing last synced data</Text>
    </View>}
    {!admin && tracking.enabled && <View style={[styles.row, styles.status]}>
      <Icon name="gps" size={17} />
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>{tracking.message}</Text>
    </View>}
    {tab !== 'Notifications' && latest && <Pressable accessibilityRole="button"
      onPress={() => navigate('Notifications')} style={[styles.row, styles.banner]}>
      <Icon name="bell" size={19} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={type.link} accessibilityLiveRegion="polite">{latest.title}</Text>
        <Text numberOfLines={1} style={type.caption}>{latest.detail} · View notifications</Text>
      </View>
      <Icon name="arrow" size={18} />
    </Pressable>}
    {tab === 'Chat' && <Chat profile={profile} initialRoom={target && target.kind !== 'notice'
      ? { kind: target.kind, id: target.roomId } : undefined} />}
    <ScrollView ref={scroll} style={[styles.main, tab === 'Chat' && styles.hidden]}
      contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {tab !== 'Home' && tab !== 'Chat' && <Text accessibilityRole="header" style={type.title}>
        {tab === 'Admin' ? 'Employee management' : tab === 'Visits' && admin ? 'Admin visits' :
          tab === 'Expenses' && admin ? 'Employee Expenses' : tab}
      </Text>}
      {(tab === 'Visits' || tab === 'Notices') && sharing}
      {renderTabContent()}
      <StoreVisits profile={profile} visible={tab === 'Visits'} confirmedShift={tracking.confirmedShift} />
    </ScrollView>
    <BottomTabs admin={admin} tab={tab} navigate={navigate} unread={noticeFeed.unread ?? 0} />
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  main: { flex: 1 },
  hidden: { display: 'none' },
  content: { padding: space.lg, gap: space.lg, paddingBottom: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sharing: { minHeight: 48, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: colors.tint },
  status: { paddingHorizontal: space.xl, paddingVertical: space.sm, backgroundColor: colors.tint },
  statusText: { ...type.caption, color: colors.pressed, flex: 1, fontWeight: '600' },
  banner: { backgroundColor: colors.card, borderBottomColor: colors.border, borderBottomWidth: 1,
    paddingHorizontal: space.xl, paddingVertical: space.sm },
});

