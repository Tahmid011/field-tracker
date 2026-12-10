import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { watchAttendanceEmployees } from '../services/attendance';
import { liveStaleAfterMs, watchLiveLocations, type LiveLocation } from '../services/liveTracking';
import type { Profile } from '../types/account';

export default function LiveTracking({ companyId }: { companyId: string }) {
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
      setPoints([]);
      setCurrent(false);
      setMessage('Live tracking could not load. Check your connection and company access.');
    });
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => { stopEmployees(); stopLocations(); clearInterval(timer); };
  }, [companyId]);

  const latest = new Map(points.filter(point =>
    point.companyId === companyId && point.expiresAt.toMillis() > now).map(point => [point.employeeUid, point]));
  return <View style={styles.card}>
    {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    {rosterStatus === 'error' && <Text>The employee list could not load. Reopen Live Tracking to retry.</Text>}
    {current && rosterStatus === 'loading' && <Text>Loading company employees…</Text>}
    {current && rosterStatus === 'ready' && employees.length === 0 && <Text>No company employees to show.</Text>}
    {employees.filter(employee => employee.companyId === companyId).map(employee => {
      const point = latest.get(employee.uid);
      const online = employee.active && current && point && now - point.updatedAt.toMillis() < liveStaleAfterMs;
      return <View key={employee.uid} style={styles.row}>
        <Text style={styles.name}>{employee.displayName}</Text>
        <Text>Employee ID: {employee.employeeId || 'Unavailable'}</Text>
        <Text>{point ? online ? 'Online' : 'Stale' : 'No location shared'}</Text>
        {point && <>
          <Text>{point.latitude.toFixed(3)}, {point.longitude.toFixed(3)} · Accuracy ±{point.accuracy} m</Text>
          <Text>Last update: {point.updatedAt.toDate().toLocaleString()}</Text>
        </>}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: 'white', borderRadius: 14, padding: 16, gap: 12 },
  row: { borderBottomWidth: 1, borderColor: '#e6ecf4', paddingBottom: 10, gap: 4 },
  name: { fontSize: 16, fontWeight: '700', color: '#22324b' },
});
