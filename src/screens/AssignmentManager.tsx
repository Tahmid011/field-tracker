import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Profile } from '../types/account';
import type { Zone } from '../types/zone';
import { watchAssignedDetails, type ZoneFeed } from '../services/zones';
import type { ZoneAssignment } from '../types/zoneAssignment';
import { changesFor, saveAssignments, watchAssignments } from '../services/zoneAssignments';
import { Action, Badge, Feedback, Field, FilterChip } from '../ui/controls';
import { colors, space, type } from '../ui/theme';
import { ZonePreview, zoneDescription } from './WorkZonePreview';

type Props = { employee: Profile; catalog?: ZoneFeed; browse: () => void } |
  { zone: Zone; employees: Profile[]; count?: number };
type Option = { id: string; title: string; detail: string; active: boolean; zone?: Zone };
type Draft = { original: Map<string, string>; selected: Set<string> };

function describeError(code?: string) {
  if (code === 'functions/aborted') return 'Assignments changed. Discard the draft and reopen to review the latest assignments.';
  if (code === 'functions/failed-precondition') return 'A zone or employee is inactive. Review your selection.';
  if (code === 'functions/not-found') return 'The assignment function is unavailable. Check the local Functions terminal.';
  return 'Could not confirm changes. Check your access and connection, then review the current assignments.';
}

export default function AssignmentManager(props: Props) {
  const byEmployee = 'employee' in props;
  const side = byEmployee ? 'employee' : 'zone';
  const owner = byEmployee ? props.employee : props.zone;
  const companyId = owner.companyId;
  const id = byEmployee ? props.employee.uid : props.zone.id;
  const [open, show] = useState(false);
  const [previewId, preview] = useState('');
  const [links, setLinks] = useState<ZoneAssignment[] | null>(null);
  const [details, setDetails] = useState<ZoneFeed>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [assignedOnly, filter] = useState(!byEmployee);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const watching = byEmployee || open;
  useEffect(() => {
    setLinks(null);
    setFailed(false);
    if (!watching) return;
    return watchAssignments({ companyId, side, id }, setLinks, () => { setFailed(true); setLinks(null); });
  }, [companyId, side, id, watching, attempt]);

  const current = useMemo(() => new Map(links?.map(link =>
    [byEmployee ? link.zoneId : link.employeeUid, link.version])), [links, byEmployee]);
  const browsing = byEmployee && !!props.catalog;
  useEffect(() => {
    setDetails(undefined);
    if (byEmployee && !browsing && current.size) {
      return watchAssignedDetails(companyId, [...current.keys()], setDetails);
    }
  }, [current, companyId, byEmployee, browsing]);
  const feed = byEmployee ? props.catalog ?? details : undefined;
  const zones = feed?.records;
  const selected = draft?.selected ?? new Set(current.keys());
  const changes = changesFor({ companyId, side, id }, draft?.original ?? current, selected);
  const changed = changes.add.length + changes.remove.length;
  const conflict = !!draft && !!links && (draft.original.size !== current.size ||
    [...current].some(([key, version]) => draft.original.get(key) !== version));
  const ready = !!links && (!byEmployee || feed?.state === 'ready' || (!open && !current.size));
  const options = useMemo(() => {
    const items = new Map<string, Option>();
    if (!watching) return items;
    if (byEmployee) {
      for (const zone of zones ?? []) items.set(zone.id, {
        id: zone.id, title: zone.name, detail: zoneDescription(zone), active: zone.active, zone,
      });
    } else {
      for (const p of props.employees) if (p.role === 'employee' && p.companyId === companyId) {
        items.set(p.uid, { id: p.uid, title: p.displayName, detail: 'ID · ' + (p.employeeId || p.uid), active: p.active });
      }
    }
    for (const key of current.keys()) if (!items.has(key)) items.set(key, {
      id: key, title: byEmployee ? 'Unavailable zone' : 'Unavailable employee', detail: key, active: false,
    });
    return items;
  }, [byEmployee ? zones : props.employees, byEmployee, current, companyId, watching]);
  const term = search.trim().toLowerCase();
  const matches = open ? [...options.values()].filter(item =>
    (!assignedOnly || selected.has(item.id)) && (!term || (item.title + ' ' + item.detail).toLowerCase().includes(term))) : [];
  const zone = options.get(previewId)?.zone;

  function close() {
    setDraft(undefined);
    setSearch('');
    setMessage('');
    filter(!byEmployee);
    show(false);
  }
  function cancel() {
    if (pending.current) return;
    if (!changed) return close();
    Alert.alert('Discard unsaved changes?', 'Your saved assignments will stay the same.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: close },
    ]);
  }
  function toggle(item: Option) {
    const remove = selected.has(item.id);
    const apply = () => {
      const next = new Set(selected);
      if (remove) next.delete(item.id);
      else next.add(item.id);
      const original = draft?.original ?? current;
      setDraft(next.size === original.size && [...next].every(key => original.has(key))
        ? undefined : { original, selected: next });
      setMessage('');
    };
    if (remove && current.has(item.id)) {
      Alert.alert('Remove assignment?', item.title + ' will be unassigned when you save changes.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: apply },
      ]);
    } else apply();
  }
  async function save() {
    if (pending.current || !ready || !changed || conflict || changed > 200) return;
    pending.current = true;
    setBusy(true);
    try {
      await saveAssignments(changes);
      close();
    } catch (error) {
      setMessage(describeError((error as { code?: string }).code));
    } finally { pending.current = false; setBusy(false); }
  }
  const status = failed || feed?.state === 'error' ? <>
    <Feedback tone="error">Unable to load assignments.</Feedback>
    <Action secondary label="Retry assignments" onPress={() => {
      if (byEmployee && props.catalog?.state === 'error') props.browse();
      retry(n => n + 1);
    }} />
  </> : feed?.state === 'offline' ? <Feedback>Waiting for a connection. Changes are paused.</Feedback>
    : !ready ? <Feedback tone="loading">Waiting for confirmed assignments…</Feedback> : null;
  const renderRow = (item: Option, editable: boolean) => {
    const checked = selected.has(item.id);
    const disabled = busy || conflict || (!checked && !current.has(item.id) && (!item.active || !owner.active));
    return <View key={item.id} style={styles.item}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={type.label}>{item.title}</Text>
          <Text style={type.caption}>{item.detail}</Text>
        </View>
        <Badge label={item.active ? 'Active' : 'Inactive'} success={item.active} neutral={!item.active} />
      </View>
      <View style={styles.row}>
        {item.zone && <Pressable accessibilityRole="button" style={styles.link} onPress={() => preview(item.id)}>
          <Text style={type.link}>Preview map</Text>
        </Pressable>}
        {editable && <FilterChip selected={checked} disabled={disabled}
          label={checked ? '✓ Selected · Remove' : current.has(item.id) ? 'Undo removal' : disabled ? 'Unavailable' : 'Select'}
          onPress={() => toggle(item)} />}
      </View>
    </View>;
  };
  return <>
    {byEmployee && <>
      <Text style={type.heading}>Assigned Zones</Text>
      {status ?? (current.size ? [...current.keys()].map(key => renderRow(options.get(key)!, false))
        : <Text style={type.body}>No assigned zones.</Text>)}
    </>}
    <Action secondary icon={byEmployee ? 'pin' : 'team'} disabled={byEmployee && !ready}
      label={byEmployee ? (owner.active ? 'Assign Zone' : 'Manage assigned zones') :
        'Assigned employees' + (props.count === undefined ? '' : ' (' + props.count + ')')}
      onPress={() => { if (byEmployee) props.browse(); show(true); }} />
    <Modal visible={open} animationType="slide" onRequestClose={cancel}>
      <View style={styles.page}>
        <Text style={type.heading}>{byEmployee ? props.employee.displayName : props.zone.name}</Text>
        <Text style={type.body}>{byEmployee ? 'Assigned zones' : 'Assigned employees'} · {selected.size} selected</Text>
        {!owner.active && <Feedback>Inactive. Existing assignments are paused and can be removed.</Feedback>}
        <Field label={byEmployee ? 'Search zones' : 'Search employees'} icon="search"
          placeholder={byEmployee ? 'Zone name or type' : 'Employee name or ID'} value={search} onChangeText={setSearch} />
        <View style={styles.row}>
          <FilterChip label="Assigned" selected={assignedOnly} onPress={() => filter(true)} />
          <FilterChip label={byEmployee ? 'All zones' : 'All employees'} selected={!assignedOnly} onPress={() => filter(false)} />
        </View>
        {status}
        <FlatList style={styles.flex} keyboardShouldPersistTaps="handled" keyExtractor={item => item.id}
          data={ready ? matches : []} renderItem={({ item }) => renderRow(item, true)}
          ListEmptyComponent={ready ? <Text style={type.body}>{assignedOnly && !term ? 'No assignments selected.' : 'No matches.'}</Text> : undefined} />
        {!!changed && !conflict && <Text style={type.caption}>Unsaved · {changes.add.length} to add · {changes.remove.length} to remove</Text>}
        {conflict && <Feedback tone="error">Assignments changed elsewhere. Close and reopen to review.</Feedback>}
        {changed > 200 && <Feedback>Save up to 200 changes at a time.</Feedback>}
        {!!message && <Feedback tone="error">{message}</Feedback>}
        <View style={styles.row}>
          <View style={styles.flex}><Action secondary label={changed ? 'Cancel' : 'Close'} disabled={busy} onPress={cancel} /></View>
          <View style={{ flex: 1.5 }}><Action label={busy ? 'Saving…' : 'Save changes'} onPress={save}
            disabled={!changed || changed > 200 || !ready || conflict || busy} /></View>
        </View>
        {open && zone && <ZonePreview zone={zone} close={() => preview('')} />}
      </View>
    </Modal>
    {!open && zone && <ZonePreview zone={zone} close={() => preview('')} />}
  </>;
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: space.lg, paddingVertical: 38, backgroundColor: colors.card, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: space.sm, gap: space.xs },
  flex: { flex: 1 },
  link: { minHeight: 44, justifyContent: 'center' },
});
