import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { markNotificationRead, type useNotifications } from '../services/notifications';
import type { Profile } from '../types/account';
import type { FieldNotification } from '../types/notification';
import { Action, Badge, Card, Feedback, Icon } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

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
    <View style={styles.row}>
      <Text accessibilityRole="header" style={styles.heading}>{profile.role === 'employee' ? 'Chats and company notices' : 'In-app history'}</Text>
      <Badge label={`${feed.unread} unread`} neutral={!feed.unread} />
    </View>
    {feed.loading && <Feedback tone="loading">{feed.items.length
      ? 'Showing last synced notifications. Reconnecting…' : 'Syncing notifications…'}</Feedback>}
    {feed.error && <Card>
      <Feedback tone="error">Some notifications could not be loaded.</Feedback>
      <Action secondary label="Retry notifications" onPress={feed.retry} />
    </Card>}
    {!!feedback && <Feedback tone="error">{feedback}</Feedback>}
    {!feed.loading && !feed.error && !feed.items.length && <Card style={styles.empty}>
      <Icon name="bell" size={32} />
      <Text style={type.heading}>{profile.role === 'employee' ? 'No chats or company notices yet' : 'No notifications yet'}</Text>
      <Text style={styles.help}>Messages and company notices appear here while FieldTrack is open and sync when you return.</Text>
    </Card>}
    {feed.items.slice(0, count).map(item => <Card key={item.key} style={!item.read && styles.unread}>
      <View style={styles.row}>
        <Icon name={item.kind === 'notice' ? 'notice' : 'chat'} color={item.read ? colors.muted : colors.primary} />
        <Text style={styles.detail}>{item.detail}</Text>
        <Badge label={item.read ? 'Read' : 'Unread'} neutral={item.read} />
      </View>
      <View style={styles.message}>
        <Text style={item.read ? styles.readTitle : type.heading}>{item.title}</Text>
        <Text style={type.caption}>{time.format(item.createdAt.toDate())}</Text>
      </View>
      <View style={styles.actions}>
        <View style={styles.action}>
          <Action label={item.kind === 'notice' ? 'Open notice' : 'Open chat'} secondary={item.read} disabled={!!busy}
            onPress={() => void read(item, true)} />
        </View>
        {!item.read && <View style={styles.action}>
          <Action secondary label={busy === item.key ? 'Saving…' : 'Mark as read'} disabled={!!busy}
            onPress={() => void read(item)} />
        </View>}
      </View>
    </Card>)}
    {count < feed.items.length && <Action secondary label="Show older notifications" onPress={() => setCount(value => value + 25)} />}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  heading: { ...type.heading, flex: 1 },
  detail: { ...type.caption, flex: 1 },
  empty: { alignItems: 'center', paddingVertical: space.xxl },
  help: { ...type.body, textAlign: 'center' },
  unread: { borderLeftWidth: 4, borderLeftColor: colors.primary },
  message: { gap: space.xs },
  readTitle: { ...type.heading, fontWeight: '500' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  action: { flexGrow: 1, flexBasis: 144 },
});
