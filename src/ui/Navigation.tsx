import React, { useState } from 'react';
import { Modal, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import type { Profile } from '../types/account';
import { Action, Brand, Icon, type IconName } from './controls';
import { colors, radius, space, type } from './theme';

export const routeIcons = {
  Home: 'home', Attendance: 'clock', Visits: 'store', Notices: 'notice', Chat: 'chat',
  'Live Tracking': 'gps', Admin: 'team', Notifications: 'bell',
} as const satisfies Record<string, IconName>;
export type Tab = keyof typeof routeIcons;
export type Navigate = (tab: Tab) => void;

function Count({ value }: { value: number }) {
  if (!value) return null;
  return <Text style={styles.count}>{value > 99 ? '99+' : value}</Text>;
}

export function Header({ profile, unread, navigate, signOut }: {
  profile: Profile; unread: number; navigate: Navigate; signOut: () => void;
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
        <Pressable accessibilityRole="button" accessibilityLabel="Account and sign out" style={styles.touch} onPress={() => setAccount(true)}>
          <View style={styles.avatar}><Text style={type.link}>{initials}</Text></View>
        </Pressable>
      </View>
    </View>
    <Sheet visible={account} close={() => setAccount(false)}>
      <Text style={type.heading}>{profile.displayName}</Text>
      <Text style={type.body}>{profile.role === 'admin' ? 'Company admin' : 'Employee'} · {profile.email}</Text>
      <Action secondary label="Sign out" icon="logout" onPress={() => { setAccount(false); signOut(); }} />
    </Sheet>
  </>;
}

function Sheet({ visible, close, children }: { visible: boolean; close: () => void; children: React.ReactNode }) {
  return <Modal visible={visible} transparent onRequestClose={close} statusBarTranslucent>
    <View style={styles.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={close} />
      <View style={styles.sheet}>{children}</View>
    </View>
  </Modal>;
}

const extraTabs: Tab[] = ['Notices', 'Live Tracking', 'Admin'];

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
        <Text style={[type.label, { flex: 1 }]}>{item === 'Admin' ? 'Admin · Employees' : item}</Text>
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
  sheet: { backgroundColor: colors.card, padding: space.xxl, gap: space.md, paddingBottom: 44,
    borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
});
