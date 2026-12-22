import React, { useEffect, useRef, useState } from 'react';
import { AppState, Text } from 'react-native';
import { Action, Badge, Card, Detail, Feedback, Field, Person } from '../ui/controls';
import { type } from '../ui/theme';
import { attendanceDay, attendanceError, attendanceLocation, attendanceTimeZone, isUnconfirmedAttendanceError, submitAttendance, watchAttendanceEmployees, watchOpenShift, watchShifts } from '../services/attendance';
import type { Profile } from '../types/account';
import type { AttendanceAction, AttendanceLocation, AttendanceShift } from '../types/attendance';
import ShiftCard from '../ui/ShiftCard';
import AttendanceExport from './AttendanceExport';

const clock = new Intl.DateTimeFormat(undefined, { timeZone: attendanceTimeZone, hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' });

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function ShiftDetails({ shift }: { shift: AttendanceShift }) {
  return <>
    <Detail label="Check-in" value={clock.format(shift.checkInAt.toDate())} />
    <Detail label="Check-out" value={shift.checkOutAt ? clock.format(shift.checkOutAt.toDate()) : 'In progress'} />
    {shift.workedSeconds !== null && <Detail label="Worked" value={duration(shift.workedSeconds)} />}
  </>;
}

function useShifts(profile: Profile, day: string, refresh: number) {
  const [shifts, setShifts] = useState<AttendanceShift[]>([]);
  const [confirmation, setConfirmation] = useState<{ day: string; refresh: number } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setConfirmation(null);
    setError(false);
    return watchShifts(profile, day, (records, confirmed) => {
      setShifts(records);
      setConfirmation(confirmed ? { day, refresh } : null);
    }, () => { setConfirmation(null); setError(true); });
  }, [profile, day, refresh]);
  return { shifts, current: confirmation?.day === day && confirmation.refresh === refresh, error };
}

export function EmployeeAttendance({ profile, onCheckout, dashboard = false, children }: {
  profile: Profile; onCheckout: () => void; dashboard?: boolean; children?: React.ReactNode;
}) {
  const [day, setDay] = useState(attendanceDay);
  const [refresh, setRefresh] = useState(0);
  const { shifts, current, error } = useShifts(profile, '', refresh);
  const [openShift, setOpenShift] = useState<string | null>(null);
  const [stateConfirmation, setStateConfirmation] = useState<number | null>(null);
  const [stateError, setStateError] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [unconfirmedCheckIn, setUnconfirmedCheckIn] = useState(false);
  const pending = useRef(false);
  const visible = useRef(true);
  useEffect(() => {
    visible.current = true;
    const timer = setInterval(() => setDay(attendanceDay()), 15000);
    const subscription = AppState.addEventListener('change', status => { if (status === 'active') setDay(attendanceDay()); });
    return () => { visible.current = false; clearInterval(timer); subscription.remove(); };
  }, []);
  useEffect(() => {
    setStateConfirmation(null);
    setStateError(false);
    return watchOpenShift(profile.uid, (id, confirmed) => {
      setOpenShift(id);
      setStateConfirmation(confirmed ? refresh : null);
    }, () => { setStateConfirmation(null); setStateError(true); });
  }, [profile.uid, refresh]);
  const ready = current && stateConfirmation === refresh;
  const today = shifts.find(shift => shift.day === day);
  const history = shifts.filter(shift => shift.day !== day);
  const feedback = unconfirmedCheckIn && ready
    ? openShift || today ? 'Check-in saved.' : 'No check-in was found. You can try again.'
    : message;

  async function record(action: AttendanceAction) {
    if (pending.current || !ready || (action === 'check-in' ? !!(openShift || today) : !openShift)) return;
    pending.current = true;
    setMessage('');
    setUnconfirmedCheckIn(false);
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
      if (visible.current) {
        const needsConfirmation = action === 'check-in' && isUnconfirmedAttendanceError(failure);
        setUnconfirmedCheckIn(needsConfirmation);
        setMessage(needsConfirmation ? 'The server did not confirm check-in. Checking saved attendance…' : attendanceError(failure));
      }
    } finally {
      pending.current = false;
      if (visible.current) {
        setBusy('');
        setRefresh(value => value + 1);
      }
    }
  }

  return <>
    {!dashboard && <Text style={type.body}>Today · {day} · Bangladesh time</Text>}
    <ShiftCard ready={ready} day={day} open={!!openShift} busy={busy} record={record}
      shift={openShift ? shifts.find(shift => shift.id === openShift) : today} />
    {busy ? <Feedback tone="loading">{busy}</Feedback> : !!feedback &&
      <Feedback tone={feedback.endsWith('saved.') ? 'success' : 'error'}>{feedback}</Feedback>}
    {!ready && !busy && <>
      {error || stateError ? <Feedback tone="error">Attendance could not load. Check your connection and account access.</Feedback>
        : <Feedback tone="loading">Connecting to the attendance server…</Feedback>}
      <Action secondary label="Refresh attendance" onPress={() => setRefresh(value => value + 1)} />
    </>}
    {children}
    {!dashboard && current && <>
      <Text style={type.heading}>Recent attendance</Text>
      {!history.length && <Feedback>No earlier shifts recorded.</Feedback>}
      {history.map(shift => <Card key={shift.id}>
        <Text style={type.heading}>{shift.day}</Text>
        <ShiftDetails shift={shift} />
      </Card>)}
    </>}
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
  return <>
    <Card>
      <Field label="Attendance date" icon="calendar" value={draft} onChangeText={setDraft}
        placeholder="YYYY-MM-DD" maxLength={10} />
      {!validDay(draft) && <Text style={type.error}>Use a valid date in YYYY-MM-DD format.</Text>}
      <Action label="Apply date" disabled={!validDay(draft)} onPress={() => { setDay(draft); setRefresh(value => value + 1); }} />
      <Field label="Filter employees" icon="search" value={search} onChangeText={setSearch} placeholder="Name, email or employee ID" />
    </Card>
    <AttendanceExport profile={profile} employees={employees} online={ready} />
    <Text style={type.label}>{day} · Bangladesh time</Text>
    {!ready && <>
      {error || rosterError ? <Feedback tone="error">Company attendance could not load. Check your connection and access.</Feedback>
        : <Feedback tone="loading">Connecting to the attendance server…</Feedback>}
      <Action secondary label="Refresh attendance" onPress={() => setRefresh(value => value + 1)} />
    </>}
    {ready && matches.length === 0 && <Feedback>No employees match this filter.</Feedback>}
    {ready && matches.map(({ uid, employee, shift, name, employeeId, department, designation }) => (
      <Card key={uid}>
        <Person name={name} employeeId={employeeId}>
          <Badge success={!!shift && !shift.checkOutAt} neutral={!shift}
            label={!shift ? 'No check-in' : shift.checkOutAt ? 'Checked out' : 'On shift'} />
        </Person>
        {employee?.active === false && <Text style={type.caption}>Account disabled</Text>}
        {!!(department || designation) && <Text style={type.body}>{[department, designation].filter(Boolean).join(' · ')}</Text>}
        {shift && <ShiftDetails shift={shift} />}
      </Card>
    ))}
  </>;
}
