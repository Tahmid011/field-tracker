import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { Profile } from '../types/account';
import type { ExpenseFilter } from '../types/expense';
import { attendanceDay, watchAttendanceEmployees } from '../services/attendance';
import { offsetDay } from '../services/attendanceReport';
import { departmentLabel, exportable } from '../services/expenseReport';
import { exportExpenses } from '../services/exportExpenses';
import { exportError } from '../services/exportAttendance';
import { Action, Card, Feedback, Field, FilterChip } from '../ui/controls';
import { type } from '../ui/theme';
import ExpenseList, { CategoryChips, row } from './ExpenseList';

function Report({ profile, filter }: { profile: Profile; filter: ExpenseFilter }) {
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const mounted = useRef(true);
  const sending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function save() {
    if (sending.current) return;
    sending.current = true;
    setBusy('Checking admin access…'); setSaved(''); setError('');
    try {
      const name = await exportExpenses(profile, filter, format, setBusy, () => !mounted.current);
      if (mounted.current && name) setSaved('Saved ' + name + '. Open Files to view or share it.');
    } catch (failure) {
      if (mounted.current) setError(exportError(failure));
    } finally {
      sending.current = false;
      if (mounted.current) setBusy('');
    }
  }
  if (!exportable(filter, attendanceDay())) return <Feedback>Exports are available for dates within the last 90 days, including today.</Feedback>;
  return <Card>
    <Text style={type.heading}>Export expense report</Text>
    <Text style={type.caption}>All matching entries from the server. Choose a private Android folder.</Text>
    <View style={row}>{(['xlsx', 'csv'] as const).map(value =>
      <FilterChip key={value} label={value === 'xlsx' ? 'Excel (.xlsx)' : 'CSV (.csv)'} selected={format === value}
        disabled={!!busy} onPress={() => { setFormat(value); setSaved(''); setError(''); }} />)}</View>
    {!!busy && <Feedback tone="loading">{busy}</Feedback>}
    {!!error && <Feedback tone="error">{error}</Feedback>}
    {!!saved && <Feedback tone="success">{saved}</Feedback>}
    <Action label="Save report" disabled={!!busy} onPress={() => void save()} />
  </Card>;
}

export default function CompanyExpenses({ profile }: { profile: Profile }) {
  if (!profile.active || profile.role !== 'admin' || !profile.companyId) return null;
  return <Dashboard key={JSON.stringify([profile.companyId, profile.uid])} profile={profile} />;
}

function Dashboard({ profile }: { profile: Profile }) {
  const today = attendanceDay();
  const [filter, setFilter] = useState<ExpenseFilter>({ start: today, end: today, category: '', employeeUid: '' });
  const [applied, setApplied] = useState(filter);
  const [refresh, setRefresh] = useState(0);
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rosterNeeded, setRosterNeeded] = useState(false);
  useEffect(() => {
    if (!rosterNeeded) return;
    return watchAttendanceEmployees(profile.companyId, (people, current) => {
      if (current) { setEmployees(people); setFailed(false); }
    }, () => setFailed(true));
  }, [profile, rosterNeeded]);
  const update = (values: Partial<ExpenseFilter>) => setFilter({ ...filter, ...values });
  const selected = employees.find(p => p.uid === filter.employeeUid);
  const matches = employees.filter(p => [p.displayName, p.employeeId, p.email].some(value =>
    value?.toLowerCase().includes(search.trim().toLowerCase())));
  const departments = [...new Set(employees.map(person => person.department || '').filter(Boolean))]
    .filter(name => name.toLowerCase().includes((filter.department || '').trim().toLowerCase())).sort();
  const valid = exportable(filter, today);
  const changed = picking || filter !== applied;
  return <>
    {!editing ? <Card>
      <Text style={type.label}>{applied.start === applied.end ? applied.start : applied.start + ' – ' + applied.end} · Dhaka</Text>
      <Text style={type.body}>{[applied.employeeUid ? selected?.displayName || applied.employeeUid : 'All employees',
        departmentLabel(applied.department), applied.category || 'All categories'].join(' · ')}</Text>
      <View style={row}>
        <FilterChip label="Filters" selected={false} onPress={() => { setRosterNeeded(true); setEditing(true); }} />
        <FilterChip label="Refresh" selected={false} onPress={() => setRefresh(n => n + 1)} />
      </View>
    </Card> : <Card>
      <Text style={type.heading}>Expense dates · Asia/Dhaka</Text>
      <View style={row}>{[1, 7, 30, 90].map(n => {
        const start = offsetDay(today, 1 - n);
        return <FilterChip key={n} label={n === 1 ? 'Today' : n + ' days'} selected={filter.start === start && filter.end === today}
          onPress={() => update({ start, end: today })} />;
      })}</View>
      <Field label="From" icon="calendar" maxLength={10} placeholder="YYYY-MM-DD" value={filter.start} onChangeText={start => update({ start })} />
      <Field label="Through" icon="calendar" maxLength={10} placeholder="YYYY-MM-DD" value={filter.end} onChangeText={end => update({ end })} />
      {!valid && <Feedback tone="error">{'Use dates from ' + offsetDay(today, -89) + ' through ' + today + ', in order.'}</Feedback>}
      <Text style={type.label}>Employees</Text>
      <View style={row}>
        <FilterChip label="All employees" selected={!picking && !filter.employeeUid} onPress={() => { update({ employeeUid: '' }); setPicking(false); }} />
        <FilterChip label="One employee" selected={picking || !!filter.employeeUid} onPress={() => { setSearch(''); setPicking(true); }} />
      </View>
      {failed && <Feedback tone="error">Employee list unavailable. Reconnect and reopen Expenses.</Feedback>}
      {picking ? <>
        <Field label="Find by name, ID or email" icon="search" value={search} onChangeText={setSearch} />
        {matches.slice(0, 6).map(person => <Action secondary key={person.uid}
          label={person.displayName + ' · ' + (person.employeeId || person.email)}
          onPress={() => { update({ employeeUid: person.uid }); setPicking(false); }} />)}
        {matches.length > 6 && <Text style={type.caption}>Refine your search to see more matches.</Text>}
        {!matches.length && <Feedback>No matching employees loaded.</Feedback>}
      </> : selected && <Text style={type.link}>{selected.displayName} · {selected.employeeId || selected.email}</Text>}
      <Text style={type.label}>Department at submission</Text>
      <View style={row}>
        <FilterChip label="All departments" selected={filter.department === undefined}
          onPress={() => update({ department: undefined })} />
        <FilterChip label="Unspecified" selected={filter.department === ''} onPress={() => update({ department: '' })} />
      </View>
      <Field label="Find or enter exact department" icon="search" placeholder="Including former departments"
        value={filter.department || ''} onChangeText={department => update({ department: department || undefined })} />
      <View style={row}>{departments.slice(0, 6).map(name =>
        <FilterChip key={name} label={name} selected={filter.department === name} onPress={() => update({ department: name })} />
      )}</View>
      <Text style={type.label}>Category</Text>
      <View style={row}>
        <FilterChip label="All categories" selected={!filter.category} onPress={() => update({ category: '' })} />
        <CategoryChips selected={filter.category} choose={category => update({ category })} />
      </View>
      <Action label={changed ? 'Apply filters' : 'Refresh expenses'} disabled={!valid || picking || (!!filter.employeeUid && !selected)}
        onPress={() => {
          const next = { ...filter, department: filter.department?.trim() };
          setFilter(next); setApplied(next); setRefresh(n => n + 1); setEditing(false);
        }} />
      <Action secondary label="Cancel" onPress={() => { setFilter(applied); setPicking(false); setEditing(false); }} />
    </Card>}
    {!changed && <>
      <Text style={type.caption}>Submitted expenses only. Approval and reimbursement are not tracked.</Text>
      <ExpenseList key={refresh} profile={profile} filter={applied}>
        <Report profile={profile} filter={applied} />
      </ExpenseList>
    </>}
  </>;
}
