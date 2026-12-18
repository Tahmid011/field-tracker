import React, { useRef, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { archiveGroup, changeGroupMember, chatLimits, saveGroup } from '../services/chat';
import type { Profile } from '../types/account';
import type { ChatGroup, Coworker, GroupRole } from '../types/chat';
import { chatError, chatStyles as styles, chatTime } from './chatStyles';

import { Action, Badge, Field, Feedback } from '../ui/controls';
import { Avatar, Contact, Tool } from './ChatControls';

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

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <View style={styles.line}>
      <Tool title="Back" onPress={onBack} disabled={busy} />
      <Avatar name="" group />
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={styles.title}>{group ? group.name : 'Create group'}</Text>
        {group && <Text style={styles.muted}>
          {group.archivedAt ? `Archived ${chatTime.format(group.archivedAt.toDate())}` : `Created ${chatTime.format(group.createdAt.toDate())}`}
        </Text>}
      </View>
    </View>
    {canManage && <View style={styles.card}>
      <Text style={styles.title}>Group settings</Text>
      <Field label="Group name" icon="team" autoCapitalize="words" value={name} onChangeText={setName} maxLength={chatLimits.name} editable={!busy} />
      <Field label="Description" accessibilityLabel="Group description" autoCapitalize="sentences" value={description}
        onChangeText={setDescription} multiline maxLength={chatLimits.description} editable={!busy} />
      <Action label={group ? 'Save group settings' : 'Create group'} disabled={busy} onPress={() => void apply(async () => {
        const id = await saveGroup(profile, { name, description }, group?.id);
        if (!group) onCreated(id);
      })} />
    </View>}
    {busy ? <Feedback tone="loading">Updating group…</Feedback> : !!feedback &&
      <Feedback tone={feedback === 'Group updated.' || feedback === 'Group archived.' ? 'success' : 'error'}>{feedback}</Feedback>}
    {group && <>
      <View style={styles.card}>
        <Text style={styles.title}>Members ({group.memberUids.length})</Text>
        {!!group.description && !canManage && <Text style={styles.text}>{group.description}</Text>}
        {group.memberUids.map(uid => {
          const role = group.roles[uid];
          const person = coworkers?.find(entry => entry.uid === uid);
          return <View key={uid} style={styles.divider}>
            <View style={styles.line}>
              <Avatar name={memberName(uid, role)} />
              <View style={styles.grow}>
                <Text style={styles.title}>{memberName(uid, role)}{uid === profile.uid ? ' (you)' : ''}</Text>
                {!!person?.employeeId && <Text style={styles.muted}>{person.employeeId}</Text>}
                <View style={styles.row}>
                  <Badge neutral={role === 'member'} label={labels[role]} />
                  {uid === group.ownerUid && <Badge success label="Owner" />}
                </View>
              </View>
            </View>
            {canManage && role === 'member' && <View style={styles.row}>
              <Tool danger title="Remove member" disabled={busy} onPress={() => Alert.alert('Remove this member?',
                'They will lose access to this group chat.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => void apply(() => changeGroupMember(profile, group.id, uid, 'member', null)) },
                ])} />
              {admin && person && <Tool title="Make Group Admin" disabled={busy}
                onPress={() => void apply(() => changeGroupMember(profile, group.id, uid, 'member', 'groupAdmin'))} />}
            </View>}
            {canManage && admin && role === 'groupAdmin' && <Tool title="Make regular member" disabled={busy}
              onPress={() => void apply(() => changeGroupMember(profile, group.id, uid, 'groupAdmin', 'member'))} />}
          </View>;
        })}
      </View>
      {canManage && <View style={styles.card}>
        <Text style={styles.title}>Add members</Text>
        <Field label="Search employees to add" icon="search" placeholder="Name or employee ID"
          value={search} onChangeText={setSearch} />
        {!coworkers ? <Text style={styles.muted}>Employee directory unavailable.</Text>
          : group.memberUids.length >= chatLimits.groupMembers ? <Text style={styles.muted}>This group has reached its 40-member limit.</Text>
          : !eligible.length ? <Text style={styles.muted}>No matching employees to add.</Text>
          : eligible.map(person => <Contact key={person.uid} add person={person} disabled={busy}
            onPress={() => void apply(() => changeGroupMember(profile, group.id, person.uid, null, 'member'))} />)}
      </View>}
      {admin && !group.archivedAt && <Tool danger title="Archive group" disabled={busy} onPress={() => Alert.alert(
        'Archive this group?', 'Members can still read the history. Sending and management actions will close.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Archive', style: 'destructive', onPress: () => void apply(() => archiveGroup(profile, group.id), 'Group archived.') },
        ],
      )} />}
    </>}
  </ScrollView>;
}
