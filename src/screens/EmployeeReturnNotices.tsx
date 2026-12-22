import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { previousReturns, type EmployeeReturns } from '../services/employeeReturns';
import { dhaka } from '../services/geofenceMonitoring';
import type { Notice } from '../services/returnNotices';
import type { Profile } from '../types/account';
import { Action, Badge, Card, Feedback, FilterChip, Icon } from '../ui/controls';
import { colors, space, type } from '../ui/theme';
import { MyWorkZones } from './WorkZonePreview';

type Props = {
  profile: Profile; feed: EmployeeReturns; selected?: Notice;
  select: (item?: Notice) => void;
};

function delivery(item: Notice, feed: EmployeeReturns) {
  const receipt = feed.receipts.get(item.id);
  const status = item.status === 'ACKNOWLEDGED' ? item.status : receipt?.status ?? item.status;
  return { receipt, status, sender: item.senderName || receipt?.senderName || 'Company admin' };
}

function NoticeDetails({ profile, feed, selected: item, select }: Props & { selected: Notice }) {
  const { receipt, status, sender } = delivery(item, feed);
  const acknowledged = status === 'ACKNOWLEDGED';
  useEffect(() => {
    if (!receipt && (item.status === 'SENT' || !item.senderName)) feed.request(item, 'read');
  }, [item.id]);
  return <>
    <Card>
      <View style={styles.row}>
        <Icon name="bell" />
        <Text style={[type.heading, styles.fill]}>{sender}</Text>
        <Badge label={acknowledged ? 'Acknowledged' : status === 'READ' ? 'Read' : 'Unread'} success={acknowledged} />
      </View>
      {item.kind === 'REMINDER' && <Text style={type.link}>Reminder {item.sequence}</Text>}
      <Text style={type.caption}>{dhaka(item.sentAt)} · Dhaka</Text>
      <Text selectable style={styles.message}>{item.message}</Text>
      <Text style={type.caption}>Acknowledging confirms you received this message. Your return to the zone is verified separately.</Text>
      {receipt?.failed ? <>
        <Feedback tone="error">Receipt not confirmed. It will retry when the connection returns.</Feedback>
        <Action secondary label="Retry receipt" onPress={feed.retryReceipts} />
      </> : receipt?.busy ? <Feedback tone="loading">Saving receipt…</Feedback>
        : acknowledged ? <Feedback tone="success">You acknowledged this return notice.</Feedback> : null}
      {!acknowledged && <Action label="Acknowledge" icon="check"
        disabled={status !== 'READ' || !!receipt?.busy || !!receipt?.failed}
        onPress={() => feed.request(item, 'acknowledge')} />}
      <MyWorkZones profile={profile} label="View My Zone" />
    </Card>
    <Action secondary label="Back to inbox" onPress={() => select()} />
  </>;
}

type Page = Awaited<ReturnType<typeof previousReturns>>;

export default function EmployeeReturnNotices(props: Props) {
  const { profile, feed, selected, select } = props;
  const [previous, showPrevious] = useState(false);
  const [pages, setPages] = useState<Page[]>([]);
  const [index, go] = useState(0);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const page = pages[index];
  const cursor = pages[index - 1]?.next;
  useEffect(() => {
    if (!feed.current || !previous || page) return;
    let active = true;
    setFailed(false);
    previousReturns(profile, cursor).then(result => {
      if (active) setPages(old => [...old, result]);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [previous, page, cursor, attempt, feed.current, profile.uid, profile.companyId]);

  if (feed.failed) return <>
    <Feedback tone="error">Unable to verify your inbox. Check your connection and company access.</Feedback>
    <Action secondary label="Retry inbox" onPress={feed.retry} />
  </>;
  if (!feed.current) return <Feedback tone="loading">Connecting to your private inbox…</Feedback>;
  if (selected) return <NoticeDetails key={selected.id} {...props} selected={selected} />;

  const items = previous ? page?.items : feed.unread;
  return <>
    <View style={styles.row}>
      <FilterChip label={'Unread · ' + feed.unread.length} selected={!previous} onPress={() => showPrevious(false)} />
      <FilterChip label="Read notices" selected={previous} onPress={() => {
        if (!previous) { setPages([]); go(0); showPrevious(true); }
      }} />
    </View>
    {previous && failed ? <>
      <Feedback tone="error">Could not load read notices.</Feedback>
      <Action secondary label="Retry" onPress={() => retry(n => n + 1)} />
    </> : !items ? <Feedback tone="loading">Loading notices…</Feedback>
      : !items.length ? <Feedback>{previous ? 'No read notices yet.' : 'No unread return notices.'}</Feedback>
      : items.map(item => {
        const { status, sender } = delivery(item, feed);
        return <Pressable key={item.id} accessibilityRole="button" onPress={() => select(item)}>
          <Card style={status === 'SENT' && styles.unread}>
            <View style={styles.row}>
              <Text numberOfLines={1} style={[type.label, styles.fill]}>{sender}</Text>
              <Badge label={status === 'SENT' ? 'Unread' : status === 'READ' ? 'Read' : 'Acknowledged'}
                success={status === 'ACKNOWLEDGED'} neutral={status === 'READ'} />
              <Icon name="chevron" size={16} />
            </View>
            {item.kind === 'REMINDER' && <Text style={type.link}>Reminder {item.sequence}</Text>}
            <Text numberOfLines={2} style={type.body}>{item.message}</Text>
            <Text style={type.caption}>{dhaka(item.sentAt)} · Dhaka</Text>
          </Card>
        </Pressable>;
      })}
    {previous && (index > 0 || !!page?.next) && <View style={styles.row}>
      <FilterChip label="Newer" selected={false} disabled={!index} onPress={() => { setFailed(false); go(index - 1); }} />
      <Text style={type.label}>Page {index + 1}</Text>
      <FilterChip label="Older" selected={false} disabled={!page?.next} onPress={() => go(index + 1)} />
    </View>}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  fill: { flex: 1 },
  message: { ...type.body, fontSize: 17, lineHeight: 28 },
  unread: { borderLeftWidth: 4, borderLeftColor: colors.primary },
});
