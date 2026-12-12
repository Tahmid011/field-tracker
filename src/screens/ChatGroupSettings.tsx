import React, { useRef, useState } from 'react';
import { Alert, Button, ScrollView, Text, TextInput, View } from 'react-native';
import { archiveGroup, changeGroupMember, chatLimits, saveGroup } from '../services/chat';
import type { Profile } from '../types/account';
import type { ChatGroup, Coworker, GroupRole } from '../types/chat';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

const labels: Record<GroupRole, string> = { companyAdmin: 'Company Admin', groupAdmin: 'Group Admin', member: 'Member' };

export function searchCoworkers(coworkers: Coworker[], value: string) {
  const search = value.trim().toLocaleLowerCase();
  return coworkers.filter(person => person.displayName.toLocaleLowerCase().includes(search) ||
    person.employeeId?.toLocaleLowerCase().includes(search));
}

export default function ChatGroupSettings({ profile, group, coworkers, onBack, onCreated }: {
  profile: Profile;
  group?: ChatGroup;
  coworkers: Coworker[] | null;
  onBack: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const guard = useRef(false);
  const admin = profile.role === 'admin';
  const canManage = !group?.archivedAt && (admin || group?.roles[profile.uid] === 'groupAdmin');
  const eligible = searchCoworkers(coworkers ?? [], search).filter(person => !group?.memberUids.includes(person.uid));

  async function apply(task: () => Promise<void>, message = 'Group updated.') {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setFeedback('');
    try { await task(); setFeedback(message); }
    catch (error) { setFeedback(chatError(error)); }
    finally { guard.current = false; setBusy(false); }
  }

  function memberName(uid: string, role: GroupRole) {
    if (uid === profile.uid) return profile.displayName;
    return coworkers?.find(person => person.uid === uid)?.displayName ??
      (role === 'companyAdmin' ? 'Company Admin' : 'Employee');
  }

  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Button title="Back" onPress={onBack} disabled={busy} />
    <Text style={styles.heading}>{group ? group.name : 'Create group'}</Text>
    {group && <Text style={styles.muted}>
      {group.archivedAt ? `Archived ${chatTime.format(group.archivedAt.toDate())}` : `Created ${chatTime.format(group.createdAt.toDate())}`}
    </Text>}
    {canManage && <View style={styles.card}>
      <Text style={styles.title}>Group settings</Text>
      <Text>Group name</Text>
      <TextInput accessibilityLabel="Group name" value={name} onChangeText={setName} maxLength={chatLimits.name} style={styles.input} editable={!busy} />
      <Text>Description</Text>
      <TextInput accessibilityLabel="Group description" value={description} onChangeText={setDescription} multiline
        maxLength={chatLimits.description} style={styles.input} editable={!busy} />
      <Button title={group ? 'Save group settings' : 'Create group'} disabled={busy} onPress={() => void apply(async () => {
        const id = await saveGroup(profile, { name, description }, group?.id);
        if (!group) onCreated(id);
      })} />
    </View>}
    {!!(busy || feedback) && <Text style={styles.text} accessibilityLiveRegion="polite">{busy ? 'Updating group…' : feedback}</Text>}
    {group && <>
      <View style={styles.card}>
        <Text style={styles.title}>Members ({group.memberUids.length})</Text>
        {!!group.description && !canManage && <Text style={styles.text}>{group.description}</Text>}
        {group.memberUids.map(uid => {
          const role = group.roles[uid];
          const person = coworkers?.find(entry => entry.uid === uid);
          return <View key={uid} style={styles.divider}>
            <Text style={styles.title}>{memberName(uid, role)}{person?.employeeId ? ` · ${person.employeeId}` : ''}</Text>
            <Text style={styles.muted}>{labels[role]}{uid === group.ownerUid ? ' · Owner' : ''}</Text>
            {canManage && role === 'member' && <View style={styles.row}>
              <Button title="Remove member" disabled={busy} onPress={() => Alert.alert('Remove this member?',
                'They will lose access to this group chat.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => void apply(() => changeGroupMember(profile, group.id, uid, 'member', null)) },
                ])} />
              {admin && person && <Button title="Make Group Admin" disabled={busy}
                onPress={() => void apply(() => changeGroupMember(profile, group.id, uid, 'member', 'groupAdmin'))} />}
            </View>}
            {canManage && admin && role === 'groupAdmin' && <Button title="Make regular member" disabled={busy}
              onPress={() => void apply(() => changeGroupMember(profile, group.id, uid, 'groupAdmin', 'member'))} />}
          </View>;
        })}
      </View>
      {canManage && <View style={styles.card}>
        <Text style={styles.title}>Add members</Text>
        <TextInput accessibilityLabel="Search employees to add" placeholder="Name or employee ID" placeholderTextColor="#526480"
          value={search} onChangeText={setSearch} style={styles.input} />
        {!coworkers ? <Text style={styles.muted}>Employee directory unavailable.</Text>
          : group.memberUids.length >= chatLimits.groupMembers ? <Text style={styles.muted}>This group has reached its 40-member limit.</Text>
          : !eligible.length ? <Text style={styles.muted}>No matching employees to add.</Text>
          : eligible.map(person => <Button key={person.uid} disabled={busy}
            title={`Add ${person.displayName}${person.employeeId ? ` · ${person.employeeId}` : ''}`}
            onPress={() => void apply(() => changeGroupMember(profile, group.id, person.uid, null, 'member'))} />)}
      </View>}
      {admin && !group.archivedAt && <Button title="Archive group" disabled={busy} onPress={() => Alert.alert(
        'Archive this group?', 'Members can still read the history. Sending and management actions will close.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Archive', style: 'destructive', onPress: () => void apply(() => archiveGroup(profile, group.id), 'Group archived.') },
        ],
      )} />}
    </>}
  </ScrollView>;
}
