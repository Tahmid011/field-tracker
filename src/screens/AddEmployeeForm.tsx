import React, { useState } from 'react';
import { Text } from 'react-native';
import { Action, Card, Feedback, Field } from '../ui/controls';
import { type } from '../ui/theme';
import { NewEmployee } from '../types/account';

const initial: NewEmployee = { displayName: '', email: '', phoneNumber: '', employeeId: '', department: '', designation: '', password: '' };
const fields: { key: keyof NewEmployee; label: string; maxLength: number }[] = [
  { key: 'displayName', label: 'Full Name', maxLength: 100 },
  { key: 'email', label: 'Email', maxLength: 254 },
  { key: 'phoneNumber', label: 'Phone Number (e.g. +8801712345678)', maxLength: 16 },
  { key: 'employeeId', label: 'Employee ID', maxLength: 50 },
  { key: 'department', label: 'Department', maxLength: 100 },
  { key: 'designation', label: 'Designation', maxLength: 100 },
  { key: 'password', label: 'Password (temporary)', maxLength: 128 },
];

export default function AddEmployeeForm({ busy, submit, cancel, submitError }: {
  busy: boolean; submit: (employee: NewEmployee) => Promise<boolean>; cancel: () => void; submitError: string;
}) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  async function save() {
    const employee = { ...values };
    for (const field of fields) if (field.key !== 'password') employee[field.key] = employee[field.key].trim();
    if (Object.values(employee).some(value => !value.trim())) { setError('All fields are required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(employee.email)) { setError('Enter a valid email address.'); return; }
    if (!/^\+[1-9]\d{7,14}$/.test(employee.phoneNumber)) { setError('Use an international phone number starting with + and country code, with no spaces.'); return; }
    if (!/^[A-Za-z0-9_-]{1,50}$/.test(employee.employeeId)) { setError('Employee ID can contain letters, numbers, hyphens and underscores.'); return; }
    if (employee.password.length < 12 || !/[a-z]/.test(employee.password) || !/[A-Z]/.test(employee.password) || !/\d/.test(employee.password) || !/[^A-Za-z0-9\s]/.test(employee.password)) {
      setError('Use 12–128 characters with uppercase, lowercase, a number and a symbol for the temporary password.'); return;
    }
    setError('');
    // Keep the masked password in the mounted form so the admin can retry.
    // Success and cancellation both unmount the form and discard its values.
    await submit(employee);
  }
  return <Card>
    <Text style={type.heading}>Add employee</Text>
    <Text style={type.body}>All fields are required. The server assigns the employee role.</Text>
    {fields.map(field => <Field key={field.key} label={field.label}
      value={values[field.key]} editable={!busy} maxLength={field.maxLength}
      onChangeText={value => setValues(previous => ({ ...previous, [field.key]: value }))}
      secureTextEntry={field.key === 'password'}
      autoCapitalize={['email', 'password', 'employeeId'].includes(field.key) ? 'none' : 'words'}
      autoComplete="off"
      keyboardType={field.key === 'email' ? 'email-address' : field.key === 'phoneNumber' ? 'phone-pad' : 'default'} />)}
    <Text style={type.caption}>Use 12–128 characters with uppercase and lowercase letters, a number and a symbol.</Text>
    <Text style={type.caption}>Share the temporary password privately. Ask the employee to replace it with “Set or reset my password”. FieldTrack does not enforce the change.</Text>
    {!!(error || submitError) && <Feedback tone="error">{error || submitError}</Feedback>}
    <Action label={busy ? 'Creating employee…' : 'Create Employee'} disabled={busy} onPress={() => void save()} />
    <Action secondary label="Cancel" disabled={busy} onPress={cancel} />
  </Card>;
}
