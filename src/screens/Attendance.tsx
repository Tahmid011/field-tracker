import React, { useEffect, useRef, useState } from 'react';
import { AppState, Button, StyleSheet, Text, TextInput, View } from 'react-native';
import { attendanceDay, attendanceError, attendanceLocation, attendanceTimeZone, submitAttendance, watchAttendanceEmployees, watchOpenShift, watchShifts } from '../services/attendance';
import type { Profile } from '../types/account';
import type { AttendanceAction, AttendanceLocation, AttendanceShift } from '../types/attendance';
import ShiftCard from '../ui/ShiftCard';

const clock = new Intl.DateTimeFormat(undefined, { timeZone: attendanceTimeZone, hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' });

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function ShiftDetails({ shift }: { shift: AttendanceShift }) {
  return <>
    <Text>Check-in {clock.format(shift.checkInAt.toDate())}</Text>
    <Text>{shift.checkOutAt ? `Check-out ${clock.format(shift.checkOutAt.toDate())}` : 'Shift in progress'}</Text>
    {shift.workedSeconds !== null && <Text>Worked {duration(shift.workedSeconds)}</Text>}
  </>;
}

function useShifts(profile: Profile, day: string, refresh: number) {
  const [shifts, setShifts] = useState<AttendanceShift[]>([]);
  const [confirmedDay, setConfirmedDay] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setConfirmedDay(null);
    setError(false);
    return watchShifts(profile, day, (records, confirmed) => {
      setShifts(records);
      setConfirmedDay(confirmed ? day : null);
    }, () => { setConfirmedDay(null); setError(true); });
  }, [profile, day, refresh]);
  return { shifts, current: confirmedDay === day, error };
}

export function EmployeeAttendance({ profile, onCheckout, dashboard = false }: {
  profile: Profile; onCheckout: () => void; dashboard?: boolean;
}) {
  const [day, setDay] = useState(attendanceDay);
  const [refresh, setRefresh] = useState(0);
  const { shifts, current, error } = useShifts(profile, '', refresh);
  const [openShift, setOpenShift] = useState<string | null>(null);
  const [stateCurrent, setStateCurrent] = useState(false);
  const [stateError, setStateError] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const visible = useRef(true);
  useEffect(() => {
    visible.current = true;
    const timer = setInterval(() => setDay(attendanceDay()), 15000);
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') setDay(attendanceDay()); });
    return () => { visible.current = false; clearInterval(timer); subscription.remove(); };
  }, []);
  useEffect(() => {
    setStateCurrent(false);
    setStateError(false);
    return watchOpenShift(profile.uid, (id, confirmed) => {
      setOpenShift(id);
      setStateCurrent(confirmed);
    }, () => { setStateCurrent(false); setStateError(true); });
  }, [profile.uid, refresh]);
  const ready = current && stateCurrent;
  const today = shifts.find(shift => shift.day === day);
  const history = shifts.filter(shift => shift.day !== day);

  async function record(action: AttendanceAction) {
    if (pending.current) return;
    pending.current = true;
    setMessage('');
    setBusy('Getting your location…');
    try {
      let location: AttendanceLocation;
      try { location = await attendanceLocation(); }
      catch (failure) {
        if (visible.current) setMessage(failure instanceof Error ? failure.message : 'Location unavailable.');
        return;
      }
      if (!visible.current) return;
      if (AppState.currentState !== 'active') { setMessage('Return to FieldTrack and try again.'); return; }
      setBusy('Saving attendance…');
      await submitAttendance(action, location, openShift);
      if (action === 'check-out') onCheckout();
      if (visible.current) setMessage(action === 'check-in' ? 'Check-in saved.' : 'Check-out saved.');
    } catch (failure) {
      if (visible.current) setMessage(attendanceError(failure));
    } finally {
      pending.current = false;
      if (visible.current) {
        setBusy('');
        setStateCurrent(false);
        setRefresh(value => value + 1);
      }
    }
  }

  return <>
    <View style={dashboard ? styles.dashboard : styles.card}>
      {dashboard ? <ShiftCard ready={ready} day={day} open={!!openShift} busy={busy} record={record}
        shift={openShift ? shifts.find(shift => shift.id === openShift) : today} /> : <>
        <Text style={styles.heading}>Today · {day}</Text>
        <Text>Attendance uses Bangladesh time. FieldTrack collects your location and accuracy when you tap Check in or Check out.</Text>
        <Text>Attendance GPS readings are scheduled to expire after 30 days.</Text>
        <Text style={styles.status}>{!ready ? 'Waiting for server attendance' : openShift ? 'Checked in' : today?.checkOutAt ? 'Checked out' : 'No check-in today'}</Text>
        {current && today && <ShiftDetails shift={today} />}
        <Button title="Check in" disabled={!ready || !!busy || !!openShift || !!today} onPress={() => void record('check-in')} />
        <Button title="Check out" disabled={!ready || !!busy || !openShift} onPress={() => void record('check-out')} />
      </>}
      {!!(busy || message) && <Text accessibilityRole="alert">{busy || message}</Text>}
      {!ready && <>
        <Text>{error || stateError ? 'Attendance could not load. Check your connection and account access.' : 'Connecting to the attendance server. Actions are available when it responds.'}</Text>
        <Button title="Refresh attendance" disabled={!!busy} onPress={() => setRefresh(value => value + 1)} />
      </>}
    </View>
    {!dashboard && <View style={styles.card}>
      <Text style={styles.heading}>Recent attendance</Text>
      {current && history.length === 0 && <Text>No earlier shifts recorded.</Text>}
      {current && history.map(shift => <View key={shift.id} style={styles.row}>
        <Text style={styles.status}>{shift.day}</Text><ShiftDetails shift={shift} />
      </View>)}
    </View>}
  </>;
}

function validDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function CompanyAttendance({ profile }: { profile: Profile }) {
  const [day, setDay] = useState(attendanceDay);
  const [draft, setDraft] = useState(day);
  const [search, setSearch] = useState('');
  const [refresh, setRefresh] = useState(0);
  const { shifts, current, error } = useShifts(profile, day, refresh);
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [rosterCurrent, setRosterCurrent] = useState(false);
  const [rosterError, setRosterError] = useState(false);
  useEffect(() => {
    setRosterCurrent(false);
    setRosterError(false);
    return watchAttendanceEmployees(profile.companyId, (records, confirmed) => {
      setEmployees(records.sort((a, b) => a.displayName.localeCompare(b.displayName)));
      setRosterCurrent(confirmed);
    }, () => { setRosterCurrent(false); setRosterError(true); });
  }, [profile.companyId, refresh]);
  const filter = search.trim().toLowerCase();
  const dayShifts = new Map(shifts.filter(shift => shift.day === day && shift.companyId === profile.companyId).map(shift => [shift.employeeUid, shift]));
  const employeesByUid = new Map(employees.filter(employee => employee.companyId === profile.companyId).map(employee => [employee.uid, employee]));
  const employeeUids = new Set([...employeesByUid.keys(), ...dayShifts.keys()]);
  const matches = Array.from(employeeUids, uid => {
    const employee = employeesByUid.get(uid);
    const shift = dayShifts.get(uid);
    return {
      uid, employee, shift,
      name: shift?.employeeName || employee?.displayName || 'Unknown employee',
      employeeId: shift?.employeeId || employee?.employeeId,
      department: shift?.department || employee?.department,
      designation: shift?.designation || employee?.designation,
    };
  }).filter(({ name, employee, employeeId }) =>
    [name, employee?.email, employeeId].some(value => value?.toLowerCase().includes(filter)));
  const ready = current && rosterCurrent;
  return <View style={styles.card}>
    <Text style={styles.heading}>Company attendance</Text>
    <Text>Viewing {day} · Bangladesh time</Text>
    <TextInput accessibilityLabel="Attendance date" value={draft} onChangeText={setDraft} placeholder="YYYY-MM-DD" maxLength={10} style={styles.input} />
    <Button title="Apply date" disabled={!validDay(draft)} onPress={() => { setDay(draft); setRefresh(value => value + 1); }} />
    <TextInput accessibilityLabel="Filter employees" value={search} onChangeText={setSearch} placeholder="Filter by name, email or employee ID" style={styles.input} />
    {!ready && <>
      <Text accessibilityRole="alert">{error || rosterError ? 'Company attendance could not load. Check your connection and access.' : 'Connecting to the attendance server…'}</Text>
      <Button title="Refresh attendance" onPress={() => setRefresh(value => value + 1)} />
    </>}
    {ready && matches.length === 0 && <Text>No employees match this filter.</Text>}
    {ready && matches.map(({ uid, employee, shift, name, employeeId, department, designation }) => (
      <View key={uid} style={styles.row}>
        <Text style={styles.status}>{name}{employee?.active === false ? ' · Disabled' : ''}</Text>
        <Text>Employee ID: {employeeId || 'Unavailable'}</Text>
        {!!(department || designation) && <Text>{[department, designation].filter(Boolean).join(' · ')}</Text>}
        {shift ? <ShiftDetails shift={shift} /> : <Text>No check-in recorded</Text>}
      </View>
    ))}
  </View>;
}

const styles = StyleSheet.create({
  dashboard: { gap: 10 },
  card: { backgroundColor: 'white', borderRadius: 14, padding: 16, gap: 10, marginBottom: 14 },
  heading: { fontSize: 18, fontWeight: '800', color: '#0e1932' },
  status: { fontWeight: '700', color: '#22324b' },
  row: { borderTopWidth: 1, borderColor: '#e6ecf4', paddingVertical: 10, gap: 4 },
  input: { borderWidth: 1, borderColor: '#a6b4c7', borderRadius: 8, padding: 10, color: '#1b2b41' },
});
