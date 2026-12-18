import React, { useRef, useState } from 'react';
import { Alert, Button, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { changeNoticeStatus, markNoticeRead, noticeLimits, saveNotice, useNotices } from '../services/notices';
import type { Profile } from '../types/account';
import { noticePriorities, type Notice, type NoticeFields, type NoticePriority } from '../types/notice';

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
  const pending = useRef(false);
  const editedNotice = feed.records?.find(notice => notice.id === editing && notice.status !== 'archived');

  async function act(task: () => Promise<void>, success: string, target?: string, after?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback('');
    setFeedbackAt(target);
    try {
      await task();
      after?.();
      setFeedback(success);
    } catch (failure) {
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
    return <View style={styles.panel}>
      <Text style={styles.heading}>{id ? 'Edit notice' : 'Create notice'}</Text>
      <Text>Title</Text>
      <TextInput style={styles.input} accessibilityLabel="Notice title" value={fields.title} maxLength={noticeLimits.title}
        editable={!busy} onChangeText={title => setFields(previous => ({ ...previous, title }))} />
      <Text>Message</Text>
      <TextInput style={[styles.input, styles.message]} accessibilityLabel="Notice message" value={fields.message}
        maxLength={noticeLimits.message} multiline editable={!busy}
        onChangeText={message => setFields(previous => ({ ...previous, message }))} />
      <Text>Priority</Text>
      <View style={styles.priorities}>
        {priorities.map(priority => <Pressable key={priority} accessibilityRole="button"
          accessibilityState={{ selected: fields.priority === priority, disabled: busy }} disabled={busy}
          style={[styles.chip, fields.priority === priority && styles.selectedChip]}
          onPress={() => setFields(previous => ({ ...previous, priority }))}>
          <Text style={styles.chipText}>{noticePriorities[priority]}</Text>
        </Pressable>)}
      </View>
      <Button title={id ? 'Save changes' : 'Save draft'} disabled={busy}
        onPress={() => void act(() => saveNotice(profile, fields, id), id ? 'Notice updated.' : 'Draft saved.', id, resetEditor)} />
      {!!id && <Button title="Cancel editing" disabled={busy} onPress={resetEditor} />}
    </View>;
  }

  function status(id?: string) {
    return feedbackAt === id && !!(busy || feedback) &&
      <Text style={styles.feedback} accessibilityLiveRegion="polite">{busy ? 'Saving…' : feedback}</Text>;
  }

  return <>
    {admin && !editedNotice && (editing ? <View style={styles.panel}>
      <Text>This notice is unavailable for editing.</Text>
      <Button title="Close editor" onPress={resetEditor} />
    </View> : editor())}
    {status()}
    {feed.error && <View style={styles.panel}>
      <Text accessibilityRole="alert">Could not load the notice board.</Text>
      <Button title="Retry notices" onPress={feed.retry} />
    </View>}
    {!feed.error && !feed.records && <Text style={styles.feedback}>Loading notices…</Text>}
    {!feed.error && feed.records?.length === 0 && <Text style={styles.feedback}>{admin ? 'No notices yet.' : 'No published notices yet.'}</Text>}
    {feed.records?.map(notice => {
      const expanded = notice.id === open;
      const read = feed.readIds?.has(notice.id);
      return <View style={styles.panel} key={notice.id}>
        <Text style={styles.heading}>{notice.title}</Text>
        <Text style={styles.metadata}>
          {noticePriorities[notice.priority]}
          {admin ? ` · ${notice.status[0].toUpperCase()}${notice.status.slice(1)}` : read === undefined ? '' : read ? ' · Read' : ' · Unread'}
        </Text>
        {notice.publishedAt && <Text style={styles.metadata}>Published {publicationTime.format(notice.publishedAt.toDate())}</Text>}
        <Button title={expanded ? 'Close details' : 'View details'} disabled={!!editedNotice || busy}
          onPress={() => setOpen(expanded ? undefined : notice.id)} />
        {expanded && <>
          <Text style={styles.body}>{notice.message}</Text>
          {editedNotice?.id === notice.id && editor(notice.id)}
          {!admin && read === false && <Button title="Mark as read" disabled={busy}
            onPress={() => void act(() => markNoticeRead(profile, notice.id), 'Notice marked as read.', notice.id)} />}
          {admin && notice.status !== 'archived' && <>
            {editedNotice?.id !== notice.id && <Button title="Edit notice" disabled={busy} onPress={() => edit(notice)} />}
            {notice.status === 'draft' && <Button title="Publish notice" disabled={busy || editing === notice.id}
              onPress={() => void act(() => changeNoticeStatus(profile, notice.id, 'published'), 'Notice published.', notice.id)} />}
            <Button title="Archive notice" disabled={busy} onPress={() => archive(notice)} />
          </>}
          {status(notice.id)}
        </>}
      </View>;
    })}
  </>;
}

const styles = StyleSheet.create({
  panel: { padding: 16, backgroundColor: '#fff', borderRadius: 16, marginBottom: 14, gap: 8 },
  heading: { color: '#0e1932', fontSize: 17, fontWeight: '800' },
  input: { borderWidth: 1, borderColor: '#d5dfec', borderRadius: 8, padding: 10, color: '#1b2b41' },
  message: { minHeight: 96, textAlignVertical: 'top' },
  priorities: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  chip: { borderWidth: 1, borderColor: '#d5dfec', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
  selectedChip: { backgroundColor: '#ecf3ff', borderColor: '#2463de' },
  chipText: { color: '#2256b6', fontWeight: '700' },
  metadata: { color: '#5d6e86' },
  body: { color: '#27364b', fontSize: 14, lineHeight: 22 },
  feedback: { color: '#27364b', marginBottom: 12 },
});
