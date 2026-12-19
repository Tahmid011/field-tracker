import React, { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { changeNoticeStatus, markNoticeRead, noticeLimits, saveNotice, useNotices } from '../services/notices';
import type { Profile } from '../types/account';
import { noticePriorities, type Notice, type NoticeFields, type NoticePriority } from '../types/notice';
import { Action, Badge, Card, Feedback, Field, FilterChip, Icon } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

const emptyFields: NoticeFields = { title: '', message: '', priority: 'normal' };
const priorities = Object.keys(noticePriorities) as NoticePriority[];
const publicationTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

export default function Notices({ profile, feed, initialNotice }: { profile: Profile; feed: ReturnType<typeof useNotices>; initialNotice?: string }) {
  const admin = profile.role === 'admin';
  const [fields, setFields] = useState(emptyFields);
  const [editing, setEditing] = useState<string>();
  const [open, setOpen] = useState<string | undefined>(initialNotice);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [feedbackAt, setFeedbackAt] = useState<string>();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const editedNotice = feed.records?.find(notice => notice.id === editing && notice.status !== 'archived');

  async function act(task: () => Promise<void>, success: string, target?: string, after?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    setFeedback('');
    setFeedbackAt(target);
    try {
      await task();
      after?.();
      setFeedback(success);
    } catch (failure) {
      setFailed(true);
      const error = failure as { code?: string; message?: string };
      if (error.code === 'permission-denied') {
        setFeedback('This notice or your access changed. Check the list and try again.');
      } else if (error.code === 'unavailable') {
        setFeedback('Could not reach Firestore. Reconnect and try again.');
      } else {
        setFeedback(error.code ? 'Could not save the notice change. Try again.' : error.message ?? 'Could not save the notice change.');
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function resetEditor() {
    setEditing(undefined);
    setFields(emptyFields);
  }

  function edit(notice: Notice) {
    setEditing(notice.id);
    setOpen(notice.id);
    setFields({ title: notice.title, message: notice.message, priority: notice.priority });
    setFeedback('');
  }

  function archive(notice: Notice) {
    Alert.alert('Archive this notice?', 'Employees will no longer see it in the notice board.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Archive', style: 'destructive', onPress: () => {
        void act(() => changeNoticeStatus(profile, notice.id, 'archived'), 'Notice archived.', notice.id, () => {
          if (editing === notice.id) resetEditor();
        });
      } },
    ]);
  }

  function editor(id?: string) {
    return <>
      <View style={styles.row}>
        <Icon name={id ? 'edit' : 'plus'} />
        <Text accessibilityRole="header" style={type.heading}>{id ? 'Edit notice' : 'Create notice'}</Text>
      </View>
      <Field label="Title" accessibilityLabel="Notice title" placeholder="Notice title" autoCapitalize="sentences"
        value={fields.title} maxLength={noticeLimits.title} editable={!busy}
        onChangeText={title => setFields(previous => ({ ...previous, title }))} />
      <Field label="Message" accessibilityLabel="Notice message" placeholder="Write your announcement"
        multiline autoCapitalize="sentences" autoCorrect value={fields.message} maxLength={noticeLimits.message}
        editable={!busy} onChangeText={message => setFields(previous => ({ ...previous, message }))} />
      <Text style={type.label}>Priority</Text>
      <View style={styles.row}>
        {priorities.map(priority => <FilterChip key={priority} label={noticePriorities[priority]}
          selected={fields.priority === priority} disabled={busy}
          onPress={() => setFields(previous => ({ ...previous, priority }))} />)}
      </View>
      <Action label={id ? 'Save changes' : 'Save draft'} disabled={busy}
        onPress={() => void act(() => saveNotice(profile, fields, id), id ? 'Notice updated.' : 'Draft saved.', id, resetEditor)} />
      {!!id && <Action secondary label="Cancel editing" disabled={busy} onPress={resetEditor} />}
    </>;
  }

  function status(id?: string) {
    return feedbackAt === id && !!(busy || feedback) &&
      <Feedback tone={busy ? 'loading' : failed ? 'error' : 'success'}>{busy ? 'Saving…' : feedback}</Feedback>;
  }

  return <>
    {admin && !editedNotice && <Card>{editing ? <>
      <Feedback tone="error">This notice is unavailable for editing.</Feedback>
      <Action secondary label="Close editor" onPress={resetEditor} />
    </> : editor()}</Card>}
    {status()}
    {feed.error && <Card>
      <Feedback tone="error">Could not load the notice board.</Feedback>
      <Action secondary label="Retry notices" onPress={feed.retry} />
    </Card>}
    {!feed.error && !feed.current && <Feedback tone="loading">{feed.records
      ? 'Showing last synced notices. Updating…' : 'Loading notices…'}</Feedback>}
    {!feed.error && feed.records?.length === 0 && <Card style={styles.empty}>
      <Icon name="notice" size={32} />
      <Text style={type.heading}>{admin ? 'No notices yet' : 'No published notices yet'}</Text>
      <Text style={type.body}>{admin ? 'Save a draft above to get started.' : 'Company announcements will appear here.'}</Text>
    </Card>}
    {feed.records?.map(notice => {
      const expanded = notice.id === open;
      const read = feed.readIds?.has(notice.id);
      const disabled = !!editedNotice || busy;
      const published = notice.status === 'published';
      return <Card key={notice.id} style={!admin && read === false && styles.unread}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded, disabled }} disabled={disabled}
          style={styles.summary} onPress={() => setOpen(expanded ? undefined : notice.id)}>
          <View style={styles.row}>
            <Badge label={noticePriorities[notice.priority]} neutral={notice.priority === 'normal'} danger={notice.priority === 'urgent'} />
            {admin ? <Badge label={notice.status[0].toUpperCase() + notice.status.slice(1)} success={published} neutral={!published} />
              : read !== undefined && <Badge label={read ? 'Read' : 'Unread'} neutral={read} />}
          </View>
          <Text style={type.heading}>{notice.title}</Text>
          {notice.publishedAt && <Text style={type.caption}>Published {publicationTime.format(notice.publishedAt.toDate())}</Text>}
          <View style={styles.row}>
            <Text style={type.link}>{expanded ? 'Close details' : 'View details'}</Text>
            <View style={expanded && styles.up}><Icon name="chevron" size={16} /></View>
          </View>
        </Pressable>
        {expanded && <View style={styles.details}>
          {editedNotice?.id === notice.id ? editor(notice.id) : <Text selectable style={styles.body}>{notice.message}</Text>}
          {!admin && read === false && <Action icon="check" label="Mark as read" disabled={busy}
            onPress={() => void act(() => markNoticeRead(profile, notice.id), 'Notice marked as read.', notice.id)} />}
          {admin && notice.status !== 'archived' && <>
            {editedNotice?.id !== notice.id && <Action secondary icon="edit" label="Edit notice" disabled={busy} onPress={() => edit(notice)} />}
            {notice.status === 'draft' && <Action icon="notice" label="Publish notice" disabled={busy || editing === notice.id}
              onPress={() => void act(() => changeNoticeStatus(profile, notice.id, 'published'), 'Notice published.', notice.id)} />}
            <Action secondary label="Archive notice" disabled={busy} onPress={() => archive(notice)} />
          </>}
          {status(notice.id)}
        </View>}
      </Card>;
    })}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  empty: { alignItems: 'center', paddingVertical: space.xxl },
  unread: { borderLeftWidth: 4, borderLeftColor: colors.primary },
  summary: { gap: space.sm },
  up: { transform: [{ rotate: '180deg' }] },
  details: { borderTopWidth: 1, borderColor: colors.border, paddingTop: space.md, gap: space.md },
  body: { ...type.body, color: colors.text },
});
