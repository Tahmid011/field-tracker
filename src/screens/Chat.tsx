import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  changeGroupMember, chatRoomKey, loadCoworkers, openPrivateChat, unreadMessages, watchChatReceipts,
  watchGroups, watchMessages, watchPrivateChats,
} from '../services/chat';
import type { Profile } from '../types/account';
import type { ChatGroup, ChatMessage, ChatReceipt, ChatRoom, Coworker, PrivateChat } from '../types/chat';
import ChatConversation from './ChatConversation';
import ChatGroupSettings, { searchCoworkers } from './ChatGroupSettings';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

import { Action, Badge, Field, FilterChip } from '../ui/controls';
import { type } from '../ui/theme';
import { Avatar, Contact, Tool } from './ChatControls';

type Route = { kind: 'group' | 'private'; id: string; settings?: boolean } | { kind: 'create' };

function RoomCard({ profile, room, name, unread, onOpen, onSettings }: {
  profile: Profile;
  room: ChatRoom;
  name: string;
  unread: number;
  onOpen: () => void;
  onSettings: () => void;
}) {
  const member = room.kind === 'private' || room.memberUids.includes(profile.uid);
  const roomId = room.id;
  const kind = room.kind;
  const [preview, setPreview] = useState<ChatMessage | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!member) return;
    setFailed(false);
    return watchMessages(profile, room, 1, (messages, current) => {
      if (current) setPreview(messages[0] ?? null);
    }, () => { setPreview(undefined); setFailed(true); });
  }, [profile, roomId, kind, member]);
  const count = member ? unread : 0;
  const summary = !member ? (room.kind === 'group' && room.archivedAt ? 'View group settings' : 'Open group to join')
    : !preview ? (failed ? 'Preview unavailable' : preview === null ? 'No messages yet' : 'Loading preview…')
    : preview.removedAt ? 'Message removed'
    : `${preview.senderUid === profile.uid ? 'You' : preview.senderName}: ${preview.text || (preview.attachment?.kind === 'photo' ? 'Photo' : 'Voice message')}`;
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${name}, ${count} unread. ${summary}`} onPress={onOpen}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.7 }]}>
      <Avatar name={name} group={kind === 'group'} />
      <View style={styles.grow}>
        <View style={styles.rowBetween}>
          <Text style={styles.title} numberOfLines={2}>{name}</Text>
          {!!count && <Text style={styles.badge}>{count > 99 ? '99+' : count}</Text>}
        </View>
        <Text style={count ? type.label : styles.muted} numberOfLines={2}>{summary}</Text>
        {member && preview && <Text style={styles.muted}>{chatTime.format(preview.createdAt.toDate())}</Text>}
      </View>
    </Pressable>
    {room.kind === 'group' && <View style={styles.row}>
      <Badge neutral label={`${room.memberUids.length} members`} />
      {!!room.archivedAt && <Badge label="Archived" />}
      {profile.role === 'admin' && <Tool title="Group settings" icon="edit" onPress={onSettings} />}
    </View>}
  </View>;
}

export default function Chat({ profile, initialRoom, keyboardOpen }: {
  profile: Profile; initialRoom?: { kind: 'group' | 'private'; id: string }; keyboardOpen: boolean;
}) {
  const [groups, setGroups] = useState<ChatGroup[] | null>(null);
  const [privateChats, setPrivateChats] = useState<PrivateChat[] | null>(null);
  const [receipts, setReceipts] = useState<Record<string, ChatReceipt>>({});
  const [coworkers, setCoworkers] = useState<Coworker[] | null>(null);
  const [listError, setListError] = useState(false);
  const [directoryError, setDirectoryError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [route, setRoute] = useState<Route | null>(initialRoom ?? null);
  const [section, setSection] = useState(initialRoom?.kind ?? (profile.role === 'admin' ? 'group' : 'private'));
  const [directory, setDirectory] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [feedback, setFeedback] = useState('');
  const guard = useRef(false);
  const admin = profile.role === 'admin';

  useEffect(() => {
    setListError(false);
    const stopGroups = watchGroups(profile, setGroups, () => { setGroups(null); setListError(true); });
    const stopPrivate = admin ? undefined : watchPrivateChats(profile, setPrivateChats, () => { setPrivateChats(null); setListError(true); });
    const stopReceipts = watchChatReceipts(profile, setReceipts, () => { setReceipts({}); setListError(true); });
    return () => { stopGroups(); stopPrivate?.(); stopReceipts(); };
  }, [profile, admin, revision]);

  useEffect(() => {
    let active = true;
    setDirectoryError(false);
    loadCoworkers(profile).then(records => {
      if (active) setCoworkers(records);
    }, () => { if (active) setDirectoryError(true); });
    return () => { active = false; };
  }, [profile, directoryRevision]);

  async function run(label: string, task: () => Promise<void>) {
    if (guard.current) return;
    guard.current = true;
    setAction(label);
    setFeedback('');
    try { await task(); }
    catch (failure) { setFeedback(chatError(failure)); }
    finally { setAction(''); guard.current = false; }
  }

  function roomName(room: ChatRoom) {
    if (room.kind === 'group') return room.name;
    const peer = coworkers?.find(person => room.participants.includes(person.uid) && person.uid !== profile.uid);
    return peer?.displayName ?? 'Coworker';
  }

  if (route?.kind === 'create') {
    return <ChatGroupSettings profile={profile} coworkers={coworkers} onBack={() => setRoute(null)}
      onCreated={id => setRoute({ kind: 'group', id, settings: true })} />;
  }

  const selected = route?.kind === 'group' ? groups?.find(room => room.id === route.id)
    : route?.kind === 'private' ? privateChats?.find(room => room.id === route.id) : undefined;

  if (route && !selected) return <View style={[styles.screen, styles.content]}>
    <Action secondary label="Back to chats" onPress={() => setRoute(null)} />
    <Text style={styles.text}>Waiting for the conversation to appear. It may no longer be available to your account.</Text>
    <Action label="Refresh chats" onPress={() => setRevision(value => value + 1)} />
  </View>;

  if (selected) {
    if (selected.kind === 'group' && route?.settings) return <ChatGroupSettings key={selected.id}
      profile={profile} group={selected} coworkers={coworkers} onCreated={() => {}}
      onBack={() => setRoute(selected.memberUids.includes(profile.uid) ? { kind: 'group', id: selected.id } : null)} />;
    if (selected.kind === 'group' && !selected.memberUids.includes(profile.uid)) return <View style={[styles.screen, styles.content]}>
      <Action secondary label="Back to chats" onPress={() => setRoute(null)} disabled={!!action} />
      <Text style={styles.heading}>{selected.name}</Text>
      <Text style={styles.text}>{selected.description}</Text>
      {admin && !selected.archivedAt && <Action label="Join group as Company Admin" disabled={!!action}
        onPress={() => void run('Joining group…', () => changeGroupMember(profile, selected.id, profile.uid, null, 'companyAdmin'))} />}
      {admin && <Action label="Group settings" disabled={!!action} onPress={() => setRoute({ kind: 'group', id: selected.id, settings: true })} />}
      {!!(action || feedback) && <Text accessibilityLiveRegion="polite" style={styles.text}>{action || feedback}</Text>}
    </View>;
    return <ChatConversation key={chatRoomKey(selected)} profile={profile} room={selected} name={roomName(selected)} keyboardOpen={keyboardOpen}
      receipt={receipts[chatRoomKey(selected)]} onBack={() => setRoute(null)}
      onMembers={() => setRoute({ kind: 'group', id: selected.id, settings: true })} />;
  }

  const rooms = section === 'private' ? privateChats : groups;
  const sorted = rooms ? [...rooms].sort((left, right) => right.createdAt.toMillis() - left.createdAt.toMillis()) : null;
  const term = query.trim().toLocaleLowerCase();
  const matches = sorted?.filter(room => roomName(room).toLocaleLowerCase().includes(term));
  const candidates = searchCoworkers(coworkers ?? [], search).filter(person => person.uid !== profile.uid);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <View style={styles.rowBetween}>
      <Text accessibilityRole="header" style={styles.heading}>Chat</Text>
      {section === 'private' && <Tool filled icon={directory ? undefined : 'plus'} title={directory ? 'Close search' : 'New chat'}
        onPress={() => setDirectory(value => !value)} disabled={!!action} />}
      {admin && <Tool filled icon="plus" title="Create group" onPress={() => setRoute({ kind: 'create' })} />}
    </View>
    {!admin && <View style={styles.row}>
      {(['private', 'group'] as const).map(item => <FilterChip key={item} label={item === 'private' ? 'Private chats' : 'Group chats'}
        selected={section === item} onPress={() => { setSection(item); setDirectory(false); setQuery(''); }} />)}
    </View>}
    {directory && <View style={styles.card}>
      <Field label="Search coworkers" icon="search" placeholder="Name or employee ID" value={search} onChangeText={setSearch} />
      {!directoryError && !coworkers && <Text style={styles.muted}>Loading employee directory…</Text>}
      {!directoryError && !!coworkers && !candidates.length && <Text style={styles.muted}>No matching coworkers.</Text>}
      {candidates.map(person => <Contact key={person.uid} person={person} disabled={!!action}
        onPress={() => void run('Opening private chat…', async () => {
          const { id } = await openPrivateChat(profile, person.uid);
          setDirectory(false);
          setRoute({ kind: 'private', id });
        })} />)}
    </View>}
    {directoryError && <View style={styles.card}>
      <Text style={styles.error}>The employee directory could not load.</Text>
      <Action label="Retry employee directory" onPress={() => setDirectoryRevision(value => value + 1)} />
    </View>}
    {!!(action || feedback) && <Text style={styles.text} accessibilityLiveRegion="polite">{action || feedback}</Text>}
    {listError && <View style={styles.card}>
      <Text style={styles.error}>Some chat information could not load.</Text>
      <Action label="Retry chat list" onPress={() => setRevision(value => value + 1)} />
    </View>}
    {!!sorted?.length && !directory && <Field label={section === 'private' ? 'Search private chats' : 'Search groups'}
      icon="search" placeholder={section === 'private' ? 'Coworker name' : 'Group name'} value={query} onChangeText={setQuery} />}
    {!!sorted?.length && !matches?.length && !directory && <Text style={styles.muted}>No conversations match your search.</Text>}
    {!listError && !sorted && <Text style={styles.muted}>Loading chats…</Text>}
    {sorted?.length === 0 && <Text style={styles.muted}>{section === 'private' ? 'No private chats yet.' : 'No groups yet.'}</Text>}
    {(directory ? sorted : matches)?.map(room => <RoomCard key={chatRoomKey(room)} room={room} profile={profile} name={roomName(room)}
      unread={unreadMessages(receipts[chatRoomKey(room)])} onOpen={() => setRoute({ kind: room.kind, id: room.id })}
      onSettings={() => setRoute({ kind: 'group', id: room.id, settings: true })} />)}
  </ScrollView>;
}
