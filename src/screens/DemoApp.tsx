import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { watchBanners, type Banner } from '../services/geofenceFeed';
import type { Profile } from '../types/account';
import type { FieldNotification } from '../types/notification';
import { useNotices } from '../services/notices';
import { useNotifications } from '../services/notifications';
import { useEmployeeReturns } from '../services/employeeReturns';
import type { Notice } from '../services/returnNotices';
import EmployeeReturnNotices from './EmployeeReturnNotices';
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
import { useChatKeyboard } from './useChatKeyboard';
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
    <Text style={type.body}>{tracking.message}</Text>
    {tracking.enabled && tracking.access === 'approximate' && <Text style={type.label}>
      Approximate location only · Android limits accuracy.
    </Text>}
    <Text style={type.caption}>{tracking.backgroundOn
      ? 'Your company admins can see your latest location, including while your screen is off.'
      : 'Sharing sends your latest location to company admins while FieldTrack is open during your shift.'}
      {' '}Updates are about five minutes apart and may include precise GPS coordinates and reported accuracy.
      Stop sharing here or check out to end sharing.</Text>
    <Action secondary label={tracking.enabled ? 'Stop live sharing' : 'Allow live sharing for this shift'}
      onPress={tracking.enabled ? tracking.stop : () => Alert.alert(
        'Share your location this shift?',
        'FieldTrack now shares up to six decimal places, which can pinpoint your location. About every five minutes while the app is open, your company admins can see your latest location, accuracy and fix time. FieldTrack uses it to check work zones. Android’s Approximate setting limits precision. Higher accuracy may use more battery. You can stop sharing here or check out. Background sharing requires separate approval.',
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Share this shift', onPress: () => tracking.enable() }],
      )} />
    {tracking.canEnableBackground && <Action secondary disabled={tracking.backgroundBusy}
      label="Allow background sharing for this shift"
      onPress={() => Alert.alert(
        'Share location in the background?',
        'During this shift, FieldTrack can send precise location, accuracy and fix time to company admins about every five minutes, even with the screen off or another app open. Android will show a persistent notification. This may use more battery. Select Allow all the time to continue. You can stop sharing here or check out.',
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
  const keyboard = useChatKeyboard(tab === 'Chat' || (!admin && tab === 'Expenses'));
  const [employee, setEmployee] = useState('');
  const [alertTarget, setAlertTarget] = useState<Banner>();
  const [banner, setBanner] = useState<Banner>();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    if (!profile.active) return;
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, [admin, profile.active]);
  useEffect(() => {
    setBanner(undefined);
    if (admin && foreground && profile.active) return watchBanners(profile, setBanner);
  }, [admin, foreground, profile.uid, profile.companyId, profile.active]);
  const [target, setTarget] = useState<FieldNotification>();
  const noticeFeed = useNotices(profile);
  const notificationFeed = useNotifications(profile, noticeFeed);
  const returns = useEmployeeReturns(profile, foreground);
  const [selectedReturn, setSelectedReturn] = useState<Notice>();
  const returnUnread = returns.unread.length;
  const returnBanner = !admin && foreground && returns.banner;

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [tab]);

  function navigate(next: Tab) {
    setTarget(undefined);
    setSelectedReturn(undefined);
    setEmployee('');
    setAlertTarget(undefined);
    setTab(next);
  }

  function selectReturn(item?: Notice) {
    if (item?.id === returns.banner?.id) returns.dismiss();
    setSelectedReturn(item);
    scroll.current?.scrollTo({ y: 0, animated: false });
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
        return <Dashboard profile={profile} navigate={navigate} returnUnread={returnUnread} onCheckout={tracking.stop}>{sharing}</Dashboard>;
      case 'Return Notices':
        return !admin && <EmployeeReturnNotices profile={profile} feed={returns} selected={selectedReturn} select={selectReturn} />;
      case 'Attendance':
        return admin ? <CompanyAttendance profile={profile} /> :
          <EmployeeAttendance profile={profile} onCheckout={tracking.stop}>{sharing}</EmployeeAttendance>;
      case 'Live Tracking':
        return admin && <LiveTracking key={profile.companyId} companyId={profile.companyId} foreground={foreground}
          target={alertTarget} onEmployee={uid => { navigate('Admin'); setEmployee(uid); }}
          toTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} />;
      case 'Expenses':
        return admin ? <CompanyExpenses profile={profile} /> : <EmployeeExpenses profile={profile}
          toTop={() => scroll.current?.scrollTo({ y: 0, animated: false })} />;
      case 'Notices':
        return <Notices profile={profile} feed={noticeFeed} initialNotice={target?.kind === 'notice' ? target.id : undefined} />;
      case 'Notifications':
        return <>
          {!admin && <Action icon="bell" secondary={!returnUnread}
            label={returnUnread ? 'Return Notices · ' + returnUnread + ' unread' : 'Return Notices'}
            onPress={() => navigate('Return Notices')} />}
          <Notifications profile={profile} feed={notificationFeed} onOpen={openNotification} />
        </>;
      case 'Admin':
        return admin && <>
          <EmployeeManagement profile={profile} initialUid={employee} />
          <Action label="View company attendance" onPress={() => navigate('Attendance')} />
          <Action secondary label="Live tracking" onPress={() => navigate('Live Tracking')} />
        </>;
      case 'Visits':
      case 'Chat':
        return null;
    }
  }

  return <View onLayout={keyboard.onLayout} style={[styles.screen, keyboard.overlap > 0 && { paddingBottom: keyboard.overlap }]}>
    <Header profile={profile} unread={notificationFeed.unread + returnUnread} navigate={navigate}
      settings={!admin && <Sharing tracking={tracking} compact />}
      signOut={() => { tracking.stop(); logout(); }} />
    {noticeFeed.cached && <View style={[styles.row, styles.status]}>
      <Icon name="clock" size={17} />
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>Offline or reconnecting · Showing last synced data</Text>
    </View>}
    {admin && foreground && banner && <Pressable accessibilityRole="button" style={[styles.row, styles.banner,
      { backgroundColor: colors.redTint }]} onPress={() => {
        navigate('Live Tracking');
        setAlertTarget(banner);
        setBanner(undefined);
        scroll.current?.scrollTo({ y: 0, animated: false });
      }}>
      <Icon name="bell" color={colors.red} />
      <Text style={[type.label, { flex: 1 }]} accessibilityLiveRegion="polite">{banner.name} is outside the assigned work zone.</Text>
      <Text style={type.link}>View</Text>
    </Pressable>}
    {!banner && (returnBanner || (tab !== 'Notifications' && latest)) && <Pressable accessibilityRole="button"
      onPress={() => {
        if (!returnBanner) return navigate('Notifications');
        navigate('Return Notices');
        selectReturn(returnBanner);
      }} style={[styles.row, styles.banner]}>
      <Icon name="bell" size={19} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={type.link} accessibilityLiveRegion="polite">
          {returnBanner ? returnBanner.kind === 'REMINDER' ? 'Return reminder' : 'New return notice' : latest?.title}</Text>
        <Text numberOfLines={1} style={type.caption}>
          {returnBanner ? (returnBanner.senderName || 'Company admin') + ' · View notice' : latest?.detail + ' · View notifications'}</Text>
      </View>
      <Icon name="arrow" size={18} />
    </Pressable>}
    {tab === 'Chat' && <Chat profile={profile} keyboardOpen={keyboard.open} initialRoom={target && target.kind !== 'notice'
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
    {!keyboard.open && <BottomTabs admin={admin} tab={tab} navigate={navigate} unread={noticeFeed.unread ?? 0} />}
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

