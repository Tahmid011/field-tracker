import React, { useEffect, useRef, useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { firebase } from '../config/firebase';
import { employeeErrorMessage, manageEmployee } from '../services/accounts';
import { EmployeeAction, Profile } from '../types/account';
import AddEmployeeForm from './AddEmployeeForm';

function EmployeeRow({ employee, busy, save }: { employee: Profile; busy: boolean; save: (uid: string, name: string, active: boolean) => void }) {
  const [name, setName] = useState(employee.displayName);
  return <View style={{ borderTopWidth: 1, borderColor: '#ddd', paddingVertical: 12 }}>
    <Text>{employee.email} — {employee.active ? 'Active' : 'Disabled'}</Text>
    <Text>ID: {employee.employeeId ?? 'Not recorded'} · {employee.department ?? 'No department'} · {employee.designation ?? 'No designation'}</Text>
    <Text>Phone: {employee.phoneNumber ?? 'Not recorded'}</Text>
    <TextInput accessibilityLabel={`Name for ${employee.email}`} value={name} onChangeText={setName} maxLength={100} style={{ padding: 12 }} />
    <Button title="Save name" disabled={busy || !name.trim()} onPress={() => save(employee.uid, name, employee.active)} />
    <Button title={employee.active ? 'Disable access' : 'Enable access'} disabled={busy} onPress={() => save(employee.uid, name, !employee.active)} />
  </View>;
}
export default function EmployeeManagement({ profile }: { profile: Profile }) {
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [message, setMessage] = useState('');
  const [createError, setCreateError] = useState('');
  const [listMessage, setListMessage] = useState('Loading employees…');
  useEffect(() => onSnapshot(query(collection(firebase!.db, 'users'), where('companyId', '==', profile.companyId), where('role', '==', 'employee')), snapshot => {
    setEmployees(snapshot.docs.map(item => ({ ...item.data(), uid: item.id } as Profile)));
    setListMessage(snapshot.empty ? 'No employees yet. Use Add Employee to create the first account.' : '');
  }, error => { setEmployees([]); setListMessage(`Unable to load employees (${error.code}). Check published Firestore rules and your company access.`); }), [profile.companyId]);
  async function run(data: EmployeeAction): Promise<boolean> {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true); setMessage('');
    if (data.action === 'create') setCreateError('');
    try {
      await manageEmployee(data);
      if (data.action === 'create') { setShowForm(false); setMessage(`Employee ${data.displayName} created successfully. Your admin session is unchanged. The employee can sign in with the temporary password.`); }
      else setMessage('Employee updated.');
      return true;
    } catch (error) {
      const detail = employeeErrorMessage(error);
      if (data.action === 'create') setCreateError(detail);
      else setMessage(detail);
      return false;
    }
    finally { pending.current = false; setBusy(false); }
  }
  return <View style={{ backgroundColor: 'white', padding: 16, borderRadius: 12 }}>
    <Text style={{ fontSize: 20, fontWeight: 'bold' }}>Employee management</Text>
    <Text>Firebase accounts for your company. Only employees can be created here.</Text>
    {!showForm && <Button title="Add Employee" disabled={busy} onPress={() => { setMessage(''); setShowForm(true); }} />}
    {showForm && <AddEmployeeForm busy={busy} submit={employee => run({ action: 'create', ...employee })} submitError={createError} cancel={() => { setShowForm(false); setCreateError(''); }} />}
    {!!message && <Text accessibilityRole="alert">{message}</Text>}
    {!!listMessage && <Text accessibilityRole="alert">{listMessage}</Text>}
    {employees.map(employee => <EmployeeRow key={employee.uid} employee={employee} busy={busy} save={(uid, displayName, active) => void run({ action: 'update', uid, displayName, active })} />)}
  </View>;
}
