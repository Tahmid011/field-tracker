import React, { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { attendanceDay, attendanceTimeZone } from '../services/attendance';
import { useAdminSummary } from '../services/useAdminSummary';
import type { Profile } from '../types/account';
import { Action, Badge, Card, Icon, type IconName } from '../ui/controls';
import { routeIcons, type Navigate, type Tab } from '../ui/Navigation';
import { colors, radius, space, type } from '../ui/theme';
import { EmployeeAttendance } from './Attendance';
import { MyWorkZones } from './WorkZonePreview';

const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: attendanceTimeZone, weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
});
const time = new Intl.DateTimeFormat('en-US', { timeZone: attendanceTimeZone, hour: 'numeric', minute: '2-digit' });

function Shortcuts({ admin, navigate }: { admin: boolean; navigate: Navigate }) {
  const actions: [Tab, string][] = admin
    ? [['Admin', 'Employees'], ['Live Tracking', 'Live tracking'], ['Notices', 'Notices'], ['Chat', 'Messages']]
    : [['Visits', 'New visit'], ['Attendance', 'History'], ['Notices', 'Notices'], ['Chat', 'Messages']];
  return <View style={{ gap: space.md }}>
    <Text style={type.heading}>Quick actions</Text>
    <View style={styles.actions}>
      {actions.map(([tab, label]) => <Pressable key={tab} accessibilityRole="button" onPress={() => navigate(tab)}
        style={({ pressed }) => [styles.shortcut, pressed && { backgroundColor: colors.tint }]}>
        <View style={styles.tile}><Icon name={routeIcons[tab]} /></View>
        <Text style={styles.shortcutText}>{label}</Text>
      </Pressable>)}
    </View>
    <Action secondary icon="calendar" label={admin ? 'Employee Expenses' : 'Expenses'} onPress={() => navigate('Expenses')} />
  </View>;
}

function Metric({ label, value, icon, open }: {
  label: string; value?: number; icon: IconName; open: () => void;
}) {
  return <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => [styles.flex, pressed && { opacity: 0.7 }]}>
    <Card style={styles.metric}>
      <View style={styles.row}>
        <Text style={styles.number}>{value ?? '—'}</Text>
        <View style={styles.tile}><Icon name={icon} size={20} /></View>
      </View>
      <Text style={type.label}>{label}</Text>
    </Card>
  </Pressable>;
}

function AdminSummary({ profile, day, now, navigate }: { profile: Profile; day: string; now: number; navigate: Navigate }) {
  const { employees, active, attendance, visits, sharing, failed, retry } = useAdminSummary(profile, day, now);
  const segments = attendance ? [
    { label: 'On shift', value: attendance.onShift, color: colors.green },
    { label: 'Checked out', value: attendance.finished, color: colors.accent },
    { label: 'No check-in', value: attendance.missing, color: '#CBD5E1' },
  ] : [];

  return <>
    {failed ? <Card>
      <Text accessibilityRole="alert" style={type.error}>Some company data could not load.</Text>
      <Action label="Retry" secondary onPress={retry} />
    </Card> : (!attendance || !visits || sharing === undefined) && <Text style={type.body}>Syncing company data…</Text>}
    <View style={{ gap: space.md }}>
      <View style={styles.row}>
        <Metric label="Employees" icon="team" value={employees?.length} open={() => navigate('Admin')} />
        <Metric label="Active accounts" icon="check" value={active?.length} open={() => navigate('Admin')} />
      </View>
      <View style={styles.row}>
        <Metric label="Visits today" icon="store" value={visits?.length} open={() => navigate('Visits')} />
        <Metric label="Live locations" icon="gps" value={sharing} open={() => navigate('Live Tracking')} />
      </View>
    </View>
    <Card>
      <View style={styles.row}>
        <Text style={[type.heading, styles.flex]}>Today’s attendance</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => navigate('Attendance')}>
          <Text style={type.link}>View all</Text>
        </Pressable>
      </View>
      {attendance && (attendance.total ? <>
        <Text style={type.body}>{attendance.total - attendance.missing} of {attendance.total} active employees checked in</Text>
        <View style={styles.bar}>
          {segments.map(item => item.value > 0 && <View key={item.label} style={{ flex: item.value, backgroundColor: item.color }} />)}
        </View>
        <View style={styles.row}>
          {segments.map(item => <View key={item.label} style={styles.flex}>
            <View style={styles.stat}>
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <Text style={type.heading}>{item.value}</Text>
            </View>
            <Text style={type.caption}>{item.label}</Text>
          </View>)}
        </View>
      </> : <Text style={type.body}>No active employee accounts.</Text>)}
    </Card>
    <Shortcuts admin navigate={navigate} />
    <Card>
      <View style={styles.row}>
        <Text style={[type.heading, styles.flex]}>Field activity</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => navigate('Visits')}><Text style={type.link}>View visits</Text></Pressable>
      </View>
      {visits?.length === 0 && <Text style={type.body}>No store visits recorded today.</Text>}
      {visits?.slice(0, 3).map(visit => <View key={visit.id} style={styles.row}>
        <View style={styles.tile}><Icon name="pin" size={20} /></View>
        <View style={styles.flex}>
          <Text style={type.label}>{visit.storeName}</Text>
          <Text style={type.caption}>{visit.employeeName || visit.employeeId || 'Name unavailable'}</Text>
        </View>
        <Text style={type.caption}>{time.format(visit.createdAt.toDate())}</Text>
      </View>)}
    </Card>
  </>;
}

export default function Dashboard({ profile, navigate, onCheckout, children, returnUnread }: {
  profile: Profile; navigate: Navigate; onCheckout: () => void; children?: React.ReactNode; returnUnread?: number;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 15000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const day = attendanceDay();
  const admin = profile.role === 'admin';
  return <View style={styles.dashboard}>
    <View style={{ gap: space.xs }}>
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[type.title, styles.flex]}>Hello, {profile.displayName}</Text>
        <Badge label={admin ? 'Admin' : 'Employee'} />
      </View>
      <View style={styles.stat}>
        <Icon name="calendar" size={16} color={colors.muted} />
        <Text style={type.body}>{date.format(now)} · Dhaka</Text>
      </View>
    </View>
    {admin ? <AdminSummary key={day} profile={profile} day={day} now={now} navigate={navigate} /> : <>
      <EmployeeAttendance profile={profile} onCheckout={onCheckout} dashboard />
      <Pressable accessibilityRole="button" onPress={() => navigate('Return Notices')} style={styles.inbox}>
        <View style={styles.tile}><Icon name="bell" /></View>
        <Text style={[type.heading, styles.flex]}>Return Notices</Text>
        {!!returnUnread && <Badge label={returnUnread + ' unread'} danger />}
        <Icon name="chevron" size={18} />
      </Pressable>
      <Shortcuts admin={false} navigate={navigate} />
      <MyWorkZones key={profile.companyId + '/' + profile.uid} profile={profile} />
      {children}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  dashboard: { gap: space.xl },
  inbox: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md,
    backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  metric: { gap: space.sm, borderRadius: radius.md },
  number: { ...type.title, fontSize: 30, fontVariant: ['tabular-nums'], flexShrink: 1 },
  tile: { width: 36, height: 36, backgroundColor: colors.tint, justifyContent: 'center', alignItems: 'center', borderRadius: radius.sm },
  bar: { flexDirection: 'row', height: 10, borderRadius: radius.pill, overflow: 'hidden', gap: 2 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  actions: { flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.card },
  shortcut: { flex: 1, alignItems: 'center', paddingVertical: space.md, gap: space.sm, borderRadius: radius.md },
  shortcutText: { ...type.label, fontSize: 12, textAlign: 'center' },
});
