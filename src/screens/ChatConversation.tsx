import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  chatLimits, chatPageSize, confirmPrivateReads, discardPendingMessage, loadPendingMessage, markChatRead, queueChatMessage,
  removeGroupMessage, sendChatMessage, unreadMessages, watchMessages, watchPrivateReadPositions,
} from '../services/chat';
import { pickChatPhoto, removeLocalChatFile } from '../services/chatMedia';
import type { Profile } from '../types/account';
import type { ChatMessage, ChatReceipt, ChatRoom, LocalChatAttachment, PendingChatMessage } from '../types/chat';
import ChatAttachment, { AttachmentPreview } from './ChatAttachment';
import { VoiceRecorder, voiceAvailable } from './ChatVoice';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

import { colors, radius, space, type } from '../ui/theme';
import { Icon } from '../ui/controls';
import { Avatar, Progress, Tool } from './ChatControls';

export default function ChatConversation({ profile, room, name, receipt, keyboardOpen, onBack, onMembers }: {
  profile: Profile;
  room: ChatRoom;
  name: string;
  receipt?: ChatReceipt;
  keyboardOpen: boolean;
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
  const [attachment, setAttachment] = useState<LocalChatAttachment | null>(null);
  const attachmentRef = useRef<LocalChatAttachment | null>(null);
  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [operation, setOperation] = useState<'send' | 'other' | null>(null);
  const busy = operation !== null;
  const [feedback, setFeedback] = useState('');
  const [readPositions, setReadPositions] = useState<Record<string, number>>({});
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [atNewest, setAtNewest] = useState(true);
  const timeline = useRef<FlatList<ChatMessage>>(null);
  const attemptedRead = useRef(0);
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

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') attemptedRead.current = 0;
      setForeground(state === 'active');
    });
    return () => {
      subscription.remove();
      if (attachmentRef.current) removeLocalChatFile(attachmentRef.current.uri);
    };
  }, []);

  useEffect(() => {
    if (room.kind === 'private') return watchPrivateReadPositions(profile, room, setReadPositions);
  }, [profile, roomId, kind]);

  const canMarkRead = current && !!receipt && (records?.[0]?.sequence ?? 0) >= receipt.lastReceivedSequence;
  const ownRead = readPositions[profile.uid] ?? 0;
  const peer = room.kind === 'private' ? room.participants.find(uid => uid !== profile.uid) : undefined;
  const peerRead = peer ? readPositions[peer] ?? 0 : 0;
  useEffect(() => {
    if (room.kind !== 'private' || !canMarkRead || !foreground || !atNewest || !receipt ||
        ownRead >= receipt.lastReceivedSequence || attemptedRead.current === receipt.lastReceivedSequence) return;
    attemptedRead.current = receipt.lastReceivedSequence;
    void confirmPrivateReads(profile, room, receipt).catch(() => {});
  }, [profile, roomId, kind, canMarkRead, foreground, atNewest, receipt, ownRead]);

  async function perform(task: () => Promise<void>, action: 'send' | 'other' = 'other') {
    if (guard.current) return;
    guard.current = true;
    setOperation(action);
    setFeedback('');
    try { await task(); }
    catch (failure) { setFeedback(chatError(failure)); }
    finally { setOperation(null); guard.current = false; }
  }

  function send() {
    void perform(async () => {
      setProgress(0);
      const message = pending ?? await queueChatMessage(profile, room, draft, attachment ?? undefined);
      setPending(message);
      if (!pending) {
        // Keep the native editor focused. Preserve any typing during the local save.
        setDraft(value => value.startsWith(draft) ? value.slice(draft.length) : value);
        selectAttachment(null);
      }
      await sendChatMessage(profile, room, message, setProgress);
      setPending(null);
      timeline.current?.scrollToOffset({ offset: 0, animated: false });
    }, 'send');
  }

  function selectAttachment(next: LocalChatAttachment | null) {
    if (attachmentRef.current) removeLocalChatFile(attachmentRef.current.uri);
    attachmentRef.current = next;
    setAttachment(next);
  }

  function choosePhoto() {
    function pick(camera: boolean, crop = false) {
      void perform(async () => {
        const selected = await pickChatPhoto(camera, crop);
        if (selected) selectAttachment(selected);
      });
    }
    Alert.alert('Attach a photo', undefined, [
      { text: 'Crop from gallery', onPress: () => pick(false, true) },
      { text: 'Camera', onPress: () => pick(true) },
      { text: 'Gallery', onPress: () => pick(false) },
    ], { cancelable: true });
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
  return <View style={styles.screen}>
    <View style={[local.header, keyboardOpen && local.compact]}>
      <View style={styles.line}>
        <Tool title="Back" onPress={onBack} />
        <Avatar name={name} group={kind === 'group'} />
        <View style={styles.grow}>
          <Text accessibilityRole="header" style={styles.title} numberOfLines={keyboardOpen ? 1 : 2}>{name}</Text>
          <Text style={styles.muted}>{room.kind === 'group' ? `${room.memberUids.length} members` : 'Private chat'}</Text>
        </View>
        {room.kind === 'group' && <Tool title="Members & settings" icon="team" compact onPress={onMembers} />}
      </View>
      {!keyboardOpen && room.kind === 'group' && !!room.description && <Text style={styles.muted} numberOfLines={2}>{room.description}</Text>}
      {!!unread && <View style={styles.row}>
        <Text style={styles.badge}>{unread} unread</Text>
        <Tool title="Mark as read" disabled={!canMarkRead || busy}
          onPress={() => void perform(async () => {
            if (room.kind === 'private') await confirmPrivateReads(profile, room, receipt!);
            else await markChatRead(profile, room, receipt!.received);
          })} />
      </View>}
    </View>
    {listError ? <View style={styles.content}>
      <Text style={styles.error}>Messages could not load.</Text>
      <Tool title="Retry messages" onPress={() => setRetry(value => value + 1)} />
    </View> : <>
      {!current && <Text style={[styles.muted, local.connection]}>{records ? 'Reconnecting to chat…' : 'Loading messages…'}</Text>}
      <FlatList ref={timeline} style={local.timeline} inverted data={records ?? []} keyExtractor={message => message.id}
        keyboardShouldPersistTaps="handled" contentContainerStyle={local.messageList} initialNumToRender={5} windowSize={5}
        onLayout={() => { if (atNewest) timeline.current?.scrollToOffset({ offset: 0, animated: false }); }}
        onScroll={event => setAtNewest(event.nativeEvent.contentOffset.y < 32)} scrollEventThrottle={100}
        ListEmptyComponent={current ? <Text style={[styles.muted, local.empty]}>No messages yet.</Text> : undefined}
        ListFooterComponent={records?.length === count ? <Tool title="Load older messages" disabled={!current}
          onPress={() => setCount(previous => previous + chatPageSize)} /> : undefined}
        renderItem={({ item }) => <View style={[local.bubble, item.senderUid === profile.uid ? local.mine : local.theirs]}>
          {kind === 'group' && item.senderUid !== profile.uid && <Text style={type.link}>{item.senderName}</Text>}
          {!!(item.removedAt || item.text) && <Text style={item.removedAt ? local.removed : local.message}>
            {item.removedAt ? 'Message removed' : item.text}
          </Text>}
          {!item.removedAt && item.attachment && <ChatAttachment profile={profile} room={room} message={item} />}
          <View style={local.meta}>
            <Text style={local.time}>{chatTime.format(item.createdAt.toDate())}</Text>
            {room.kind === 'private' && item.senderUid === profile.uid &&
              <View style={local.receipt}>
                <Icon name="check" size={14} color={peerRead >= item.sequence ? colors.green : colors.muted} />
                <Text style={[local.time, peerRead >= item.sequence && local.read]}>{peerRead >= item.sequence ? 'Read' : 'Sent'}</Text>
              </View>}
          </View>
          {moderator && !item.removedAt && <Tool danger title="Remove message" disabled={busy} onPress={() => moderate(item)} />}
        </View>}
      />
    </>}
    <View style={[local.composer, keyboardOpen && local.compact]}>
      {archived && <Text style={styles.muted}>This group is archived.</Text>}
      {!!feedback && <Text style={styles.error} accessibilityLiveRegion="polite">{feedback}</Text>}
      {!outboxLoaded && !feedback && <Text style={styles.muted}>Restoring saved message…</Text>}
      {pending && operation !== 'send' ? <>
        {!!pending.text && <Text style={styles.text} numberOfLines={3}>{pending.text}</Text>}
        {pending.attachment?.kind === 'photo' && <>
          <AttachmentPreview attachment={pending.attachment} />
          {pending.attachment.uri.endsWith('.img') && <Text style={styles.error}>Photo could not be optimized. Reopen chat or discard this retry and choose a closer crop.</Text>}
        </>}
        {pending.attachment?.kind === 'voice' && <Text style={styles.text}>Voice message attached</Text>}
        <Text accessibilityLiveRegion="polite" style={styles.muted}>Confirmation pending. Retry this message when connected.</Text>
        <View style={styles.row}>
          <Tool filled title="Retry send" disabled={busy || archived || listError || !current} onPress={send} />
          <Tool danger title="Discard retry" disabled={busy} onPress={() => discard(pending)} />
        </View>
      </> : !archived && !listError && (recording ? <VoiceRecorder onClose={() => setRecording(false)} onReady={file => {
        selectAttachment(file);
        setRecording(false);
      }} /> : <>
        {pending && <>
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {pending.attachment && progress < 1 ? `Uploading… ${Math.floor(progress * 100)}%` : 'Confirming message…'}
          </Text>
          {!!pending.attachment && <Progress label="Upload progress" value={progress} />}
        </>}
        {attachment && <View style={styles.row}>
          <AttachmentPreview key={attachment.uri} attachment={attachment} />
          <Tool danger title="Remove attachment" disabled={busy} onPress={() => selectAttachment(null)} />
        </View>}
        <View style={local.composeRow}>
          <Tool compact icon="photo" title="Photo" disabled={busy || !outboxLoaded} onPress={choosePhoto} />
          <Tool title="Voice" disabled={busy || !outboxLoaded} onPress={() => {
            if (voiceAvailable) { setFeedback(''); setRecording(true); }
            else setFeedback('Voice messages need a development build with Expo Audio.');
          }} />
          <TextInput accessibilityLabel="Message" placeholder="Message" placeholderTextColor={colors.muted} selectionColor={colors.primary} multiline
            value={draft} maxLength={chatLimits.message} onChangeText={setDraft}
            style={[styles.input, local.entry]} editable={outboxLoaded} submitBehavior="newline" scrollEnabled />
          <Tool compact filled icon="arrow" title={busy ? 'Sending…' : 'Send'} disabled={busy || !outboxLoaded || (!attachment && !draft.trim())} onPress={send} />
        </View>
      </>)}
    </View>
  </View>;
}

const local = StyleSheet.create({
  header: { padding: space.md, gap: space.sm, backgroundColor: colors.card, borderBottomWidth: 1, borderColor: colors.border },
  timeline: { flex: 1 },
  messageList: { padding: space.md, gap: space.sm },
  connection: { paddingHorizontal: space.lg, paddingTop: space.sm },
  empty: { padding: space.md, textAlign: 'center' },
  bubble: { gap: space.xs, borderRadius: radius.lg, padding: space.md, maxWidth: '90%', borderWidth: 1 },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.tint, borderBottomRightRadius: space.xs, borderColor: '#FED7AA' },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.card, borderBottomLeftRadius: space.xs, borderColor: colors.border },
  message: { ...type.body, fontSize: 16, lineHeight: 23, color: colors.text },
  removed: { ...type.caption, fontStyle: 'italic' },
  meta: { ...styles.row, justifyContent: 'flex-end', marginTop: space.xs },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  time: { ...type.caption, fontSize: 12 },
  read: { color: colors.green, fontWeight: '700' },
  composer: { padding: space.md, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.card, gap: space.sm },
  compact: { paddingVertical: space.xs, gap: space.xs },
  composeRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.xs },
  entry: { flex: 1, maxHeight: 100 },
});
