import React, { useEffect, useRef, useState } from 'react';
import { Button, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import {
  changeGroupMember, chatRoomKey, loadCoworkers, openPrivateChat, unreadMessages, watchChatReceipts,
  watchGroups, watchMessages, watchPrivateChats,
} from '../services/chat';
import type { Profile } from '../types/account';
import type { ChatGroup, ChatMessage, ChatReceipt, ChatRoom, Coworker, PrivateChat } from '../types/chat';
import ChatConversation from './ChatConversation';
import ChatGroupSettings, { searchCoworkers } from './ChatGroupSettings';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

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
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${name}`} onPress={onOpen}>
      <View style={styles.rowBetween}>
        <Text style={styles.title}>{name}</Text>
        {member && !!unread && <Text style={styles.badge}>{unread} unread</Text>}
      </View>
      {room.kind === 'group' && <Text style={styles.muted}>{room.memberUids.length} members{room.archivedAt ? ' · Archived' : ''}</Text>}
      {member && (preview ? <>
        <Text style={styles.text} numberOfLines={1}>{preview.removedAt ? 'Message removed' :
          `${preview.senderUid === profile.uid ? 'You' : preview.senderName}: ${preview.text || (preview.attachment?.kind === 'photo' ? 'Photo' : 'Voice message')}`}</Text>
        <Text style={styles.muted}>{chatTime.format(preview.createdAt.toDate())}</Text>
      </> : <Text style={styles.muted}>{failed ? 'Preview unavailable' : preview === null ? 'No messages yet' : 'Loading preview…'}</Text>)}
      {!member && <Text style={styles.muted}>{room.kind === 'group' && room.archivedAt ? 'View group settings' : 'Open group to join'}</Text>}
    </Pressable>
    {room.kind === 'group' && profile.role === 'admin' && <Button title="Group settings" onPress={onSettings} />}
  </View>;
}

export default function Chat({ profile, initialRoom }: { profile: Profile; initialRoom?: { kind: 'group' | 'private'; id: string } }) {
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
    <Button title="Back to chats" onPress={() => setRoute(null)} />
    <Text style={styles.text}>Waiting for the conversation to appear. It may no longer be available to your account.</Text>
    <Button title="Refresh chats" onPress={() => setRevision(value => value + 1)} />
  </View>;

  if (selected) {
    if (selected.kind === 'group' && route?.settings) return <ChatGroupSettings key={selected.id}
      profile={profile} group={selected} coworkers={coworkers} onCreated={() => {}}
      onBack={() => setRoute(selected.memberUids.includes(profile.uid) ? { kind: 'group', id: selected.id } : null)} />;
    if (selected.kind === 'group' && !selected.memberUids.includes(profile.uid)) return <View style={[styles.screen, styles.content]}>
      <Button title="Back to chats" onPress={() => setRoute(null)} disabled={!!action} />
      <Text style={styles.heading}>{selected.name}</Text>
      <Text style={styles.text}>{selected.description}</Text>
      {admin && !selected.archivedAt && <Button title="Join group as Company Admin" disabled={!!action}
        onPress={() => void run('Joining group…', () => changeGroupMember(profile, selected.id, profile.uid, null, 'companyAdmin'))} />}
      {admin && <Button title="Group settings" disabled={!!action} onPress={() => setRoute({ kind: 'group', id: selected.id, settings: true })} />}
      {!!(action || feedback) && <Text accessibilityLiveRegion="polite" style={styles.text}>{action || feedback}</Text>}
    </View>;
    return <ChatConversation key={chatRoomKey(selected)} profile={profile} room={selected} name={roomName(selected)}
      receipt={receipts[chatRoomKey(selected)]} onBack={() => setRoute(null)}
      onMembers={() => setRoute({ kind: 'group', id: selected.id, settings: true })} />;
  }

  const rooms = section === 'private' ? privateChats : groups;
  const sorted = rooms ? [...rooms].sort((left, right) => right.createdAt.toMillis() - left.createdAt.toMillis()) : null;
  const candidates = searchCoworkers(coworkers ?? [], search).filter(person => person.uid !== profile.uid);
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={styles.heading}>Chat</Text>
    {!admin && <View style={styles.row}>
      <Button title="Private chats" disabled={section === 'private'} onPress={() => { setSection('private'); setDirectory(false); }} />
      <Button title="Group chats" disabled={section === 'group'} onPress={() => { setSection('group'); setDirectory(false); }} />
    </View>}
    {section === 'private' && <Button title={directory ? 'Close coworker search' : 'New private conversation'}
      onPress={() => setDirectory(value => !value)} disabled={!!action} />}
    {admin && <Button title="Create group" onPress={() => setRoute({ kind: 'create' })} />}
    {directory && <View style={styles.card}>
      <Text style={styles.title}>Search coworkers</Text>
      <TextInput accessibilityLabel="Search coworkers" placeholder="Name or employee ID" placeholderTextColor="#526480"
        value={search} onChangeText={setSearch} style={styles.input} />
      {!directoryError && !coworkers && <Text style={styles.muted}>Loading employee directory…</Text>}
      {!directoryError && !!coworkers && !candidates.length && <Text style={styles.muted}>No matching coworkers.</Text>}
      {candidates.map(person => <Button key={person.uid} disabled={!!action}
        title={`${person.displayName}${person.employeeId ? ` · ${person.employeeId}` : ''}`}
        onPress={() => void run('Opening private chat…', async () => {
          const { id } = await openPrivateChat(profile, person.uid);
          setDirectory(false);
          setRoute({ kind: 'private', id });
        })} />)}
    </View>}
    {directoryError && <View style={styles.card}>
      <Text style={styles.error}>The employee directory could not load.</Text>
      <Button title="Retry employee directory" onPress={() => setDirectoryRevision(value => value + 1)} />
    </View>}
    {!!(action || feedback) && <Text style={styles.text} accessibilityLiveRegion="polite">{action || feedback}</Text>}
    {listError && <View style={styles.card}>
      <Text style={styles.error}>Some chat information could not load.</Text>
      <Button title="Retry chat list" onPress={() => setRevision(value => value + 1)} />
    </View>}
    {!listError && !sorted && <Text style={styles.muted}>Loading chats…</Text>}
    {sorted?.length === 0 && <Text style={styles.muted}>{section === 'private' ? 'No private chats yet.' : 'No groups yet.'}</Text>}
    {sorted?.map(room => <RoomCard key={chatRoomKey(room)} room={room} profile={profile} name={roomName(room)}
      unread={unreadMessages(receipts[chatRoomKey(room)])} onOpen={() => setRoute({ kind: room.kind, id: room.id })}
      onSettings={() => setRoute({ kind: 'group', id: room.id, settings: true })} />)}
  </ScrollView>;
}
