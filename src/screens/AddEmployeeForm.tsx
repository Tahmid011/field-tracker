import React, { useState } from 'react';
import { Button, StyleSheet, Text, TextInput, View } from 'react-native';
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
  return <View style={styles.form}>
    <Text style={styles.title}>Add Employee</Text>
    {fields.map(field => <View key={field.key}>
      <Text>{field.label}</Text>
      <TextInput accessibilityLabel={field.label} value={values[field.key]} editable={!busy}
        onChangeText={value => setValues(previous => ({ ...previous, [field.key]: value }))}
        style={styles.input} maxLength={field.maxLength} secureTextEntry={field.key === 'password'}
        autoCapitalize={['email', 'password', 'employeeId'].includes(field.key) ? 'none' : 'words'}
        autoCorrect={false} autoComplete="off"
        keyboardType={field.key === 'email' ? 'email-address' : field.key === 'phoneNumber' ? 'phone-pad' : 'default'} />
    </View>)}
    <Text>Role: employee (assigned by the server)</Text>
    <Text style={styles.hint}>Share the temporary password privately. Ask the employee to use “Set or reset my password” to replace it. Password replacement is not automatically enforced.</Text>
    {!!(error || submitError) && <Text accessibilityRole="alert" style={styles.error}>{error || submitError}</Text>}
    <Button title={busy ? 'Creating employee…' : 'Create Employee'} disabled={busy} onPress={() => void save()} />
    <Button title="Cancel" disabled={busy} onPress={cancel} />
  </View>;
}
const styles = StyleSheet.create({
  form: { marginVertical: 16 }, title: { fontSize: 18, fontWeight: 'bold', marginBottom: 12 },
  input: { borderWidth: 1, borderColor: '#ccd3de', borderRadius: 8, padding: 12, marginTop: 4, marginBottom: 12, color: '#17263c', backgroundColor: '#fff' },
  hint: { marginVertical: 10, color: '#42536b' }, error: { color: '#a11', marginVertical: 8 },
});
