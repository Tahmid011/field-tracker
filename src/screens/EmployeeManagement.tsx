import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Action, Badge, Card, Detail, Feedback, Field, FilterChip, Icon, Person } from '../ui/controls';
import { colors, space, type } from '../ui/theme';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import { employeeErrorMessage, manageEmployee } from '../services/accounts';
import { EmployeeAction, Profile } from '../types/account';
import AddEmployeeForm from './AddEmployeeForm';

function EmployeeRow({ employee, busy, save, children }: {
  employee: Profile; busy: boolean; save: (name: string, active: boolean) => Promise<boolean>; children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(employee.displayName);
  async function update(active: boolean) {
    if (await save(name, active)) setEditing(false);
  }
  return <Card>
    <Person name={employee.displayName} employeeId={employee.employeeId}>
      <Badge label={employee.active ? 'Active' : 'Disabled'} success={employee.active} neutral={!employee.active} />
    </Person>
    <Text style={type.body} selectable>{employee.email}</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.details}
      onPress={() => setExpanded(value => !value)}>
      <Text style={type.link}>{expanded ? 'Hide details' : 'Employee details'}</Text>
      <View style={expanded && styles.up}><Icon name="chevron" size={18} /></View>
    </Pressable>
    {expanded && <>
      <Detail label="Phone" value={employee.phoneNumber || 'Not recorded'} />
      <Detail label="Department" value={employee.department || 'Not recorded'} />
      <Detail label="Designation" value={employee.designation || 'Not recorded'} />
      {editing ? <>
        <Field label="Full name" accessibilityLabel={`Name for ${employee.email}`} value={name}
          onChangeText={setName} autoCapitalize="words" editable={!busy} maxLength={100} />
        <Action label="Save name" icon="check" disabled={busy || !name.trim()} onPress={() => void update(employee.active)} />
        <Action secondary label="Cancel" disabled={busy} onPress={() => setEditing(false)} />
      </> : <>
        <Action label="Edit employee" icon="edit" disabled={busy}
          onPress={() => { setName(employee.displayName); setEditing(true); }} />
        <Action secondary label={employee.active ? 'Disable access' : 'Enable access'} disabled={busy}
          onPress={() => void save(employee.displayName, !employee.active)} />
      </>}
    </>}
    {children}
  </Card>;
}

export default function EmployeeManagement({ profile }: { profile: Profile }) {
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [updatedUid, setUpdatedUid] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [message, setMessage] = useState('');
  const [createError, setCreateError] = useState('');
  const [listMessage, setListMessage] = useState('Loading employees…');
  useEffect(() => onSnapshot(query(collection(firebase!.db, 'users'), where('companyId', '==', profile.companyId), where('role', '==', 'employee')),
    { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    setEmployees(snapshot.docs.map(item => ({ ...item.data(), uid: item.id } as Profile)));
    setListMessage(snapshot.empty ? 'No employees yet. Use Add Employee to create the first account.' : '');
  }, error => { setEmployees([]); setListMessage(`Unable to load employees (${error.code}). Check published Firestore rules and your company access.`); }), [profile.companyId]);
  async function run(data: EmployeeAction): Promise<boolean> {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true); setMessage('');
    setUpdatedUid(data.action === 'update' ? data.uid : '');
    setFailed(false);
    if (data.action === 'create') setCreateError('');
    try {
      await manageEmployee(data);
      if (data.action === 'create') {
        setShowForm(false);
        setSearch('');
        setFilter('All');
        setMessage(`${data.displayName} can now sign in with the temporary password.`);
      } else setMessage('Employee updated.');
      return true;
    } catch (error) {
      setFailed(true);
      const detail = employeeErrorMessage(error);
      if (data.action === 'create') setCreateError(detail);
      else setMessage(detail);
      return false;
    }
    finally { pending.current = false; setBusy(false); }
  }
  const term = search.trim().toLowerCase();
  const matches = employees.filter(employee => {
    if (filter !== 'All' && employee.active !== (filter === 'Active')) return false;
    return [employee.displayName, employee.email, employee.employeeId, employee.department, employee.designation, employee.phoneNumber]
      .some(value => value?.toLowerCase().includes(term));
  });
  const feedback = !!message && <Feedback tone={failed ? 'error' : 'success'}>{message}</Feedback>;
  return <>
    {showForm ? <AddEmployeeForm busy={busy} submit={employee => run({ action: 'create', ...employee })}
      submitError={createError} cancel={() => { setShowForm(false); setCreateError(''); }} /> :
      <Action label="Add Employee" icon="plus" disabled={busy} onPress={() => { setMessage(''); setShowForm(true); }} />}
    <Field label="Search employees" icon="search" placeholder="Name, ID, email or department" value={search} onChangeText={setSearch} />
    <View style={styles.filters}>
      {['All', 'Active', 'Disabled'].map(item => <FilterChip key={item} label={item}
        selected={filter === item} onPress={() => setFilter(item)} />)}
    </View>
    {!matches.some(employee => employee.uid === updatedUid) && feedback}
    {listMessage ? <Feedback tone={listMessage.startsWith('Loading') ? 'loading' : listMessage.startsWith('Unable') ? 'error' : 'info'}>
      {listMessage}
    </Feedback> : <Text style={type.label}>{matches.length} of {employees.length} employees</Text>}
    {!listMessage && !matches.length && <Feedback>No employees match these filters.</Feedback>}
    {matches.map(employee => <EmployeeRow key={employee.uid} employee={employee} busy={busy}
      save={(displayName, active) => run({ action: 'update', uid: employee.uid, displayName, active })}>
      {employee.uid === updatedUid && (busy ? <Feedback tone="loading">Updating employee…</Feedback> : feedback)}
    </EmployeeRow>)}
  </>;
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  details: { minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderTopWidth: 1, borderColor: colors.border },
  up: { transform: [{ rotate: '180deg' }] },
});
