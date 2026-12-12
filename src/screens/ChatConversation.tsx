import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  chatLimits, chatPageSize, discardPendingMessage, loadPendingMessage, markChatRead, queueChatMessage,
  removeGroupMessage, sendChatMessage, unreadMessages, watchMessages,
} from '../services/chat';
import type { Profile } from '../types/account';
import type { ChatMessage, ChatReceipt, ChatRoom, PendingChatMessage } from '../types/chat';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

export default function ChatConversation({ profile, room, name, receipt, onBack, onMembers }: {
  profile: Profile;
  room: ChatRoom;
  name: string;
  receipt?: ChatReceipt;
  onBack: () => void;
  onMembers: () => void;
}) {
  const [records, setRecords] = useState<ChatMessage[] | null>(null);
  const [current, setCurrent] = useState(false);
  const [count, setCount] = useState(chatPageSize);
  const [retry, setRetry] = useState(0);
  const [listError, setListError] = useState(false);
  const [outboxLoaded, setOutboxLoaded] = useState(false);
  const [pending, setPending] = useState<PendingChatMessage | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const guard = useRef(false);
  const roomId = room.id;
  const kind = room.kind;
  const archived = room.kind === 'group' && !!room.archivedAt;
  const moderator = room.kind === 'group' && !archived &&
    (profile.role === 'admin' || room.roles[profile.uid] === 'groupAdmin');

  useEffect(() => {
    setCurrent(false);
    setListError(false);
    return watchMessages(profile, room, count, (next, confirmed) => {
      if (confirmed) setRecords(next);
      setCurrent(confirmed);
    }, () => {
      setRecords(null);
      setCurrent(false);
      setListError(true);
    });
  }, [profile, roomId, kind, count, retry]);

  useEffect(() => {
    let active = true;
    loadPendingMessage(profile, room).then(saved => {
      if (!active) return;
      setPending(saved);
      setOutboxLoaded(true);
    }, () => { if (active) setFeedback('Could not restore the saved message. Reopen the conversation to try again.'); });
    return () => { active = false; };
  }, [profile, roomId, kind]);

  async function perform(operation: () => Promise<void>) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setFeedback('');
    try { await operation(); }
    catch (failure) { setFeedback(chatError(failure)); }
    finally { setBusy(false); guard.current = false; }
  }

  function send() {
    void perform(async () => {
      const message = pending ?? await queueChatMessage(profile, room, draft);
      setPending(message);
      setDraft('');
      await sendChatMessage(profile, room, message);
      setPending(null);
    });
  }

  function discard(message: PendingChatMessage) {
    Alert.alert('Discard retry?', 'This clears the retry from this device. A message the server already saved will stay in the conversation.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void perform(async () => {
        await discardPendingMessage(profile, room, message.id);
        setPending(null);
      }) },
    ]);
  }

  function moderate(message: ChatMessage) {
    if (room.kind !== 'group') return;
    Alert.alert('Remove this message?', 'The conversation will show that a message was removed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void perform(() => removeGroupMessage(profile, room, message.id)) },
    ]);
  }

  const unread = unreadMessages(receipt);
  const canMarkRead = current && !!receipt && (records?.[0]?.sequence ?? 0) >= receipt.lastReceivedSequence;
  return <View style={styles.screen}>
    <View style={local.header}>
      <View style={styles.rowBetween}>
        <Button title="Back" onPress={onBack} />
        {room.kind === 'group' && <Button title="Members & settings" onPress={onMembers} />}
      </View>
      <Text accessibilityRole="header" style={styles.heading}>{name}</Text>
      {room.kind === 'group' && !!room.description && <Text style={styles.muted} numberOfLines={2}>{room.description}</Text>}
      {!!unread && <View style={styles.row}>
        <Text style={styles.badge}>{unread} unread</Text>
        <Button title="Mark as read" disabled={!canMarkRead || busy}
          onPress={() => void perform(() => markChatRead(profile, room, receipt!.received))} />
      </View>}
    </View>
    {listError ? <View style={styles.content}>
      <Text style={styles.error}>Messages could not load.</Text>
      <Button title="Retry messages" onPress={() => setRetry(value => value + 1)} />
    </View> : <>
      {!current && <Text style={[styles.muted, local.connection]}>{records ? 'Reconnecting to chat…' : 'Loading messages…'}</Text>}
      <FlatList style={local.timeline} inverted data={records ?? []} keyExtractor={message => message.id}
        keyboardShouldPersistTaps="handled" contentContainerStyle={local.messageList}
        ListEmptyComponent={current ? <Text style={[styles.muted, local.empty]}>No messages yet.</Text> : undefined}
        ListFooterComponent={records?.length === count ? <Button title="Load older messages" disabled={!current}
          onPress={() => setCount(previous => previous + chatPageSize)} /> : undefined}
        renderItem={({ item }) => <View style={[local.bubble, item.senderUid === profile.uid ? local.mine : local.theirs]}>
          <Text style={styles.title}>{item.senderUid === profile.uid ? 'You' : item.senderName}</Text>
          <Text style={styles.text}>{item.removedAt ? 'Message removed' : item.text}</Text>
          <Text style={styles.muted}>{chatTime.format(item.createdAt.toDate())}</Text>
          {moderator && !item.removedAt && <Button title="Remove message" disabled={busy} onPress={() => moderate(item)} />}
        </View>}
      />
    </>}
    <View style={local.composer}>
      {archived && <Text style={styles.muted}>This group is archived.</Text>}
      {!!feedback && <Text style={styles.error} accessibilityLiveRegion="polite">{feedback}</Text>}
      {!outboxLoaded && !feedback && <Text style={styles.muted}>Restoring saved message…</Text>}
      {pending ? <>
        <Text style={styles.text}>{pending.text}</Text>
        <Text style={styles.muted}>{busy ? 'Sending…' : 'Confirmation pending. Retry this message when connected.'}</Text>
        <View style={styles.row}>
          <Button title="Retry send" disabled={busy || archived || listError} onPress={send} />
          <Button title="Discard retry" disabled={busy} onPress={() => discard(pending)} />
        </View>
      </> : !archived && !listError && <View style={styles.rowBetween}>
        <TextInput accessibilityLabel="Message" placeholder="Write a message" placeholderTextColor="#526480" multiline
          value={draft} maxLength={chatLimits.message} onChangeText={setDraft}
          style={[styles.input, local.entry]} editable={!busy && outboxLoaded} />
        <Button title={busy ? 'Sending…' : 'Send'} disabled={busy || !outboxLoaded || !draft.trim()} onPress={send} />
      </View>}
    </View>
  </View>;
}

const local = StyleSheet.create({
  header: { padding: 12, gap: 7, backgroundColor: '#fff' },
  timeline: { flex: 1 },
  messageList: { padding: 12, gap: 8 },
  connection: { paddingHorizontal: 14, paddingTop: 6 },
  empty: { padding: 10 },
  bubble: { gap: 4, borderRadius: 12, padding: 11, maxWidth: '90%', minWidth: 115 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#e2ecff' },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff' },
  composer: { padding: 12, borderTopWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#fff', gap: 7 },
  entry: { flex: 1, maxHeight: 100 },
});
