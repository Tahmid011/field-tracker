import React, { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import type { Profile } from '../types/account';
import { Action, Badge, Brand, Card, Detail, Icon, type IconName } from './controls';
import { colors, radius, space, type } from './theme';

export const routeIcons = {
  Home: 'home', Attendance: 'clock', Visits: 'store', Notices: 'notice', Chat: 'chat',
  'Live Tracking': 'gps', Admin: 'team', Notifications: 'bell', Expenses: 'calendar', 'Return Notices': 'bell',
} as const satisfies Record<string, IconName>;
export type Tab = keyof typeof routeIcons;
export type Navigate = (tab: Tab) => void;

function Count({ value }: { value: number }) {
  if (!value) return null;
  return <Text style={styles.count}>{value > 99 ? '99+' : value}</Text>;
}

export function Header({ profile, unread, navigate, signOut, settings }: {
  profile: Profile; unread: number; navigate: Navigate; signOut: () => void; settings: React.ReactNode;
}) {
  const [account, setAccount] = useState(false);
  const initials = profile.displayName.trim().split(/\s+/).slice(0, 2).map(name => name[0]).join('').toUpperCase();
  return <>
    <StatusBar barStyle="dark-content" />
    <View style={styles.header}>
      <Brand />
      <View style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Notifications, ${unread} unread`}
          onPress={() => navigate('Notifications')} style={styles.touch}>
          <Icon name="bell" color={colors.text} size={24} />
          <Count value={unread} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Profile, settings and sign out" style={styles.touch} onPress={() => setAccount(true)}>
          <View style={styles.avatar}><Text style={type.link}>{initials}</Text></View>
        </Pressable>
      </View>
    </View>
    <Sheet visible={account} close={() => setAccount(false)}>
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[type.heading, styles.fill]}>Profile &amp; settings</Text>
        <Pressable accessibilityRole="button" style={styles.close} onPress={() => setAccount(false)}>
          <Text style={type.link}>Close</Text>
        </Pressable>
      </View>
      <Card>
        <View style={styles.identity}>
          <View accessible={false} style={styles.largeAvatar}><Text style={styles.initials}>{initials}</Text></View>
          <View style={styles.fill}>
            <Text style={type.heading}>{profile.displayName}</Text>
            <Text style={type.body}>{profile.role === 'admin' ? 'Company admin' : 'Employee'}</Text>
          </View>
        </View>
        <Detail label="Email" value={profile.email} />
        {!!profile.phoneNumber && <Detail label="Phone" value={profile.phoneNumber} />}
        <Detail label="Company ID" value={profile.companyId} />
        {!!profile.employeeId && <Detail label="Employee ID" value={profile.employeeId} />}
        {!!profile.department && <Detail label="Department" value={profile.department} />}
        {!!profile.designation && <Detail label="Designation" value={profile.designation} />}
      </Card>
      <Pressable accessibilityRole="button" style={styles.menuRow}
        onPress={() => { setAccount(false); navigate('Notifications'); }}>
        <Icon name="bell" />
        <Text style={[type.label, styles.fill]}>Notifications</Text>
        {!!unread && <Badge label={`${unread} unread`} />}
        <Icon name="arrow" size={18} />
      </Pressable>
      {settings}
      <Action secondary label="Sign out" icon="logout" onPress={() => Alert.alert(
        'Sign out of FieldTrack?', 'You’ll need to sign in again to access your company account.',
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive',
          onPress: () => { setAccount(false); signOut(); } }],
      )} />
    </Sheet>
  </>;
}

function Sheet({ visible, close, children }: { visible: boolean; close: () => void; children: React.ReactNode }) {
  return <Modal visible={visible} transparent onRequestClose={close} statusBarTranslucent>
    <View style={styles.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={close} />
      <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent}>{children}</ScrollView>
    </View>
  </Modal>;
}

const extraTabs: Tab[] = ['Notices', 'Expenses', 'Live Tracking', 'Admin'];

export function BottomTabs({ admin, tab, navigate, unread }: {
  admin: boolean; tab: Tab; navigate: Navigate; unread: number;
}) {
  const [more, setMore] = useState(false);
  const tabs: (Tab | 'More')[] = ['Home', 'Attendance', 'Visits', 'Chat', admin ? 'More' : 'Notices'];
  return <>
    <View style={styles.bar}>
      {tabs.map(item => {
        const selected = item === 'More' ? extraTabs.includes(tab) : tab === item;
        const color = selected ? colors.primary : colors.muted;
        const count = item === 'More' || item === 'Notices' ? unread : 0;
        return <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected }}
          accessibilityLabel={count ? `${item}, ${count} unread notices` : item}
          style={styles.tab} onPress={() => item === 'More' ? setMore(true) : navigate(item)}>
          <View style={[styles.tabIcon, selected && { backgroundColor: colors.tint }]}>
            <Icon name={item === 'More' ? 'more' : routeIcons[item]} color={color} />
            <Count value={count} />
          </View>
          <Text style={[styles.tabText, { color }]}>{item}</Text>
        </Pressable>;
      })}
    </View>
    {admin && <Sheet visible={more} close={() => setMore(false)}>
      <Text style={type.heading}>More</Text>
      {extraTabs.map(item => <Pressable key={item} accessibilityRole="button" style={styles.menuRow}
        onPress={() => { setMore(false); navigate(item); }}>
        <Icon name={routeIcons[item]} />
        <Text style={[type.label, { flex: 1 }]}>{item === 'Admin' ? 'Admin · Employees' : item === 'Expenses' ? 'Employee Expenses' : item}</Text>
        {item === 'Notices' && unread > 0 && <Text style={type.link}>{unread} unread</Text>}
        <Icon name="arrow" size={18} color={colors.muted} />
      </Pressable>)}
    </Sheet>}
  </>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.card,
    paddingTop: (StatusBar.currentHeight ?? 0) + space.sm, paddingBottom: space.sm, paddingLeft: space.xl,
    // Leave room for the development client's floating menu on Android.
    paddingRight: __DEV__ ? 64 : space.md,
    borderBottomWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  touch: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 38, height: 38, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFEDD5', borderRadius: radius.pill },
  count: { position: 'absolute', top: 0, right: 0, minWidth: 18, paddingHorizontal: 4, lineHeight: 18, textAlign: 'center',
    fontWeight: '700', fontSize: 11, borderRadius: radius.pill, color: colors.card, backgroundColor: colors.red },
  bar: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: space.sm, paddingBottom: 30, backgroundColor: colors.card,
    borderTopWidth: 1, borderTopColor: colors.border },
  tab: { flex: 1, alignItems: 'center', minHeight: 54, gap: 2 },
  tabIcon: { width: 54, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  tabText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17,24,39,0.36)' },
  sheet: { flexGrow: 0, maxHeight: '90%', backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, overflow: 'hidden' },
  sheetContent: { padding: space.xl, gap: space.md, paddingBottom: 48 },
  fill: { flex: 1 },
  close: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  identity: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingBottom: space.md,
    borderBottomWidth: 1, borderColor: colors.border },
  largeAvatar: { minWidth: 54, minHeight: 54, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.pill, backgroundColor: colors.tint },
  initials: { ...type.heading, color: colors.primary },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
});
