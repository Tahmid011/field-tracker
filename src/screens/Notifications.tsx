import React, { useRef, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import { markNotificationRead, type useNotifications } from '../services/notifications';
import type { Profile } from '../types/account';
import type { FieldNotification } from '../types/notification';

const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

export default function Notifications({ profile, feed, onOpen }: {
  profile: Profile;
  feed: ReturnType<typeof useNotifications>;
  onOpen: (item: FieldNotification) => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const pending = useRef(false);
  const [count, setCount] = useState(25);

  async function read(item: FieldNotification, open = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(item.key);
    setFeedback('');
    try {
      if (!item.read) await markNotificationRead(profile, item);
      if (open) onOpen(item);
    } catch {
      setFeedback('Could not mark this notification as read. Check your connection and access, then retry.');
    } finally {
      pending.current = false;
      setBusy(undefined);
    }
  }

  return <>
    <Text style={styles.muted}>{feed.unread} unread · In-app notifications</Text>
    <Text style={styles.muted}>New messages and published company notices appear here while FieldTrack is open and sync when you return.</Text>
    {feed.loading && <Text style={styles.muted}>Syncing notifications…</Text>}
    {feed.error && <View style={styles.card}>
      <Text accessibilityRole="alert">Some notifications could not be loaded.</Text>
      <Button title="Retry notifications" onPress={feed.retry} />
    </View>}
    {!!feedback && <Text accessibilityRole="alert" style={styles.feedback}>{feedback}</Text>}
    {!feed.loading && !feed.error && !feed.items.length && <Text style={styles.muted}>No notifications yet.</Text>}
    {feed.items.slice(0, count).map(item => <View key={item.key} style={[styles.card, !item.read && styles.unread]}>
      <View style={styles.row}>
        <Text style={styles.title}>{item.title}</Text>
        <Text style={item.read ? styles.muted : styles.badge}>{item.read ? 'Read' : 'Unread'}</Text>
      </View>
      <Text style={styles.muted}>{item.detail}</Text>
      <Text style={styles.muted}>{time.format(item.createdAt.toDate())}</Text>
      <Button title={item.kind === 'notice' ? 'Open notice' : 'Open chat'} disabled={!!busy}
        onPress={() => void read(item, true)} />
      {!item.read && <Button title={busy === item.key ? 'Saving…' : 'Mark as read'} disabled={!!busy}
        onPress={() => void read(item)} />}
    </View>)}
    {count < feed.items.length && <Button title="Show older notifications" onPress={() => setCount(value => value + 25)} />}
  </>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderColor: '#e6ecf4', borderWidth: 1, borderRadius: 14, padding: 14, gap: 6, marginBottom: 10 },
  unread: { borderColor: '#8eb3f6', backgroundColor: '#f7faff' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: '#0e1932', fontSize: 16, fontWeight: '800', flex: 1 },
  muted: { color: '#5d6e86', fontSize: 13, marginBottom: 5 },
  badge: { color: '#2057c4', fontWeight: '800', backgroundColor: '#e4edff', padding: 5, borderRadius: 6 },
  feedback: { color: '#9b2a25', marginBottom: 10 },
});
