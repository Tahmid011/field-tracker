import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { incidentPage, type HistoryFilter, type Page } from '../services/geofenceFeed';
import { activePage, dhaka, duration, incidentLabel, milliseconds, type Incident } from '../services/geofenceMonitoring';
import type { TrackingRow } from '../services/trackingRoster';
import { useReturnNotices } from '../services/returnNotices';
import ReturnNoticeAction from './ReturnNoticeAction';
import ReturnNoticeHistory from './ReturnNoticeHistory';
import { Action, Badge, Card, Detail, Feedback, FilterChip, Person } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

type Props = {
  companyId: string; rows: TrackingRow[]; now: number; ready: boolean; target?: string;
  onMap: (uid: string) => void; onEmployee: (uid: string) => void; toTop: () => void;
};
type Filter = 'Active' | HistoryFilter | 'Return Notice History';
const filters: Filter[] = ['Active', 'Returned', 'Monitoring ended', 'Historical', 'Return Notice History'];

export default function ZoneAlerts({ companyId, rows, ready, target, now, onMap, onEmployee, toTop }: Props) {
  const [filter, setFilter] = useState<Filter>('Active');
  const [page, setPage] = useState(0);
  const [revision, refresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const cache = useRef(new Map<HistoryFilter, Page[]>());
  const [history, setHistory] = useState<Page>();
  useEffect(() => {
    setFailed(false);
    setHistory(undefined);
    if (filter === 'Active' || filter === 'Return Notice History') return;
    let disposed = false;
    const pages = cache.current.get(filter) ?? [];
    if (pages[page]) { setHistory(pages[page]); return; }
    incidentPage(companyId, filter, pages[page - 1]?.next).then(result => {
      if (disposed) return;
      pages[page] = result;
      cache.current.set(filter, pages);
      setHistory(result);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; };
  }, [companyId, filter, page, revision]);
  const roster = useMemo(() => new Map(rows.map(row => [row.employee.uid, row])), [rows]);
  const active = useMemo(() => {
    const items: Incident[] = [];
    for (const row of rows) {
      const state = row.zone?.state;
      if (state?.incidentId && state.firstOutsideAt && state.confirmedAt) items.push({
        companyId, employeeUid: row.employee.uid, id: state.incidentId, resolution: null,
        firstOutsideAt: state.firstOutsideAt, confirmedAt: state.confirmedAt,
      });
    }
    const rank = (i: Incident) => roster.get(i.employeeUid)?.zone?.status !== 'OUTSIDE' ? 0 : i.id === target ? 2 : 1;
    return items.sort((a,b) => rank(b) - rank(a) || milliseconds(b.confirmedAt) - milliseconds(a.confirmedAt));
  }, [companyId, rows, target, roster]);
  const open = filter === 'Active';
  const current = open ? activePage(active, page) : undefined;
  const notices = useReturnNotices(companyId, ready && current ? current.items.map(item => item.id) : []);
  const visiblePage = current?.index ?? page;
  useEffect(() => {
    if (ready && open && page !== visiblePage) setPage(visiblePage);
  }, [ready, open, page, visiblePage]);
  const items = current?.items ?? history?.items;
  const more = current?.more ?? !!history?.next;
  function change(n: number) {
    setHistory(undefined);
    setPage(n);
    toTop();
  }
  return <>
    <Text style={type.heading} accessibilityRole="header">Zone Alerts</Text>
    <View style={styles.row}>
      {filters.map(option => <FilterChip key={option} label={option} selected={filter === option}
        onPress={() => { if (filter !== option) { setFilter(option); change(0); } }} />)}
    </View>
    {filter === 'Return Notice History' ?
      <ReturnNoticeHistory companyId={companyId} rows={rows} now={now} toTop={toTop} /> : <>
    <Text style={type.caption}>Asia/Dhaka · Maps show the latest available point only. Elapsed time includes any gaps in confirmation.</Text>
    {!open && <Action secondary label="Refresh history" onPress={() => {
      cache.current.clear(); change(0); refresh(n => n + 1);
    }} />}
    {open && !ready ? <Feedback>Waiting for current incident status.</Feedback>
      : !open && failed ? <Feedback tone="error">Could not load this page. Check access and connection, then refresh history.</Feedback>
      : !items ? <Feedback tone="loading">Loading incidents…</Feedback>
      : !items.length ? <Feedback>No incidents on this page.</Feedback>
      : items.map(i => {
        const row = roster.get(i.employeeUid);
        const confirmed = open && row?.zone?.status === 'OUTSIDE';
        return <Card key={i.id} style={confirmed ? styles.confirmed : undefined}>
          {row ? <Person name={row.employee.displayName} employeeId={row.employee.employeeId} />
            : <Text style={type.label}>Former or unavailable employee</Text>}
          <View style={styles.row}><Badge label={incidentLabel(i.resolution, row?.zone?.status)}
            success={i.resolution === 'RETURNED'} danger={confirmed} neutral={!confirmed && i.resolution !== 'RETURNED'} /></View>
          <Detail label="First outside" value={dhaka(i.firstOutsideAt)} />
          <Detail label="Confirmed" value={dhaka(i.confirmedAt)} />
          {!open && <Detail label={i.resolution === 'RETURNED' ? 'Returned' : 'Monitoring ended'} value={dhaka(i.resolvedAt)} />}
          <Detail label="Elapsed since confirmation" value={duration(i.confirmedAt, open ? now : milliseconds(i.resolvedAt))} />
          {open && row && row.zone?.state?.incidentId === i.id && <ReturnNoticeAction row={row} now={now} feed={notices} />}
          <Action icon="pin" label="View on Map" disabled={!row?.point} onPress={() => onMap(i.employeeUid)} />
          <Action secondary label="Employee Details" disabled={!row} onPress={() => onEmployee(i.employeeUid)} />
        </Card>;
      })}
    {(visiblePage > 0 || more) && <View style={styles.row}>
      <FilterChip selected={false} label="Previous" disabled={!visiblePage} onPress={() => change(visiblePage - 1)} />
      <Text style={type.label}>Page {visiblePage + 1}</Text>
      <FilterChip selected={false} label="Next" disabled={!more} onPress={() => change(visiblePage + 1)} />
    </View>}
    </>}
  </>;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', alignItems: 'center' },
  confirmed: { borderLeftWidth: 4, borderLeftColor: colors.red },
});
