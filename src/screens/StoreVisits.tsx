import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { Profile } from '../types/account';
import type { StoreVisit, VisitDraft, VisitFields } from '../types/visit';
import { watchAttendanceEmployees, watchOpenShift } from '../services/attendance';
import {
  clearVisitDraft, createVisitDraft, loadVisitDraft, loadVisitPhoto, maxPhotoBytes, maxPhotos,
  submitVisit, visitDateRange, visitPhotoData, watchVisits,
} from '../services/visits';

const emptyFields: VisitFields = { storeName: '', address: '', notes: '' };
const visitTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const pageSize = 25;

function EmployeeVisitForm({ profile }: { profile: Profile }) {
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [current, setCurrent] = useState(false);
  const [fields, setFields] = useState(emptyFields);
  const [photos, setPhotos] = useState<string[]>([]);
  const [draft, setDraft] = useState<VisitDraft | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [shiftEnded, setShiftEnded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false);

  useEffect(() => watchOpenShift(profile.uid, (id, confirmed) => {
    setShiftId(id);
    setCurrent(confirmed);
  }, () => setCurrent(false)), [profile.uid]);

  useEffect(() => {
    let mounted = true;
    loadVisitDraft(profile).then(stored => {
      if (!mounted) return;
      setDraft(stored);
      if (stored) {
        setFields({ storeName: stored.storeName, address: stored.address, notes: stored.notes });
        setPhotos(stored.photos);
      }
      setLoaded(true);
    }, () => {
      if (mounted) setMessage('Could not load the saved draft. Retry before submitting.');
    });
    return () => { mounted = false; };
  }, [profile, attempt]);

  async function addPhoto(source: 'camera' | 'gallery') {
    if (working.current || photos.length >= maxPhotos) return;
    working.current = true;
    setBusy('Opening photos…');
    setMessage('');
    try {
      if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        throw new Error('Allow camera access to take a store photo.');
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.fileSize ?? 0) > maxPhotoBytes) throw new Error('Each photo must be 5 MB or smaller.');
      await visitPhotoData(asset.uri);
      setPhotos(previous => [...previous, asset.uri]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open the photo.');
    } finally {
      working.current = false;
      setBusy('');
    }
  }

  async function save() {
    if (working.current || !loaded || (!draft && (!current || !shiftId))) return;
    working.current = true;
    setBusy('Preparing visit…');
    setMessage('');
    try {
      const pending = draft ?? createVisitDraft(fields, photos, shiftId!);
      await submitVisit(profile, pending, !!draft, (next, progress) => {
        setDraft(next);
        setBusy(progress);
      });
      setDraft(null);
      setFields(emptyFields);
      setPhotos([]);
      setShiftEnded(false);
      setMessage('Visit saved.');
    } catch (failure) {
      const error = failure as { code?: string; message?: string; details?: { reason?: string } };
      if (error.details?.reason === 'shift-ended') setShiftEnded(true);
      const interrupted = ['functions/unavailable', 'functions/deadline-exceeded', 'functions/internal'].includes(error.code ?? '');
      setMessage(interrupted ? `The visit request failed (${error.code}). Retry this draft.` : error.message ?? 'Could not save the visit. Retry this draft.');
    } finally {
      working.current = false;
      setBusy('');
    }
  }

  function discard() {
    Alert.alert('Discard visit draft?', 'This clears the unfinished form on this device.', [
      { text: 'Keep draft', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => {
        if (working.current) return;
        working.current = true;
        setBusy('Clearing draft…');
        void clearVisitDraft(profile).then(() => {
          setDraft(null);
          setFields(emptyFields);
          setPhotos([]);
          setShiftEnded(false);
          setMessage('');
        }, () => setMessage('Could not clear the draft. Try again.')).finally(() => {
          working.current = false;
          setBusy('');
        });
      } },
    ]);
  }

  const editing = loaded && !busy && !draft;
  return <View style={styles.panel}>
    <Text style={styles.title}>New store visit</Text>
    {!current && <Text>Waiting for the attendance server to confirm your shift.</Text>}
    {current && !shiftId && <Text>Check in before submitting a store visit.</Text>}
    {draft && <Text>An unfinished visit is saved on this device. Retry to continue.</Text>}
    {([
      ['storeName', 'Store name (required)', 120],
      ['address', 'Address (required)', 240],
      ['notes', 'Notes', 1000],
    ] as const).map(([field, label, maxLength]) => <View key={field}>
      <Text>{label}</Text>
      <TextInput accessibilityLabel={label} value={fields[field]} maxLength={maxLength} editable={editing}
        onChangeText={value => setFields(previous => ({ ...previous, [field]: value }))}
        multiline={field === 'notes'} style={styles.input} />
    </View>)}
    <Text>Add up to {maxPhotos} JPEG or PNG photos, maximum 5 MB each.</Text>
    <Button title="Take photo" disabled={!editing || photos.length >= maxPhotos} onPress={() => void addPhoto('camera')} />
    <Button title="Choose photo" disabled={!editing || photos.length >= maxPhotos} onPress={() => void addPhoto('gallery')} />
    {photos.map((uri, index) => <View key={`${uri}:${index}`} style={styles.photo}>
      <Image accessibilityLabel={`Photo ${index + 1}`} source={{ uri }} style={styles.image} />
      {!draft && <Button title={`Remove photo ${index + 1}`} disabled={!editing}
        onPress={() => setPhotos(previous => previous.filter((_, position) => position !== index))} />}
    </View>)}
    <Button title={draft ? 'Retry visit' : 'Submit visit with GPS'}
      disabled={!loaded || !!busy || shiftEnded || (!draft && (!current || !shiftId))}
      onPress={() => void save()} />
    {draft && (!draft.location || shiftEnded) && <Button title="Discard draft" disabled={!!busy} onPress={discard} />}
    {!loaded && !!message && <Button title="Reload draft" onPress={() => { setMessage(''); setAttempt(value => value + 1); }} />}
    {!!(busy || message) && <Text accessibilityLiveRegion="polite">{busy || message}</Text>}
  </View>;
}

function VisitPhoto({ profile, visitId, index }: { profile: Profile; visitId: string; index: number }) {
  const [uri, setUri] = useState('');
  const [status, setStatus] = useState('');
  async function open() {
    setStatus('Loading photo…');
    try { setUri(await loadVisitPhoto(profile, visitId, index)); }
    catch { setStatus('Photo could not load.'); return; }
    setStatus('');
  }
  return <View style={styles.photo}>
    {uri ? <Image source={{ uri }} accessibilityLabel={`Visit photo ${index + 1}`} style={styles.image}
      onError={() => { setUri(''); setStatus('Photo could not display.'); }} />
      : <Button title={`Load photo ${index + 1}`} disabled={status === 'Loading photo…'} onPress={() => void open()} />}
    {!!status && <Text accessibilityLiveRegion="polite">{status}</Text>}
  </View>;
}

function VisitHistory({ profile, employeeUid, day, visible }: { profile: Profile; employeeUid: string; day: string; visible: boolean }) {
  const [visits, setVisits] = useState<StoreVisit[]>([]);
  const [count, setCount] = useState(pageSize);
  const [current, setCurrent] = useState(false);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!visible) return;
    setCurrent(false);
    setError(false);
    return watchVisits(profile, employeeUid, day, count, (records, confirmed) => {
      setVisits(records);
      setCurrent(confirmed);
    }, () => { setVisits([]); setError(true); });
  }, [profile, employeeUid, day, count, visible, retry]);
  return <View style={styles.panel}>
    <Text style={styles.title}>{profile.role === 'admin' ? 'Company visit history' : 'My visit history'}</Text>
    {error ? <><Text>Visit history could not load.</Text><Button title="Retry history" onPress={() => setRetry(value => value + 1)} /></>
      : !current ? <Text>{visits.length ? 'Showing saved results while connecting…' : 'Waiting for the visits server…'}</Text>
      : !visits.length && <Text>No visits found.</Text>}
    {visits.map(visit => <View key={visit.id} style={styles.item}>
      <Text style={styles.title}>{visit.storeName}</Text>
      <Text>{visitTime.format(visit.createdAt.toDate())}</Text>
      {profile.role === 'admin' && <Text>{visit.employeeName || 'Employee'} · {visit.employeeId || visit.employeeUid}</Text>}
      <Button title={selected === visit.id ? 'Close details' : 'View details'} onPress={() => setSelected(selected === visit.id ? '' : visit.id)} />
      {selected === visit.id && <>
        <Text>Address: {visit.address}</Text>
        {!!visit.notes && <Text>Notes: {visit.notes}</Text>}
        {!!visit.department && <Text>Department: {visit.department}</Text>}
        {!!visit.designation && <Text>Designation: {visit.designation}</Text>}
        <Text>GPS: {visit.location.latitude.toFixed(5)}, {visit.location.longitude.toFixed(5)} · ±{Math.round(visit.location.accuracy)} m</Text>
        {visible && visit.photoTypes.map((_, index) => <VisitPhoto key={index} profile={profile} visitId={visit.id} index={index} />)}
      </>}
    </View>)}
    {visits.length === count && <Button title="Load more visits" onPress={() => setCount(value => value + pageSize)} />}
  </View>;
}

export default function StoreVisits({ profile, visible }: { profile: Profile; visible: boolean }) {
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [employeeUid, setEmployeeUid] = useState('');
  const [employeeError, setEmployeeError] = useState(false);
  const [dateInput, setDateInput] = useState('');
  const [day, setDay] = useState('');
  const [dateError, setDateError] = useState('');
  useEffect(() => {
    if (!visible || profile.role !== 'admin') return;
    setEmployeeError(false);
    return watchAttendanceEmployees(profile.companyId, (records, current) => {
      if (current) setEmployees(records);
    }, () => setEmployeeError(true));
  }, [profile, visible]);
  return <View style={{ display: visible ? 'flex' : 'none' }}>
    {profile.role === 'employee' ? <EmployeeVisitForm profile={profile} /> : <View style={styles.panel}>
      <Text style={styles.title}>Filter visits</Text>
      {employeeError && <Text>Employee filters could not load.</Text>}
      <ScrollView horizontal contentContainerStyle={styles.filters}>
        {[{ uid: '', displayName: 'All employees', employeeId: undefined }, ...employees].map(employee =>
          <Button key={employee.uid} title={employee.employeeId ? `${employee.displayName} · ${employee.employeeId}` : employee.displayName}
            disabled={employeeUid === employee.uid} onPress={() => setEmployeeUid(employee.uid)} />)}
      </ScrollView>
      <Text>Visit date (Dhaka time)</Text>
      <TextInput accessibilityLabel="Visit date" placeholder="YYYY-MM-DD" value={dateInput}
        onChangeText={setDateInput} maxLength={10} style={styles.input} />
      <Button title="Apply date filter" onPress={() => {
        const date = dateInput.trim();
        if (date && !visitDateRange(date)) { setDateError('Enter a valid date as YYYY-MM-DD.'); return; }
        setDateError('');
        setDay(date);
      }} />
      {!!dateError && <Text accessibilityRole="alert">{dateError}</Text>}
      {!!day && <Button title={`Clear date filter (${day})`} onPress={() => { setDay(''); setDateInput(''); setDateError(''); }} />}
    </View>}
    <VisitHistory key={`${employeeUid}:${day}`} profile={profile} employeeUid={employeeUid} day={day} visible={visible} />
  </View>;
}

const styles = StyleSheet.create({
  panel: { padding: 16, backgroundColor: '#fff', borderRadius: 16, marginBottom: 14, gap: 9 },
  title: { color: '#0e1932', fontSize: 17, fontWeight: '800' },
  input: { borderWidth: 1, borderColor: '#d5dfec', borderRadius: 8, padding: 10, color: '#1b2b41' },
  item: { borderTopWidth: 1, borderColor: '#d5dfec', paddingTop: 10, gap: 6 },
  photo: { gap: 5, marginVertical: 4 },
  image: { width: '100%', height: 210, borderRadius: 8, backgroundColor: '#f2f5fa', resizeMode: 'contain' },
  filters: { gap: 8 },
});
