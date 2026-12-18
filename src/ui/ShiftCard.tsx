import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import type { AttendanceAction, AttendanceShift } from '../types/attendance';
import { attendanceTimeZone } from '../services/attendance';
import { Action, Badge, Card, Icon } from './controls';
import { colors, radius, space, type } from './theme';

const time = new Intl.DateTimeFormat('en-US', { timeZone: attendanceTimeZone, hour: 'numeric', minute: '2-digit' });

function useGpsStatus(busy: string) {
  const [status, setStatus] = useState('Checking GPS settings…');
  useEffect(() => {
    let current = true;
    async function check() {
      try {
        const [permission, enabled] = await Promise.all([
          Location.getForegroundPermissionsAsync(), Location.hasServicesEnabledAsync(),
        ]);
        if (!current) return;
        if (!enabled) setStatus('Location services off');
        else if (permission.granted) setStatus('Location enabled');
        else setStatus(permission.canAskAgain ? 'Location permission needed' : 'Location permission off');
      } catch {
        if (current) setStatus('GPS settings unavailable');
      }
    }
    void check();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => { current = false; subscription.remove(); };
  }, [busy]);
  return status;
}

function Duration({ shift }: { shift?: AttendanceShift }) {
  const [, refresh] = React.useReducer(value => value + 1, 0);
  const running = !!shift && !shift.checkOutAt;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, [running]);
  if (!shift) return <Text style={styles.timer}>—</Text>;
  const end = shift.checkOutAt?.toMillis() ?? Date.now();
  const seconds = shift.workedSeconds ?? Math.max(0, (end - shift.checkInAt.toMillis()) / 1000);
  const minutes = Math.floor(seconds / 60);
  return <Text style={styles.timer}>{Math.floor(minutes / 60)}h {String(minutes % 60).padStart(2, '0')}m</Text>;
}

export default function ShiftCard({ ready, day, shift, open, busy, record }: {
  ready: boolean; day: string; shift?: AttendanceShift; open: boolean; busy: string;
  record: (action: AttendanceAction) => Promise<void>;
}) {
  const gpsStatus = useGpsStatus(busy);
  const status = !ready ? 'Syncing' : open ? 'On shift' : shift?.checkOutAt ? 'Checked out' : 'Off shift';
  const complete = ready && !open && !!shift?.checkOutAt;
  return <Card style={styles.card}>
    <View style={styles.row}>
      <Text style={type.heading}>My shift</Text>
      <Badge label={status} success={ready && open} />
    </View>
    <View style={styles.times}>
      <View style={styles.duration}>
        <Text style={type.caption}>Shift duration</Text>
        <Duration shift={ready ? shift : undefined} />
      </View>
      <View style={styles.timestamps}>
        <Text style={type.caption}>Check-in</Text>
        <Text style={type.label}>{ready && shift ? time.format(shift.checkInAt.toDate()) : '—'}</Text>
        {complete && shift.checkOutAt && <Text style={type.caption}>Out {time.format(shift.checkOutAt.toDate())}</Text>}
      </View>
    </View>
    {ready && shift && shift.day !== day && <Text style={type.caption}>Shift started on {shift.day}</Text>}
    <Action label={!ready ? 'Syncing attendance…' : complete ? 'Shift complete' : open ? 'Check out' : 'Check in'}
      icon={complete ? 'check' : open ? 'logout' : 'clock'} disabled={!ready || !!busy || (!open && !!shift)}
      onPress={() => void record(open ? 'check-out' : 'check-in')} />
    <View style={styles.gps}>
      <Icon name="gps" size={18} />
      <Text style={[type.label, { flex: 1 }]}>GPS · {gpsStatus}</Text>
    </View>
    <Text style={type.caption}>Check-in and check-out record your GPS location and accuracy. Readings are scheduled to expire after 30 days.</Text>
  </Card>;
}

const styles = StyleSheet.create({
  card: { padding: space.xl, gap: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm },
  times: { flexDirection: 'row', alignItems: 'center', padding: space.lg, backgroundColor: colors.tint, borderRadius: radius.md },
  duration: { flex: 1.4, gap: space.xs },
  timer: { ...type.title, fontSize: 30, fontVariant: ['tabular-nums'] },
  timestamps: { flex: 1, paddingLeft: space.lg, gap: space.xs, borderLeftWidth: 1, borderColor: '#FED7AA' },
  gps: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: -space.sm },
});
