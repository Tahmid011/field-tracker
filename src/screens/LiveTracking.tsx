import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Action, Badge, Card, Feedback, Field, FilterChip, Icon } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import { emptyFeed, filterRoster, filters, locatedEmployees, trackingRoster, watchTracking, type Filter } from '../services/trackingRoster';
import { watchStates, type Banner } from '../services/geofenceFeed';
import { byZone, indicators, summarize, type State, type ZoneFilter } from '../services/geofenceMonitoring';
import { useTrackingZones } from '../services/useTrackingZones';
import TrackingMap from './TrackingMap';
import TrackingSheet, { EmployeeSummary } from './TrackingDetails';
import ZoneAlerts from './ZoneAlerts';

type Props = { companyId: string; foreground: boolean; target?: Banner; onEmployee: (uid: string) => void; toTop: () => void };
const options: ZoneFilter[] = ['All', 'OUTSIDE', 'INSIDE', 'PENDING_EXIT', 'UNKNOWN', 'UNASSIGNED', 'NOT_TRACKING'];

export default function LiveTracking({ companyId, foreground, target, onEmployee, toTop }: Props) {
  const [catalogMap, setMap] = useState(false);
  const [alerts, setAlerts] = useState(!!target);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  const [zone, setZone] = useState<ZoneFilter>('All');
  const [ids, select] = useState<string[]>([]);
  const [focused, focus] = useState('');
  const map = catalogMap || !!focused;
  const [page, setPage] = useState(0);
  const [feed, setFeed] = useState(emptyFeed);
  const [states, setStates] = useState<Map<string, State>>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (target) { select([]); focus(''); setAlerts(true); }
  }, [target]);
  useEffect(() => {
    if (!foreground) { setFeed(emptyFeed); select([]); return; }
    return watchTracking(companyId, snapshot => { setFeed(snapshot); setNow(Date.now()); });
  }, [companyId, foreground]);
  useEffect(() => {
    if (!foreground) { setStates(undefined); return; }
    setFailed(false);
    return watchStates(companyId, snapshot => { setStates(snapshot); setNow(Date.now()); },
      () => { setStates(undefined); setFailed(true); });
  }, [companyId, attempt, foreground]);

  const roster = useMemo(() => trackingRoster(companyId, feed, now), [companyId, feed, now]);
  const ready = !!states && roster.current;
  const { rows, counts, nextChange } = useMemo(() => summarize(roster.rows, ready ? states : undefined, now),
    [roster, ready, states, now]);
  // A single wake-up for the earliest GPS expiry, geofence deadline or duration tick.
  useEffect(() => {
    const next = Math.min(roster.nextChange, nextChange,
      ids.length === 1 || rows.some(row => row.zone.state?.incidentId) ? now + 60000 : Infinity);
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.ceil(next - Date.now())));
    return () => clearTimeout(timer);
  }, [roster.nextChange, nextChange, rows, now, ids.length]);

  const matches = useMemo(() => focused ? rows.filter(r => r.employee.uid === focused)
    : byZone(filterRoster(rows, search, filter), zone), [rows, focused, search, filter, zone]);
  const markers = useMemo(() => locatedEmployees(matches), [matches]);
  const selection = useMemo(() => {
    const keys = new Set(ids);
    return (map && (focused || filter !== 'Offline') ? markers : matches).filter(row => keys.has(row.employee.uid))
      .sort((a,b) => Number(b.zone?.status === 'OUTSIDE') - Number(a.zone?.status === 'OUTSIDE'));
  }, [ids, matches, markers, map, focused, filter]);
  useEffect(() => { if (ids.length && !selection.length) select([]); }, [ids, selection.length]);
  const paused = !foreground || alerts || !!feed.error || !feed.employees;
  const zones = useTrackingZones(companyId, catalogMap && !paused,
    !paused ? (selection.length === 1 ? selection[0].employee.uid : focused && matches.length ? focused : undefined) : undefined);
  const live = rows.filter(row => row.status === 'Live').length;
  const stale = rows.filter(row => row.status === 'Stale').length;
  const last = Math.max(0, Math.ceil(matches.length / 20) - 1);
  const index = Math.min(page, last);
  function onMap(uid: string) {
    select([]); setAlerts(false); focus(uid); toTop();
  }
  function choose(item: ZoneFilter) {
    setZone(item); setPage(0);
    if (item === 'All') { setFilter('All'); setSearch(''); }
  }

  return <>
    <Pressable accessibilityRole="button" onPress={() => { select([]); setAlerts(!alerts); toTop(); }}
      style={[styles.alert, counts.OUTSIDE > 0 && styles.outside]}>
      <Icon name={alerts ? 'arrow' : 'bell'} color={counts.OUTSIDE ? colors.red : colors.primary} />
      <Text style={[type.label, { flex: 1 }]}>{alerts ? 'Back to tracking' : 'Zone Alerts'}</Text>
      <Badge label={ready ? counts.OUTSIDE + ' outside' : 'Verifying'} danger={!!counts.OUTSIDE} neutral={!counts.OUTSIDE} />
      <Icon name="chevron" size={16} />
    </Pressable>
    {feed.error ? <Feedback tone="error">{feed.error}</Feedback> : <>
      {!roster.current && <Feedback tone="loading">{feed.points
        ? 'Waiting for a live connection. Last confirmed locations may be stale.'
        : 'Connecting to live tracking…'}</Feedback>}
      {failed ? <Action secondary label="Zone status unavailable · Retry" onPress={() => retry(n => n + 1)} />
        : !states && <Feedback tone="loading">Verifying zone status…</Feedback>}
      {foreground && feed.employees && (alerts ? <ZoneAlerts key={target?.id ?? 'alerts'} companyId={companyId} ready={ready}
        target={target?.id} rows={rows} now={now} onMap={onMap} onEmployee={onEmployee} toTop={toTop} /> : <>
        <View style={styles.tabs} accessibilityRole="tablist">
          {['List View', 'Map View'].map((label, i) => {
            const selected = map === (i === 1);
            return <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected }}
              style={[styles.tab, selected && styles.selected]} onPress={() => { focus(''); setMap(i === 1); }}>
              <Icon name={i ? 'pin' : 'team'} size={18} color={selected ? colors.card : colors.muted} />
              <Text style={[type.label, selected && styles.activeText]}>{label}</Text>
            </Pressable>;
          })}
        </View>
        {focused ? <Card>
          <Text style={type.heading}>{matches[0]?.employee.displayName ?? 'Employee unavailable'}</Text>
          <Text style={type.caption}>{markers.length ? 'Showing the latest available point and assigned active zones.'
            : 'This employee’s point is no longer available.'}</Text>
          <Action secondary label="Back to all matches" onPress={() => focus('')} />
        </Card> : <>
          <ScrollView horizontal contentContainerStyle={styles.row}>
            {options.map(item => {
              const selected = zone === item;
              const label = item === 'All' ? 'All Employees' : indicators[item].label;
              const color = item === 'All' ? colors.primary : indicators[item].color;
              return <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected }}
                style={[styles.stat, item === 'OUTSIDE' && styles.outside,
                  selected && { borderColor: colors.primary, backgroundColor: colors.tint }]} onPress={() => choose(item)}>
                <View style={styles.row}><View style={[styles.dot, { backgroundColor: color }]} />
                  <Text style={[type.heading, item === 'OUTSIDE' && { color: colors.red }]}>
                    {ready || item === 'All' ? counts[item] : '—'}</Text></View>
                <Text style={selected ? type.link : type.label}>{label}</Text>
              </Pressable>;
            })}
          </ScrollView>
          <Card>
            <Text style={type.caption}>{live} live · {stale} stale · {rows.length - live - stale} {roster.current ? 'offline' : 'unknown'} · Asia/Dhaka</Text>
            <Field label="Find employee" icon="search" placeholder="Name or employee ID" value={search}
              onChangeText={value => { setSearch(value); setPage(0); }} />
            <View style={styles.filters}>{filters.map(item => <FilterChip key={item}
              label={item} selected={filter === item} onPress={() => { setFilter(item); setPage(0); }} />)}</View>
            <Text style={type.caption}>{zone !== 'All' && indicators[zone].label + ' · '}{matches.length} matches · GPS every 5 min · Stale after 8 min</Text>
          </Card>
        </>}
        {!matches.length && <Feedback>{rows.length ? 'No employees match these filters.' : 'No company employees to show.'}</Feedback>}
        {map && matches.length > markers.length && <Feedback>{(matches.length - markers.length) + ' without a location. See List View for names.'}</Feedback>}
        <TrackingSheet rows={selection} select={select} now={ids.length === 1 ? Date.now() : now} assigned={zones.assigned} retry={zones.retry}
          onMap={onMap} onEmployee={onEmployee} />
      </>)}
    </>}
    {map && <TrackingMap companyId={companyId} markers={markers} employees={feed.employees ?? []}
      accuracyUid={selection.length === 1 ? selection[0].employee.uid : focused}
      paused={paused} feed={zones.catalog} retry={zones.retry} focused={focused ? zones.assigned : undefined}
      onSelect={select} focusKey={JSON.stringify([filter, zone, focused, search.trim().toLowerCase()])} />}
    {!paused && (!map || (!focused && filter === 'Offline')) && <>
      {matches.slice(index * 20, index * 20 + 20).map(row => <Pressable key={row.employee.uid}
        accessibilityRole="button" onPress={() => select([row.employee.uid])}>
        <Card style={row.zone?.status === 'OUTSIDE' ? styles.outside : undefined}>
          <EmployeeSummary row={row} now={now} />
          <Text style={type.link}>Tracking details ›</Text>
        </Card>
      </Pressable>)}
      {!!last && <View style={styles.row}>
        <FilterChip label="Previous" selected={false} disabled={!index} onPress={() => { setPage(index - 1); toTop(); }} />
        <Text style={type.label}>{index + 1} / {last + 1}</Text>
        <FilterChip label="Next" selected={false} disabled={index >= last} onPress={() => { setPage(index + 1); toTop(); }} />
      </View>}
    </>}
  </>;
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', padding: space.xs, borderRadius: radius.md, backgroundColor: colors.border },
  tab: { flex: 1, flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.sm, minHeight: 48 },
  selected: { backgroundColor: colors.primary },
  activeText: { color: colors.card },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  alert: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.card,
    borderRadius: radius.md, borderColor: colors.border, borderWidth: 1, padding: space.md },
  outside: { borderColor: '#FECACA', borderLeftWidth: 4, borderLeftColor: colors.red },
  stat: { gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: colors.card,
    borderRadius: radius.md, borderColor: colors.border, borderWidth: 1.5 },
  dot: { width: 10, height: 10, borderRadius: radius.pill },
});
