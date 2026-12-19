import React, { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { Action, Badge, Card, Detail, Feedback, Field, FilterChip, Person } from '../ui/controls';
import { space, type } from '../ui/theme';
import { watchAttendanceEmployees } from '../services/attendance';
import { isLivePoint, liveStaleAfterMs, liveUpdateIntervalMs, watchLiveLocations, type LiveLocation } from '../services/liveTracking';
import type { Profile } from '../types/account';

function MapAction({ point }: { point: LiveLocation }) {
  const [error, setError] = useState(false);
  async function open() {
    setError(false);
    const coordinates = `${point.latitude.toFixed(3)},${point.longitude.toFixed(3)}`;
    try { await Linking.openURL(`geo:${coordinates}?q=${coordinates}`); }
    catch { setError(true); }
  }
  return <>
    <Action secondary icon="pin" label="Open last point in Maps" onPress={() => void open()} />
    {error && <Feedback tone="error">Could not open a maps app. Copy the coordinates above to view this point.</Feedback>}
  </>;
}

export default function LiveTracking({ companyId }: { companyId: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [failed, setFailed] = useState(false);
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [rosterStatus, setRosterStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [points, setPoints] = useState<LiveLocation[]>([]);
  const [current, setCurrent] = useState(false);
  const [message, setMessage] = useState('Connecting to live tracking…');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const stopEmployees = watchAttendanceEmployees(companyId, (roster, confirmed) => {
      if (confirmed) {
        setEmployees(roster);
        setRosterStatus('ready');
      }
    }, () => { setEmployees([]); setRosterStatus('error'); });
    const stopLocations = watchLiveLocations(companyId, (locations, confirmed) => {
      setCurrent(confirmed);
      if (confirmed) {
        setPoints(locations);
        setNow(Date.now());
        setMessage('');
      } else {
        setMessage('Waiting for a live connection. Last confirmed locations may be stale.');
      }
    }, () => {
      setFailed(true);
      setPoints([]);
      setCurrent(false);
      setMessage('Live tracking could not load. Check your connection and company access.');
    });
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    const resume = AppState.addEventListener('change', () => setNow(Date.now()));
    return () => { stopEmployees(); stopLocations(); clearInterval(timer); resume.remove(); };
  }, [companyId]);

  const latest = new Map(points.filter(point =>
    point.companyId === companyId && point.expiresAt.toMillis() > now).map(point => [point.employeeUid, point]));
  const roster = employees.filter(employee => employee.companyId === companyId).map(employee => {
    const point = latest.get(employee.uid);
    const live = employee.active && current && point && isLivePoint(point, now);
    const status = live ? 'Live' : point ? 'Stale' : current ? 'Offline' : 'Unknown';
    return { employee, point, status };
  });
  const term = search.trim().toLowerCase();
  const matches = roster.filter(({ employee, status }) => (filter === 'All' || filter === status) &&
    [employee.displayName, employee.employeeId].some(value => value?.toLowerCase().includes(term)));

  return <>
    {!!message && <Feedback tone={failed ? 'error' : 'loading'}>{message}</Feedback>}
    {rosterStatus === 'error' && <Feedback tone="error">Could not load employees. Reopen Live Tracking to retry.</Feedback>}
    {rosterStatus === 'loading' && <Feedback tone="loading">Loading employees…</Feedback>}
    {rosterStatus === 'ready' && <>
      <Card>
        <Text style={type.heading}>{current ? `${roster.filter(item => item.status === 'Live').length} of ${roster.length} live` : 'Last confirmed locations'}</Text>
        <Text style={type.caption}>Updates target every {liveUpdateIntervalMs / 60_000} minutes. Points are stale after {liveStaleAfterMs / 60_000} minutes or while disconnected. Offline means there’s no current GPS report.</Text>
        <Field label="Find employee" icon="search" placeholder="Name or employee ID" value={search} onChangeText={setSearch} />
        <View style={styles.filters}>
          {['All', 'Live', 'Stale', 'Offline'].map(item => <FilterChip key={item}
            label={item} selected={filter === item} onPress={() => setFilter(item)} />)}
        </View>
      </Card>
      {!matches.length && <Feedback>{roster.length ? 'No employees match these filters.' : 'No company employees to show.'}</Feedback>}
      {matches.map(({ employee, point, status }) => <Card key={employee.uid}>
        <Person name={employee.displayName} employeeId={employee.employeeId}>
          <Badge label={status} success={status === 'Live'} neutral={!point} />
        </Person>
        {!employee.active && <Text style={type.caption}>Account disabled</Text>}
        {point ? <>
          <Detail label="Last update" value={point.updatedAt.toDate().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })} />
          <Detail label="Coordinates" value={`${point.latitude.toFixed(3)}, ${point.longitude.toFixed(3)}`} />
          <Detail label="Accuracy" value={`±${Math.round(point.accuracy)} m`} />
          <MapAction point={point} />
        </> : <Text style={type.body}>{current ? 'No location shared' : 'Location unavailable'}</Text>}
      </Card>)}
    </>}
  </>;
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
