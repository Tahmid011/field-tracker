import React, { useEffect, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { isEmulator } from '../config/firebase';
import { attendanceDay } from '../services/attendance';
import { offsetDay, reportDays } from '../services/attendanceReport';
import { cleanPhotoCache, photoJob, savePhotoParts, type PhotoJob } from '../services/photoExport';
import type { Profile } from '../types/account';
import { Action, Card, Feedback, Field, FilterChip } from '../ui/controls';
import { space, type } from '../ui/theme';

export default function PhotoExport({ profile, employees, employeeUid, visible }: {
  profile: Profile; employees: Profile[]; employeeUid: string; visible: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [start, setStart] = useState(attendanceDay);
  const [end, setEnd] = useState(attendanceDay);
  const [job, setJob] = useState<PhotoJob | null>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [part, setPart] = useState('1');
  const download = useRef<AbortController | null>(null);
  useEffect(cleanPhotoCache, []);
  useEffect(() => () => download.current?.abort(), [profile]);

  useEffect(() => {
    if (!expanded || !visible || busy || error || job === null || (job && job.state !== 'running')) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const next = await photoJob(profile, job && isEmulator
          ? { action: 'advance', id: job.id } : { action: 'status' });
        if (!ignore) setJob(next);
      } catch {
        if (!ignore) setError('Could not check the export. Check your connection and admin access.');
      }
    }, job ? (isEmulator ? 1200 : 8000) : 0);
    return () => { ignore = true; clearTimeout(timer); };
  }, [expanded, visible, profile, busy, error, job]);

  if (!profile.active || profile.role !== 'admin') return null;
  if (!expanded) return <Action secondary label="Export Store Photos" icon="photo" onPress={() => setExpanded(true)} />;
  const today = attendanceDay();
  const days = reportDays(start, end).length;
  const valid = !!days && end <= today;
  const uid = job ? job.employeeUid : employeeUid;
  const person = employees.find(p => p.uid === uid && p.companyId === profile.companyId);
  const scope = !uid ? 'All employees' : person ? [person.displayName, person.employeeId || person.email].join(' · ') : uid;
  const first = Number(part);
  const invalidPart = !Number.isInteger(first) || first < 1 || first > (job?.parts ?? 0);

  async function change() {
    setBusy(true); setError(''); setMessage('');
    try {
      setJob(await photoJob(profile, job ? { action: 'cancel', id: job.id } : { action: 'start', start, end, employeeUid }));
      setPart('1');
    } catch {
      setError('Could not confirm the request. Refresh to check the current export.');
    } finally { setBusy(false); }
  }

  async function save(current: PhotoJob, last: number) {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setBusy(true); setError(''); setMessage('Choose a private folder.');
    try {
      await savePhotoParts(profile, current, first, last, controller.signal, (n, text) => {
        setPart(String(Math.min(n, current.parts))); setMessage(text);
      });
      if (!controller.signal.aborted) setMessage('Saved. Open Files to view or share the ZIP files.');
    } catch (e) {
      setMessage('');
      if (!controller.signal.aborted && !/cancel/i.test(String(e))) {
        setError('Download failed. Check expiry, access, connection and free space. Retry from the indicated part.');
      }
    } finally {
      if (controller.signal.aborted) setMessage('Download stopped. Completed parts remain saved.');
      download.current = null; setBusy(false);
    }
  }

  return <Card>
    <Text style={type.heading}>Export Store Photos</Text>
    <Text style={type.body}>{scope}</Text>
    {job === undefined ? !error && <Feedback tone="loading">Checking previous export…</Feedback> : !job ? <>
      <Text style={type.caption}>Use the employee filter above. Choose 1–90 days, including both dates, in Asia/Dhaka.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {[1, 7, 30, 90].map(n => <FilterChip key={n} label={n === 1 ? 'Today' : n + ' days'}
          selected={days === n && end === today} disabled={busy}
          onPress={() => { setStart(offsetDay(today, 1 - n)); setEnd(today); }} />)}
      </View>
      <Field label="From" icon="calendar" placeholder="YYYY-MM-DD" value={start} maxLength={10} editable={!busy} onChangeText={setStart} />
      <Field label="Through" icon="calendar" placeholder="YYYY-MM-DD" value={end} maxLength={10} editable={!busy} onChangeText={setEnd} />
      {!valid && <Feedback tone="error">Enter valid dates in order through today, up to 90 days.</Feedback>}
      <Action label="Prepare ZIP files" disabled={busy || !valid || (!!uid && !person) || !!error}
        onPress={() => Alert.alert('Prepare store photos?', scope + ' · ' + days +
          ' day(s). Large exports can exceed 100 GB and incur processing, storage and download charges. Each ZIP includes its own CSV. Download within 24 hours of completion.',
          [{ text: 'Cancel' }, { text: 'Prepare', onPress: () => void change() }])} />
    </> : <>
      <Text style={type.caption}>{job.start} – {job.end} · Asia/Dhaka</Text>
      <Text style={type.body}>{job.visits} visits · {job.photos} photos · {job.missing} missing</Text>
      <Text style={type.body}>{job.parts} ZIP parts · {(job.bytes / 1e6).toFixed(1)} MB</Text>
      {job.state === 'running' ? <Feedback tone="loading">
        {job.failures ? 'Retrying the last part…' : isEmulator ? 'Preparing locally. Keep this section open.' : 'Queued or preparing. You can return later.'}
      </Feedback> : job.state === 'failed' ? <Feedback tone="error">Preparation failed. Remove this job and try again.</Feedback>
        : !job.parts ? <Feedback>No visits found in this range.</Feedback> : <>
          <Feedback tone="success">{`Ready until ${new Date(job.expires).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} Dhaka time. Save to a private folder.`}</Feedback>
          {job.parts > 1 && <Field label="Start at part" keyboardType="number-pad" value={part} editable={!busy} onChangeText={setPart} />}
          <Action label={job.parts === 1 ? 'Download ZIP' : 'Download from this part to the end'}
            disabled={busy || invalidPart} onPress={() => void save(job, job.parts)} />
          {job.parts > 1 && <Action secondary label="Download this part only"
            disabled={busy || invalidPart} onPress={() => void save(job, first)} />}
        </>}
      {download.current ? <Action secondary label="Stop download" onPress={() => download.current?.abort()} />
        : <Action secondary label={job.state === 'running' ? 'Cancel export' : 'Remove export'} disabled={busy}
          onPress={() => Alert.alert('Remove this export?', 'Server copies will expire immediately. Saved files and original photos are unaffected.',
            [{ text: 'Keep' }, { text: 'Remove', onPress: () => void change() }])} />}
    </>}
    {!!message && <Feedback>{message}</Feedback>}
    {!!error && <Feedback tone="error">{error}</Feedback>}
    {!!error && <Action secondary label="Refresh export" onPress={() => { setError(''); setJob(undefined); }} />}
    <Action secondary label="Close export" disabled={busy} onPress={() => { setExpanded(false); setJob(undefined); setError(''); setMessage(''); }} />
  </Card>;
}
