import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { attendanceDay } from '../services/attendance';
import { offsetDay, reportDays } from '../services/attendanceReport';
import { exportAttendance, exportError } from '../services/exportAttendance';
import type { Profile } from '../types/account';
import { Action, Card, Feedback, Field, FilterChip } from '../ui/controls';
import { space, type } from '../ui/theme';

const row = { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } as const;

export default function AttendanceExport({ profile, employees, online }: {
  profile: Profile; employees: Profile[]; online: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [start, setStart] = useState(attendanceDay);
  const [end, setEnd] = useState(attendanceDay);
  const [uid, setUid] = useState('');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ message: string; success: boolean }>();
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  if (!profile.active || profile.role !== 'admin') return null;

  const today = attendanceDay();
  const length = reportDays(start, end).length;
  const roster = employees.filter(person => person.companyId === profile.companyId && person.role === 'employee');
  const selected = roster.find(person => person.uid === uid);
  const matches = roster.filter(person => [person.displayName, person.employeeId, person.email]
    .some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const label = (person: Profile) => [person.displayName, person.employeeId || person.email].filter(Boolean).join(' · ');
  const disabled = !!busy || !online || !length || picking || (!!uid && !selected);

  async function save() {
    if (disabled || pending.current) return;
    pending.current = true;
    setResult(undefined);
    try {
      const name = await exportAttendance(profile, start, end, uid, format, setBusy, () => !mounted.current);
      if (mounted.current && name) setResult({ success: true, message: `Saved ${name}. Open Files to view or share it.` });
    } catch (error) {
      if (mounted.current) setResult({ success: false, message: exportError(error) });
    } finally {
      pending.current = false;
      if (mounted.current) setBusy('');
    }
  }

  if (!expanded) return <Action secondary label="Export Attendance Report" icon="calendar" onPress={() => setExpanded(true)} />;
  return <Card>
    <Text style={type.heading}>Export Attendance Report</Text>
    <Text style={type.caption}>1–90 days including both dates · Asia/Dhaka</Text>
    <View style={row}>
      {[1, 7, 30, 90].map(n => <FilterChip key={n} label={n === 1 ? 'Today' : `${n} days`}
        selected={end === today && length === n} disabled={!!busy}
        onPress={() => { setStart(offsetDay(today, 1 - n)); setEnd(today); setResult(undefined); }} />)}
    </View>
    <Field label="From" icon="calendar" value={start} placeholder="YYYY-MM-DD" maxLength={10} editable={!busy}
      onChangeText={value => { setStart(value); setResult(undefined); }} />
    <Field label="Through" icon="calendar" value={end} placeholder="YYYY-MM-DD" maxLength={10} editable={!busy}
      onChangeText={value => { setEnd(value); setResult(undefined); }} />
    {!length && <Feedback tone="error">Enter valid YYYY-MM-DD dates in order, up to 90 days apart including both dates.</Feedback>}
    <Text style={type.label}>Employees</Text>
    <View style={row}>
      <FilterChip label="All employees" selected={!uid && !picking} disabled={!!busy}
        onPress={() => { setUid(''); setPicking(false); setResult(undefined); }} />
      <FilterChip label="One employee" selected={!!uid || picking} disabled={!!busy}
        onPress={() => { setSearch(''); setPicking(true); setResult(undefined); }} />
    </View>
    {picking ? <>
      <Field label="Find employee" icon="search" placeholder="Name, ID or email" value={search} onChangeText={setSearch} />
      {matches.slice(0, 6).map(person => <Action key={person.uid} secondary label={label(person)}
        onPress={() => { setUid(person.uid); setPicking(false); }} />)}
      {matches.length > 6 && <Text style={type.caption}>Showing the first six matches. Refine your search to find others.</Text>}
      {!matches.length && <Feedback>No employees match this search.</Feedback>}
    </> : !!uid && <Text style={type.body}>{selected ? label(selected) : 'Choose an employee again.'}</Text>}
    <Text style={type.label}>File format</Text>
    <View style={row}>
      {(['xlsx', 'csv'] as const).map(value => <FilterChip key={value} label={value === 'xlsx' ? 'Excel (.xlsx)' : 'CSV (.csv)'}
        selected={format === value} disabled={!!busy} onPress={() => { setFormat(value); setResult(undefined); }} />)}
    </View>
    <Text style={type.caption}>{format === 'xlsx' ? 'Overview, employee summary and daily details.' : 'Daily details and totals.'} Save to a private folder.</Text>
    {busy ? <Feedback tone="loading">{busy}</Feedback> : !online ? <Feedback>Connect to the server before exporting. Cached records may be incomplete.</Feedback>
      : result && <Feedback tone={result.success ? 'success' : 'error'}>{result.message}</Feedback>}
    <Action label={result && !result.success ? 'Retry export' : 'Save report'} disabled={disabled} onPress={() => void save()} />
    <Action secondary label="Close export" disabled={!!busy} onPress={() => { setExpanded(false); setResult(undefined); }} />
  </Card>;
}
