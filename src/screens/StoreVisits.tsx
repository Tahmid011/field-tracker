import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Action, Badge, Card, Detail, Feedback, Field, FilterChip, Icon } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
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
  const canAdd = editing && photos.length < maxPhotos;
  const confirmed = draft?.photoKeys.length ?? 0;
  return <Card>
    <View style={styles.row}>
      <Text style={[type.heading, styles.flex]}>{draft ? 'Saved draft' : 'New store visit'}</Text>
      <Badge label={!current ? 'Syncing' : shiftId ? 'On shift' : 'Off shift'} success={current && !!shiftId} />
    </View>
    {!current && <Feedback tone="loading">Waiting for the attendance server to confirm your shift.</Feedback>}
    {current && !shiftId && <Feedback>Check in before submitting a store visit.</Feedback>}
    {draft && !busy && <Feedback>{shiftEnded ? 'This shift ended. Discard this draft to start a new visit.'
      : 'This unfinished visit is saved on this device. Retry to continue.'}</Feedback>}
    {([
      ['storeName', 'Store name (required)', 120],
      ['address', 'Address (required)', 240],
      ['notes', 'Notes', 1000],
    ] as const).map(([field, label, maxLength]) => <Field key={field} label={label}
      icon={field === 'storeName' ? 'store' : field === 'address' ? 'pin' : undefined}
      value={fields[field]} maxLength={maxLength} editable={editing} autoCapitalize="sentences"
      onChangeText={value => setFields(previous => ({ ...previous, [field]: value }))}
      multiline={field === 'notes'} />)}
    <View style={styles.row}>
      <Text style={[type.label, styles.flex]}>Store photos</Text>
      <Text style={type.caption}>{photos.length} / {maxPhotos}</Text>
    </View>
    {!draft && <>
      <Text style={type.caption}>Add 1–{maxPhotos} JPEG or PNG photos · Up to 5 MB each</Text>
      <View style={styles.row}>
        <View style={styles.flex}><Action secondary icon="camera" label="Take photo" disabled={!canAdd}
          onPress={() => void addPhoto('camera')} /></View>
        <View style={styles.flex}><Action secondary icon="photo" label="Choose photo" disabled={!canAdd}
          onPress={() => void addPhoto('gallery')} /></View>
      </View>
    </>}
    {!!photos.length && <View style={styles.gallery}>
      {photos.map((uri, index) => <View key={`${uri}:${index}`} style={styles.photo}>
        <PhotoPreview uri={uri} label={`Photo ${index + 1}`} />
        {!draft && <Pressable accessibilityRole="button" accessibilityLabel={`Remove photo ${index + 1}`}
          style={styles.remove} disabled={!editing}
          onPress={() => setPhotos(previous => previous.filter((_, position) => position !== index))}>
          <Text style={[type.label, { color: editing ? colors.red : colors.muted }]}>Remove</Text>
        </Pressable>}
      </View>)}
    </View>}
    {draft && photos.length > 0 && <>
      <Text style={type.caption}>{confirmed} of {photos.length} uploads confirmed</Text>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="Confirmed photo uploads"
        accessibilityValue={{ min: 0, max: photos.length, now: confirmed }}>
        <View style={[styles.progress, { width: `${100 * confirmed / photos.length}%` }]} />
      </View>
    </>}
    {busy ? <Feedback tone="loading">{busy}</Feedback> : !!message &&
      <Feedback tone={message === 'Visit saved.' ? 'success' : 'error'}>{message}</Feedback>}
    {!loaded && !!message && <Action secondary label="Reload draft" onPress={() => { setMessage(''); setAttempt(value => value + 1); }} />}
    <Action label={draft && busy ? 'Please wait…' : draft ? 'Retry visit' : 'Submit visit with GPS'} icon="gps"
      disabled={!loaded || !!busy || shiftEnded || (!draft && (!current || !shiftId))}
      onPress={() => void save()} />
    {draft && (!draft.location || shiftEnded) && <Action secondary label="Discard draft" disabled={!!busy} onPress={discard} />}
  </Card>;
}

function PhotoPreview({ uri, label, onError }: { uri: string; label: string; onError?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable) return <Text style={type.error}>{label} unavailable</Text>;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`Enlarge ${label}`} onPress={() => setExpanded(true)}>
      <Image source={{ uri }} style={styles.image} onError={() => { setUnavailable(true); onError?.(); }} />
    </Pressable>
    {expanded && <Modal onRequestClose={() => setExpanded(false)}>
      <View style={styles.preview}>
        <Image accessibilityLabel={label} source={{ uri }} resizeMode="contain" style={styles.flex} />
        <Action label="Close photo" onPress={() => setExpanded(false)} />
      </View>
    </Modal>}
  </>;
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
  const loading = status === 'Loading photo…';
  return <View style={styles.photo}>
    {uri ? <PhotoPreview uri={uri} label={`Visit photo ${index + 1}`}
      onError={() => { setUri(''); setStatus('Photo could not display.'); }} />
      : <Action secondary icon="photo" label={`Load photo ${index + 1}`} disabled={loading} onPress={() => void open()} />}
    {!!status && <Feedback tone={loading ? 'loading' : 'error'}>{status}</Feedback>}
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
  return <>
    <Text style={type.heading}>{profile.role === 'admin' ? 'Company visit history' : 'My visit history'}</Text>
    {error ? <>
      <Feedback tone="error">Visit history could not load.</Feedback>
      <Action secondary label="Retry history" onPress={() => setRetry(value => value + 1)} />
    </> : !current ? <Feedback tone="loading">{visits.length ? 'Showing saved results while connecting…' : 'Waiting for the visits server…'}</Feedback>
      : !visits.length && <Feedback>No visits found.</Feedback>}
    {visits.map(visit => <Card key={visit.id}>
      <View style={styles.row}>
        <View style={styles.store}><Icon name="store" /></View>
        <View style={styles.flex}>
          <Text style={type.heading}>{visit.storeName}</Text>
          <Text style={type.caption}>{visitTime.format(visit.createdAt.toDate())}</Text>
        </View>
      </View>
      {profile.role === 'admin' && <Text style={type.label}>{visit.employeeName || 'Employee'} · {visit.employeeId || visit.employeeUid}</Text>}
      <Text style={type.body}>{visit.address}</Text>
      <View style={styles.row}>
        <Icon name="photo" size={18} color={colors.muted} />
        <Text style={[type.caption, styles.flex]}>{visit.photoTypes.length} {visit.photoTypes.length === 1 ? 'photo' : 'photos'}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: selected === visit.id }} style={styles.details}
          onPress={() => setSelected(selected === visit.id ? '' : visit.id)}>
          <Text style={type.link}>{selected === visit.id ? 'Close details' : 'View details'}</Text>
        </Pressable>
      </View>
      {selected === visit.id && <>
        {!!visit.notes && <Text style={type.body}>{visit.notes}</Text>}
        {!!visit.department && <Detail label="Department" value={visit.department} />}
        {!!visit.designation && <Detail label="Designation" value={visit.designation} />}
        <Detail label="GPS" value={`${visit.location.latitude.toFixed(5)}, ${visit.location.longitude.toFixed(5)}`} />
        <Detail label="Accuracy" value={`±${Math.round(visit.location.accuracy)} m`} />
        {visible && !!visit.photoTypes.length && <View style={styles.gallery}>
          {visit.photoTypes.map((_, index) => <VisitPhoto key={index} profile={profile} visitId={visit.id} index={index} />)}
        </View>}
      </>}
    </Card>)}
    {visits.length === count && <Action secondary label="Load more visits" onPress={() => setCount(value => value + pageSize)} />}
  </>;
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
  return <View style={[styles.content, !visible && styles.hidden]}>
    {profile.role === 'employee' ? <EmployeeVisitForm profile={profile} /> : <Card>
      <Text style={type.heading}>Filter visits</Text>
      {employeeError && <Feedback tone="error">Employee filters could not load.</Feedback>}
      <ScrollView horizontal contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled">
        {[{ uid: '', displayName: 'All employees', employeeId: undefined }, ...employees].map(employee =>
          <FilterChip key={employee.uid} label={employee.employeeId ? `${employee.displayName} · ${employee.employeeId}` : employee.displayName}
            selected={employeeUid === employee.uid} onPress={() => setEmployeeUid(employee.uid)} />)}
      </ScrollView>
      <Field label="Visit date (Dhaka time)" icon="calendar" accessibilityLabel="Visit date" placeholder="YYYY-MM-DD"
        value={dateInput} onChangeText={setDateInput} maxLength={10} />
      <Action label="Apply date filter" onPress={() => {
        const date = dateInput.trim();
        if (date && !visitDateRange(date)) { setDateError('Enter a valid date as YYYY-MM-DD.'); return; }
        setDateError('');
        setDay(date);
      }} />
      {!!dateError && <Feedback tone="error">{dateError}</Feedback>}
      {!!day && <Action secondary label={`Clear date filter (${day})`} onPress={() => { setDay(''); setDateInput(''); setDateError(''); }} />}
    </Card>}
    <VisitHistory key={`${employeeUid}:${day}`} profile={profile} employeeUid={employeeUid} day={day} visible={visible} />
  </View>;
}

const styles = StyleSheet.create({
  content: { gap: space.lg },
  hidden: { display: 'none' },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  filters: { gap: space.sm, paddingBottom: space.xs },
  gallery: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.md },
  photo: { width: '48%', gap: space.xs },
  image: { width: '100%', aspectRatio: 1.3, borderRadius: radius.sm, backgroundColor: colors.canvas },
  preview: { flex: 1, backgroundColor: colors.text, padding: space.lg, paddingVertical: 48, gap: space.lg },
  remove: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  details: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.xs },
  store: { backgroundColor: colors.tint, borderRadius: radius.sm, padding: space.md },
  track: { height: 7, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.border },
  progress: { height: '100%', backgroundColor: colors.accent },
});
