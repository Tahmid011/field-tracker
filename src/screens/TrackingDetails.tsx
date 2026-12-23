import React, { useEffect, useState } from 'react';
import { FlatList, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Action, Badge, Card, Detail, Feedback, Person } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import { externalMapUrl, pointDetails, type TrackingRow } from '../services/trackingRoster';
import { dhaka, duration, indicators, type Status } from '../services/geofenceMonitoring';
import { watchLatestAttendance } from '../services/geofenceFeed';
import { useReturnNotices } from '../services/returnNotices';
import ReturnNoticeAction from './ReturnNoticeAction';
import type { ZoneFeed } from '../services/zones';
import { ZonePreview, zoneDescription } from './WorkZonePreview';

export function ZoneBadge({ status }: { status: Status }) {
  const { color, label } = indicators[status];
  return <View style={[styles.badge, status === 'OUTSIDE' && { backgroundColor: colors.redTint }]}>
    <View style={[styles.dot, { backgroundColor: color }]} />
    <Text style={[type.label, { fontSize: 12 }, status === 'OUTSIDE' && { color: colors.red }]}>{label}</Text>
  </View>;
}

export function EmployeeSummary({ row, now }: { row: TrackingRow; now: number }) {
  const { employee, status, point, zone } = row;
  return <>
    <Person name={employee.displayName} employeeId={employee.employeeId}>
      <Badge label={status} success={status === 'Live'} neutral={status !== 'Live'} />
    </Person>
    <View style={styles.line}>
      <ZoneBadge status={zone?.status ?? 'UNKNOWN'} />
      {zone?.status === 'OUTSIDE' && <Text style={[type.label, { color: colors.red }]}>
        {duration(zone.state?.confirmedAt, now)} since confirmation</Text>}
    </View>
    <Text style={type.caption}>{!employee.active ? 'Account disabled' : row.stopped ? 'Sharing stopped'
      : point ? 'Last report · ' + dhaka(point.updatedAt) : 'No location available'}</Text>
  </>;
}

type Details = {
  now: number; onMap: (uid: string) => void; onEmployee: (uid: string) => void;
  assigned: ZoneFeed; retry: () => void;
};

function TrackingDetails({ row, now, onMap, onEmployee, assigned, retry }: Details & { row: TrackingRow }) {
  const { employee, point, zone } = row;
  const [attendance, setAttendance] = useState('Checking…');
  const [error, setError] = useState(false);
  const [expanded, expand] = useState(false);
  const [preview, select] = useState('');
  const active = assigned.records.find(item => item.id === preview);
  const state = zone?.state;
  const notices = useReturnNotices(employee.companyId, state?.incidentId ? [state.incidentId] : []);
  useEffect(() => watchLatestAttendance(employee, setAttendance), [employee.companyId, employee.uid]);
  async function open() {
    setError(false);
    if (!point || point.expiresAt.toMillis() <= Date.now()) return;
    try { await Linking.openURL(externalMapUrl(point)); }
    catch { setError(true); }
  }
  return <Card>
    <EmployeeSummary row={row} now={now} />
    <Detail label="Attendance" value={attendance} />
    <Detail label="Location sharing" value={row.stopped ? 'Stopped' : !employee.active ? 'Disabled'
      : !point ? 'No current report' : row.status === 'Live' ? 'Live' : 'Last known · stale'} />
    {point && <>
      <Detail label="Coordinates" value={pointDetails(point).coordinates} />
      <Detail label="GPS fix · Dhaka" value={dhaka(point.fixAt)} />
      <Detail label={point.fixAt ? 'Location age' : 'Report age'} value={duration(point.fixAt ?? point.updatedAt, now)} />
      <Detail label={point.permissionAccuracy ? 'Reported accuracy' : 'Stored accuracy'} value={pointDetails(point).accuracy} />
      {point.permissionAccuracy === 'approximate' && <Feedback>Approximate location permission. This position may cover a wide area.</Feedback>}
      {!point.permissionAccuracy && <Text style={type.caption}>Older report. Coordinates and accuracy may have been rounded.</Text>}
      {point.accuracy > 200 && <Feedback>Low accuracy. This fix cannot reliably establish zone membership.</Feedback>}
    </>}
    {zone?.status === 'UNKNOWN' && <Feedback>GPS is stale, uncertain or awaiting confirmation. A current exit cannot be confirmed.</Feedback>}
    {zone?.status === 'PENDING_EXIT' && <Feedback>Waiting for another reliable reading before confirming an exit.</Feedback>}
    {!!(state?.incidentId || state?.pendingAt) && <>
      <Detail label="First outside" value={dhaka(state.firstOutsideAt ?? state.pendingAt)} />
      {state.incidentId && <>
        <Detail label="Confirmed outside" value={dhaka(state.confirmedAt)} />
        {zone?.status !== 'OUTSIDE' && <>
          <Detail label="Elapsed since confirmation" value={duration(state.confirmedAt, now)} />
          <Text style={type.caption}>Incident open · confirmation suspended. Elapsed time includes GPS gaps.</Text>
        </>}
      </>}
    </>}
    <ReturnNoticeAction key={state?.incidentId} row={row} now={now} feed={notices} />
    <Text style={type.label}>Assigned active zones</Text>
    {assigned.state === 'error' ? <Action secondary label="Retry assignments" onPress={retry} />
      : assigned.state !== 'ready' ? <Feedback tone="loading">Waiting for verified assignments…</Feedback>
      : <Text style={type.body}>{assigned.records.map(z => z.name).join(', ') || 'No active boundaries available.'}</Text>}
    {!!assigned.invalid && <Text style={type.caption}>Some boundaries could not be verified.</Text>}
    <Action label="View on Map" icon="pin" disabled={!point} onPress={() => onMap(employee.uid)} />
    <Action secondary label={expanded ? 'Hide Assigned Zones' : 'View Assigned Zones'}
      disabled={!assigned.records.length} onPress={() => expand(!expanded)} />
    {expanded && assigned.records.map(z => <Pressable key={z.id} accessibilityRole="button"
      style={styles.item} onPress={() => select(z.id)}>
      <Text style={type.link}>{z.name} · Preview</Text><Text style={type.caption}>{zoneDescription(z)}</Text>
    </Pressable>)}
    {active && <ZonePreview zone={active} close={() => select('')} />}
    <Action secondary label="Employee Details" icon="team" onPress={() => onEmployee(employee.uid)} />
    {point && <Action secondary icon="pin" label="Open last point in Maps" onPress={() => void open()} />}
    {error && <Feedback tone="error">Could not open a maps app.</Feedback>}
  </Card>;
}

export default function TrackingSheet({ rows, select, ...props }: Details & {
  rows: TrackingRow[]; select: (ids: string[]) => void;
}) {
  const close = () => select([]);
  if (!rows.length) return null;
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={styles.overlay}>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" style={StyleSheet.absoluteFill} onPress={close} />
      <View style={styles.sheet}>
        {rows.length === 1 ? <ScrollView keyboardShouldPersistTaps="handled">
          <TrackingDetails key={rows[0].employee.uid} row={rows[0]} {...props} />
        </ScrollView> : <>
          <Text style={type.heading}>{rows.length} employees nearby</Text>
          <FlatList data={rows} keyExtractor={row => row.employee.uid}
            renderItem={({ item }) => <Pressable accessibilityRole="button" style={styles.item}
              onPress={() => select([item.employee.uid])}>
              <EmployeeSummary row={item} now={props.now} />
            </Pressable>} />
        </>}
        <Action secondary label="Close" onPress={close} />
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  badge: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvas, borderRadius: radius.pill,
    paddingVertical: space.xs, paddingHorizontal: space.sm, gap: space.xs },
  dot: { width: 10, height: 10, borderRadius: 5 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17,24,39,0.38)' },
  sheet: { maxHeight: '85%', backgroundColor: colors.card, borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg, padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  item: { gap: space.sm, paddingVertical: space.md, borderBottomWidth: 1, borderColor: colors.border },
});
