import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { defaultMessage, maxLength, reminderCooldownMs, validMessage } from '../../functions/returnNoticeMessage';
import { dhaka, milliseconds } from '../services/geofenceMonitoring';
import { canSendNotice, sendReturnNotice, sendReturnReminder, type Notice, type NoticeFeed } from '../services/returnNotices';
import type { TrackingRow } from '../services/trackingRoster';
import { Action, Detail, Feedback, Field, FilterChip } from '../ui/controls';
import { space, type } from '../ui/theme';

type Props = { row: TrackingRow; now: number; feed: NoticeFeed };

export function ReminderAction({ initial, row, now }: { initial: Notice; row: TrackingRow; now: number }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const sequence = (initial.lastReminderSequence ?? 0) + 1;
  const deadline = Math.ceil(milliseconds(sequence > 1 ? initial.lastReminderAt : initial.sentAt)) + reminderCooldownMs;
  const eligible = initial.kind === 'INITIAL' && initial.companyId === row.employee.companyId &&
    initial.employeeUid === row.employee.uid && initial.incidentId === row.zone?.state?.incidentId && canSendNotice(row, now);
  const disabled = !eligible || !(now >= deadline) || busy || sent === sequence;
  async function remind() {
    if (disabled || lock.current || !canSendNotice(row, Date.now())) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await sendReturnReminder(initial.companyId, initial.incidentId, sequence);
      setSent(sequence);
    } catch (e) {
      const code = (e as { code?: string })?.code;
      setError(code === 'functions/resource-exhausted' ? 'Please wait 30 minutes after the most recent delivery.'
        : code === 'functions/aborted' || code === 'functions/already-exists' ? 'A reminder was already sent. Check the latest delivery.'
        : code === 'functions/failed-precondition' ? 'A fresh, confirmed outside incident is required.'
        : 'Could not confirm the reminder. Check the notice history and your connection.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <View style={{ gap: space.sm }}>
    {!!initial.lastReminderAt && <Detail label={'Reminder ' + (sequence - 1)} value={dhaka(initial.lastReminderAt)} />}
    <Action secondary icon="bell" label="Send Reminder" disabled={disabled} onPress={remind} />
    {busy ? <Feedback tone="loading">Sending reminder…</Feedback>
      : error ? <Feedback tone="error">{error}</Feedback>
      : sent === sequence || (sent > 0 && sent === sequence - 1 && now < deadline)
        ? <Feedback tone="success">Reminder sent.</Feedback> : null}
    <Text style={type.caption}>{!eligible ? 'Requires a fresh, confirmed outside incident.'
      : sent === sequence ? 'Waiting for the server timestamp.'
      : now < deadline ? 'Available in ' + Math.ceil((deadline - now) / 60000) + ' min · 30 minutes between sends'
      : 'Resends the original message to this employee.'}</Text>
  </View>;
}

export default function ReturnNoticeAction({ row, now, feed }: Props) {
  const incidentId = row.zone?.state?.incidentId;
  const notice = incidentId ? feed.records?.get(incidentId) : undefined;
  const [draft, edit] = useState<string>();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const message = draft ?? defaultMessage;
  const eligible = feed.companyId === row.employee.companyId && canSendNotice(row, now);
  const valid = validMessage(message);
  const disabled = !eligible || !feed.records || !!notice || sending || sent || !valid;

  async function send() {
    if (locked.current || disabled || !incidentId) return;
    if (!canSendNotice(row, Date.now())) {
      setError('The GPS confirmation expired. Wait for a fresh outside report.');
      return;
    }
    locked.current = true;
    setSending(true);
    setError('');
    try {
      await sendReturnNotice({ companyId: feed.companyId, incidentId, message: message.trim() });
      setSent(true);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'functions/already-exists') {
        setSent(true);
      } else {
        locked.current = false;
        setError(code === 'functions/failed-precondition' ? 'This incident is no longer eligible. Check the latest tracking status.'
          : code === 'functions/permission-denied' ? 'You no longer have access to send this notice.'
          : 'Could not confirm delivery. Check your connection and try again.');
      }
    } finally {
      setSending(false);
    }
  }

  if (notice) {
    if (notice.companyId !== feed.companyId || notice.employeeUid !== row.employee.uid ||
        notice.incidentId !== incidentId || notice.kind !== 'INITIAL') {
      return <Feedback tone="error">Could not verify this notice.</Feedback>;
    }
    return <>
      <Feedback tone="success">Notice Sent</Feedback>
      {!!notice.lastReminderSequence && <Text style={type.label}>Initial notice receipts</Text>}
      <Detail label="Sent · Dhaka" value={dhaka(notice.sentAt)} />
      <Detail label="Read" value={notice.status !== 'SENT' && notice.readAt ? dhaka(notice.readAt) : 'Pending'} />
      <Detail label="Acknowledged" value={notice.status === 'ACKNOWLEDGED' && notice.acknowledgedAt
        ? dhaka(notice.acknowledgedAt) : 'Pending'} />
      <ReminderAction initial={notice} row={row} now={now} />
    </>;
  }

  return <View style={{ gap: space.sm }}>
    {sent ? <Feedback tone="success">Notice Sent · Waiting for receipt details</Feedback> : <>
      {eligible && feed.records && <View style={{ gap: space.sm }}>
        {draft !== undefined && <>
          <Field label="Return message" multiline maxLength={maxLength} editable={!sending}
            value={draft} onChangeText={edit} />
          {!valid && <Feedback tone="error">Enter a return message of up to 500 characters.</Feedback>}
        </>}
        <View style={{ alignSelf: 'flex-start' }}>
          <FilterChip label={draft === undefined ? 'Edit message' : 'Use default message'}
            selected={draft !== undefined} disabled={sending} onPress={() => edit(draft === undefined ? defaultMessage : undefined)} />
        </View>
      </View>}
      <Action icon="bell" label="Send Return Notice" disabled={disabled} onPress={send} />
      {sending ? <Feedback tone="loading">Sending return notice…</Feedback>
        : error ? <Feedback tone="error">{error}</Feedback>
        : !eligible ? <Text style={type.caption}>Requires a fresh, confirmed outside incident.</Text> : null}
    </>}
    {incidentId && !feed.records && (feed.failed
      ? <Action secondary label="Notice status unavailable · Retry" onPress={feed.retry} />
      : <Feedback tone="loading">Checking notice status…</Feedback>)}
  </View>;
}
