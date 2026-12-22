import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { dhaka } from '../services/geofenceMonitoring';
import { employeeMatches, outcomeLabel, watchNoticePage, watchOutcomes,
  type DeliveryFilter, type HistoryPage, type Outcome } from '../services/returnHistory';
import { useReturnNotices } from '../services/returnNotices';
import type { TrackingRow } from '../services/trackingRoster';
import { Action, Badge, Card, Detail, Feedback, Field, FilterChip, Person } from '../ui/controls';
import { colors, space, type } from '../ui/theme';
import { ReminderAction } from './ReturnNoticeAction';

type Props = {
  companyId: string; rows: TrackingRow[]; now: number; toTop: () => void;
};
const filters = { ALL: 'All', SENT: 'Sent', READ: 'Read', ACKNOWLEDGED: 'Acknowledged' };

export default function ReturnNoticeHistory(props: Props) {
  const [text, search] = useState('');
  const [uid, choose] = useState('');
  const [status, filter] = useState<DeliveryFilter>('ALL');
  const [attempt, retry] = useState(0);
  const matches = employeeMatches(props.rows, text);
  const selected = props.rows.find(r => r.employee.uid === uid)?.employee;
  return <>
    <Text style={type.caption}>Private notices and manual reminders · Asia/Dhaka</Text>
    {uid ? <FilterChip selected label={(selected?.displayName || 'Employee') + ' · Clear filter'} onPress={() => choose('')} />
      : <Field label="Find employee" value={text} onChangeText={search} placeholder="Search name or employee ID, then select" />}
    {!!text.trim() && !uid && <Card>
      {!matches.length && <Text style={type.caption}>No matching employee in the current roster.</Text>}
      {matches.map(({ employee }) => <Pressable accessibilityRole="button" key={employee.uid} style={styles.result}
        onPress={() => { choose(employee.uid); search(''); }}>
        <Text style={type.link}>{employee.displayName} · {employee.employeeId || 'ID unavailable'}</Text>
      </Pressable>)}
      {!!matches.length && <Text style={type.caption}>Select a match to filter all pages. Narrow your search for more matches.</Text>}
    </Card>}
    <View style={styles.line}>
      {(Object.keys(filters) as DeliveryFilter[]).map(key => <FilterChip key={key} label={filters[key]}
        selected={status === key} onPress={() => filter(key)} />)}
    </View>
    <Pages key={JSON.stringify([props.companyId, uid, status, attempt])} {...props} uid={uid} status={status}
      retry={() => retry(n => n + 1)} />
  </>;
}

function Pages({ companyId, rows, now, toTop, uid, status, retry }: Props & {
  uid: string; status: DeliveryFilter; retry: () => void;
}) {
  const [cursors, setCursors] = useState<QueryDocumentSnapshot[]>([]);
  const [page, show] = useState<HistoryPage>();
  const [outcomes, setOutcomes] = useState<Map<string, Outcome>>();
  const [failed, fail] = useState(false);
  const cursor = cursors[cursors.length - 1];
  useEffect(() => watchNoticePage(companyId, uid, status, cursor, show, () => fail(true)),
    [companyId, uid, status, cursor]);
  const items = page?.items ?? [];
  const ids = JSON.stringify([...new Set(items.map(n => n.incidentId))].sort());
  useEffect(() => {
    setOutcomes(undefined);
    if (ids !== '[]') return watchOutcomes(companyId, JSON.parse(ids), setOutcomes, () => fail(true));
  }, [companyId, ids]);

  const roster = new Map(rows.map(r => [r.employee.uid, r]));
  const visible = new Map(items.map(n => [n.id, n]));
  // A status filter or page boundary may separate a reminder from its original.
  const missing = items.filter(n => !visible.has(n.incidentId) && outcomes?.get(n.incidentId)?.resolution === null &&
    roster.get(n.employeeUid)?.zone?.state?.incidentId === n.incidentId).map(n => n.incidentId);
  const originals = useReturnNotices(companyId, missing);

  function change(next: QueryDocumentSnapshot[]) {
    show(undefined);
    setOutcomes(undefined);
    setCursors(next);
    toTop();
  }

  if (failed) return <>
    <Feedback tone="error">Could not verify notice history. Check your connection and company access.</Feedback>
    <Action label="Retry history" secondary onPress={retry} />
  </>;
  if (!page) return <Feedback tone="loading">Loading return notices…</Feedback>;
  return <>
    {!items.length && <Feedback>No notices on this page.</Feedback>}
    {originals.failed && <Action secondary label="Retry reminder status" onPress={originals.retry} />}
    {items.map(item => {
      const row = roster.get(item.employeeUid);
      const event = outcomes?.get(item.incidentId);
      const outcome = outcomeLabel(event, item);
      const original = visible.get(item.incidentId) ?? originals.records?.get(item.incidentId);
      const latest = original && (original.lastReminderSequence ?? 0) === item.sequence;
      return <Card key={item.id}>
        <Person name={item.employeeName || row?.employee.displayName || 'Former employee'}
          employeeId={item.employeeId || row?.employee.employeeId} />
        <View style={styles.line}>
          <Badge label={item.kind === 'REMINDER' ? 'Reminder ' + item.sequence : 'Initial notice'} neutral />
          <Badge label={filters[item.status]} success={item.status === 'ACKNOWLEDGED'} />
        </View>
        <Text selectable style={styles.message}>{item.message}</Text>
        <Detail label="Sender" value={item.senderName || 'Company admin · ' + item.sentBy} />
        <Detail label="Sent" value={dhaka(item.sentAt)} />
        <Detail label="Read" value={item.readAt ? dhaka(item.readAt) : 'Pending'} />
        <Detail label="Acknowledged" value={item.acknowledgedAt ? dhaka(item.acknowledgedAt) : 'Pending'} />
        <Detail label="Incident" value={outcomes ? outcome : 'Verifying…'} />
        {outcome === 'Returned' && <Detail label="Returned at" value={dhaka(event?.returnedAt ?? undefined)} />}
        {outcome === 'Monitoring ended' && <Detail label="Ended at" value={dhaka(event?.resolvedAt)} />}
        {outcome === 'Open' && latest && row && row.zone?.state?.incidentId === item.incidentId &&
          <ReminderAction initial={original} row={row} now={now} />}
      </Card>;
    })}
    {(cursor || page.next) && <View style={styles.line}>
      <FilterChip label="Previous" selected={false} disabled={!cursor} onPress={() => change(cursors.slice(0, -1))} />
      <Text style={type.label}>Page {cursors.length + 1}</Text>
      <FilterChip label="Next" selected={false} disabled={!page.next}
        onPress={() => { if (page.next) change([...cursors, page.next]); }} />
    </View>}
  </>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  message: { ...type.body, lineHeight: 26 },
  result: { paddingVertical: space.sm, borderBottomWidth: 1, borderColor: colors.border },
});
