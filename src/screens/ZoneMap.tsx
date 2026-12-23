import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { areaLabel, circleError, maxZoneName, narrowZone, polygonError, preciseZoneWarningRadius, zoneError } from '../services/zoneGeometry';
import { changeDrawing, type Drawing, type DrawingAction } from '../services/polygonDrawing';
import { writeZone, ZoneConflict, type ZoneChange, type ZoneFeed } from '../services/zones';
import type { Located } from '../services/trackingRoster';
import type { Zone, ZoneCenter, ZoneFields, ZoneShape } from '../types/zone';
import { Action, Badge, Card, Feedback, Field, FilterChip, Icon } from '../ui/controls';
import { colors, radius, space, type } from '../ui/theme';
import EmployeeMap from './EmployeeMap';
import AssignmentManager from './AssignmentManager';
import type { Profile } from '../types/account';
import { watchZoneCounts } from '../services/zoneAssignments';

const accuracyHint = 'Small or narrow zones may show GPS Unknown. With precise GPS, a 10 m accuracy estimate needs more than 25 m of clearance from the edge. Older reports need more space.';

type Draft = {
  original?: Zone; name: string; active: boolean; center?: ZoneCenter; radius: string;
  polygon: boolean; drawing: Drawing;
};
type Props = {
  employees: Profile[];
  feed: ZoneFeed; retry: () => void; focused?: ZoneFeed; paused: boolean; accuracyUid?: string;
  companyId: string; markers: Located[]; focusKey: string; styleURL: string; onSelect: (ids: string[]) => void;
};

function coordinates(point: ZoneCenter) {
  return point.latitude.toFixed(6) + ', ' + point.longitude.toFixed(6);
}

function describe(zone: ZoneShape) {
  const size = zone.type === 'polygon' ? zone.points.length + ' points' : zone.radiusMeters + ' m radius';
  return size + ' · ' + areaLabel(zone);
}

function ZoneSummary({ zone }: { zone: Zone }) {
  return <View>
    <Text style={type.heading}>{zone.name}</Text>
    <Text style={type.body}>{describe(zone)} · {zone.active ? 'Active' : 'Inactive'}</Text>
    {zone.type !== 'polygon' && <Text style={type.caption}>{coordinates(zone)}</Text>}
  </View>;
}

export default function ZoneMap({ companyId, employees, feed, retry, focused, paused, ...mapProps }: Props) {
  const [list, setList] = useState(false);
  const [selectedId, select] = useState<string>();
  const [focus, setFocus] = useState<ZoneShape>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const ready = feed.state === 'ready';
  const selected = feed.records.find(zone => zone.id === selectedId);
  const [counts, setCounts] = useState<Map<string, number> | null>(null);
  const [countsFailed, setCountsFailed] = useState(false);
  const needCounts = !paused && !focused && ready && (list || (!!selected && !draft));
  useEffect(() => {
    setCounts(null);
    setCountsFailed(false);
    if (needCounts) return watchZoneCounts(companyId, setCounts, () => { setCounts(null); setCountsFailed(true); });
  }, [companyId, needCounts]);
  const assigned = counts && selected ? counts.get(selected.id) ?? 0 : undefined;

  useEffect(() => {
    if (feed.state === 'error') {
      setList(false);
      setDraft(undefined);
      select(undefined);
      setFocus(undefined);
      setNotice('');
    }
  }, [feed.state]);
  const center = draft?.center;
  const radiusMeters = draft && /^\d+$/.test(draft.radius.trim()) ? Number(draft.radius) : NaN;
  const circle = useMemo(() => center && { latitude: center.latitude, longitude: center.longitude, radiusMeters },
    [center, radiusMeters]);
  const drawing = draft?.polygon ? draft.drawing : undefined;
  const vertices = drawing?.points;
  const problem = useMemo(() => vertices && polygonError(vertices), [vertices]);
  const preview = useMemo<ZoneShape | undefined>(() => {
    if (vertices) return problem ? undefined : { type: 'polygon', points: vertices };
    return circle && !circleError(circle) ? circle : undefined;
  }, [vertices, problem, circle]);

  function reset() {
    setFocus(undefined);
    setDraft(undefined);
    select(undefined);
    setNotice('');
    setError('');
  }
  function edit(zone?: Zone) {
    reset();
    select(zone?.id);
    if (zone) setFocus({ ...zone });
    const polygon = zone?.type === 'polygon';
    setDraft({ original: zone, name: zone?.name ?? '', active: zone?.active ?? true, polygon,
      center: polygon ? undefined : zone, radius: String(polygon ? 500 : zone?.radiusMeters ?? 500),
      drawing: polygon ? { mode: 'finished', points: zone.points } : { mode: 'draw', points: [] } });
  }
  const draw = useCallback((action: DrawingAction) => {
    if (writing.current) return;
    setError('');
    setDraft(current => current?.polygon
      ? { ...current, drawing: changeDrawing(current.drawing, action) } : current);
  }, []);
  const move = useCallback((index: number) => draw({ kind: 'move', index }), [draw]);
  const addPoint = useCallback((point: ZoneCenter) => draw({ kind: 'tap', point }), [draw]);
  const pick = useCallback((point: ZoneCenter) => {
    if (writing.current) return;
    setError('');
    setDraft(current => current && { ...current, center: point });
  }, []);
  function update(change: Partial<Draft>) {
    setError('');
    setDraft(current => current && { ...current, ...change });
  }

  async function commit(change: ZoneChange) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await writeZone(companyId, change);
      reset();
      setNotice(change.action === 'delete' ? 'Zone deleted.' : 'Zone saved.');
    } catch (e) {
      setError(e instanceof ZoneConflict
        ? 'This zone changed or was deleted. Close this view and reopen the latest version.'
        : 'Could not confirm the change. Check your connection and admin access, then review saved zones.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function confirmSave() {
    if (!draft || !ready || busy) return;
    if (drawing && drawing.mode !== 'finished') return setError('Finish drawing before saving.');
    const shape = drawing ? preview : circle;
    if (!shape) return setError(drawing ? 'Check the boundary.' : 'Choose a center on the map first.');
    const fields: ZoneFields = { ...shape, name: draft.name.trim(), active: draft.active };
    const problem = zoneError(fields);
    if (problem) return setError(problem);
    const original = draft.original;
    Alert.alert(original ? 'Save zone changes?' : 'Create zone?',
      fields.name + '\n' + (fields.type === 'polygon' ? '' : coordinates(fields) + '\n') +
        describe(fields) + ' · ' + (fields.active ? 'Active' : 'Inactive'),
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Save', onPress: () => void commit(original
        ? { action: 'update', original, fields } : { action: 'create', fields }) }]);
  }
  function confirmDelete(zone: Zone) {
    if (assigned !== 0) return;
    Alert.alert('Delete zone?', 'Remove “' + zone.name + '” from the company map? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void commit({ action: 'delete', original: zone }) },
    ]);
  }

  if (paused) return null;
  if (focused) return <>
    {focused.state === 'ready' ? <Text style={type.caption}>{focused.records.length
      ? 'Active zones · ' + focused.records.map(z => z.name).join(', ') : 'No active boundaries available.'}</Text>
      : focused.state === 'error' ? <Action secondary label="Retry assigned zones" onPress={retry} />
      : <Feedback tone="loading">Checking assigned boundaries…</Feedback>}
    <EmployeeMap {...mapProps} zones={focused.records} focused />
  </>;
  return <>
    {feed.state === 'loading' && <Feedback tone="loading">Loading company zones…</Feedback>}
    {feed.state === 'offline' && <Feedback>Waiting for server confirmation. Zone changes are paused.</Feedback>}
    {feed.state === 'error' && <>
      <Feedback tone="error">Could not load zones. Check your connection and admin access.</Feedback>
      <Action secondary label="Retry zones" onPress={retry} />
    </>}
    {!!feed.invalid && <Feedback tone="error">Some saved zones have invalid data and are hidden.</Feedback>}
    {ready && !draft && <View style={styles.row}>
      <View style={styles.flex}><Action secondary label={'Zones (' + feed.records.length + ')'}
        disabled={busy} onPress={() => setList(true)} /></View>
      <View style={styles.flex}><Action label="New zone" icon="plus" disabled={busy} onPress={() => edit()} /></View>
    </View>}
    {draft && !draft.original && <View style={styles.chips}>
      <FilterChip label="Circular Zone" selected={!draft.polygon} disabled={busy} onPress={() => update({ polygon: false })} />
      <FilterChip label="Custom Area (Polygon)" selected={draft.polygon} disabled={busy} onPress={() => update({ polygon: true })} />
    </View>}
    {drawing ? <View style={styles.panel}>
      <Text style={type.label}>{draft?.name.trim() || 'Custom area'} · {drawing.points.length}/100 points{preview && ' · ' + areaLabel(preview)}</Text>
      <Text style={type.caption}>{drawing.mode === 'finished' ? 'Boundary ready. Review the zone below and save to confirm.'
        : drawing.mode === 'pan' ? 'Pan or zoom freely. Choose Draw to add points.'
        : drawing.moving !== undefined ? 'Tap the new location for point ' + (drawing.moving + 1) + '.'
        : 'Tap to add points. Tap a number to move it. The last point connects to the first.'}</Text>
      {drawing.mode !== 'finished' && <View style={styles.chips}>
        <FilterChip label={drawing.moving === undefined ? 'Draw' : 'Cancel move'} disabled={busy}
          selected={drawing.mode === 'draw' && drawing.moving === undefined} onPress={() => draw({ kind: 'draw' })} />
        <FilterChip label="Pan only" selected={drawing.mode === 'pan'} disabled={busy} onPress={() => draw({ kind: 'pan' })} />
      </View>}
    </View> : draft ? <Feedback>Press and hold to place the center, or pan the map and choose Use map center.</Feedback>
      : ready && !!feed.records.length && <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: '#1865B1' }]} /><Text style={type.caption}>Active</Text>
        <View style={[styles.dot, { backgroundColor: colors.muted }]} /><Text style={type.caption}>Inactive</Text>
        {selected && <Badge label="Selected" />}
      </View>}
    {selected && !draft && <Text style={type.label}>{selected.name} · {areaLabel(selected)}</Text>}
    <EmployeeMap {...mapProps} zones={feed.records} selectedId={selectedId} preview={preview} vertices={vertices}
      zoneFocus={focus} onPick={draft && !drawing && !busy ? pick : undefined} moving={drawing?.moving}
      onBoundaryTap={drawing?.mode === 'draw' && !busy ? addPoint : undefined}
      onMove={drawing?.mode === 'draw' && !busy ? move : undefined} />
    {drawing && (drawing.mode === 'finished'
      ? <Action secondary label="Edit boundary" icon="edit" disabled={busy} onPress={() => draw({ kind: 'draw' })} />
      : <View style={styles.panel}>
        {(drawing.error || (drawing.points.length >= 3 && problem)) &&
          <Text accessibilityRole="alert" style={type.error}>{drawing.error || problem}</Text>}
        <View style={styles.chips}>
          <FilterChip label="Undo" disabled={!drawing.points.length} selected={false} onPress={() => draw({ kind: 'undo' })} />
          <FilterChip label="Clear" disabled={!drawing.points.length} selected={false}
            onPress={() => Alert.alert('Clear drawing?', 'Remove every point from this draft?', [
              { text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => draw({ kind: 'clear' }) },
            ])} />
          <FilterChip label="Finish drawing" selected={!!preview} onPress={() => draw({ kind: 'finish' })} />
        </View>
        {!!drawing.points.length && <FlatList horizontal data={drawing.points} initialNumToRender={7}
          keyExtractor={(_, i) => String(i)} contentContainerStyle={styles.row}
          renderItem={({ index }) => <FilterChip label={'Move ' + (index + 1)} selected={drawing.moving === index}
            onPress={() => move(index)} />} />}
      </View>)}

    {busy && <Feedback tone="loading">Confirming zone change…</Feedback>}
    {!!notice && <Feedback tone="success">{notice}</Feedback>}
    {!!error && <Feedback tone="error">{error}</Feedback>}
    {draft ? <Card>
      <Text style={type.heading}>{draft.original ? 'Edit zone' : 'New zone'}</Text>
      {!drawing && <Text style={type.body}>{center ? 'Center · ' + coordinates(center) : 'Choose a center on the map above.'}</Text>}
      <Field label="Zone name" value={draft.name} placeholder="e.g. Central warehouse" editable={!busy}
        maxLength={maxZoneName} autoCapitalize="sentences" onChangeText={name => update({ name })} />
      {!drawing && <Field label="Radius in meters" value={draft.radius} keyboardType="number-pad" editable={!busy}
        onChangeText={radius => update({ radius })} />}
      {!drawing && circle && !preview && <Text style={type.error}>{circleError(circle)}</Text>}
      {((!drawing && radiusMeters > 0 && radiusMeters <= preciseZoneWarningRadius) || (drawing && preview && narrowZone(preview))) &&
        <Feedback>{accuracyHint}</Feedback>}
      <View style={styles.row}>
        <FilterChip label="Active" selected={draft.active} disabled={busy} onPress={() => update({ active: true })} />
        <FilterChip label="Inactive" selected={!draft.active} disabled={busy} onPress={() => update({ active: false })} />
      </View>
      {preview && <Action secondary label="Fit preview" icon="gps" onPress={() => setFocus({ ...preview })} />}
      <Action label={draft.original ? 'Save changes' : drawing ? 'Save zone' : 'Create zone'}
        disabled={busy || !ready || (!!drawing && drawing.mode !== 'finished')} onPress={confirmSave} />
      <Action secondary label="Cancel" disabled={busy} onPress={reset} />
    </Card> : selected && <Card>
      <ZoneSummary zone={selected} />
      {narrowZone(selected) && <Feedback>{accuracyHint}</Feedback>}
      <AssignmentManager key={selected.id} zone={selected} employees={employees} count={assigned} />
      {countsFailed && <Feedback tone="error">Could not verify assignments. Reopen the zone to retry.</Feedback>}
      {!!assigned && <Feedback>Remove all assigned employees and save before deleting this zone. Inactive assignments also block deletion.</Feedback>}
      <Action secondary label="Edit zone" icon="edit" disabled={busy} onPress={() => edit(selected)} />
      <View style={styles.row}>
        <View style={styles.flex}><Action secondary label="Close" disabled={busy} onPress={reset} /></View>
        <Pressable accessibilityRole="button" disabled={busy || assigned !== 0} style={styles.delete} onPress={() => confirmDelete(selected)}>
          <Text style={assigned === 0 ? type.error : type.caption}>Delete zone</Text>
        </Pressable>
      </View>
    </Card>}
    <Modal transparent visible={list && ready} onRequestClose={() => setList(false)} animationType="slide">
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Dismiss zones"
          onPress={() => setList(false)} />
        <View style={styles.sheet}>
          <Text style={type.heading}>Company zones</Text>
          <Text style={type.caption}>Select a zone to view it on the map, edit it or delete it.</Text>
          <FlatList data={feed.records} keyExtractor={zone => zone.id}
            ListEmptyComponent={<Feedback>No zones yet. Choose New zone to draw your first circle.</Feedback>}
            renderItem={({ item }) => <Pressable accessibilityRole="button" style={[styles.row, styles.item]}
              onPress={() => {
                reset();
                setList(false);
                select(item.id);
                setFocus({ ...item });
              }}>
              <View style={styles.flex}>
                <ZoneSummary zone={item} />
                <Text style={type.caption}>{counts ? 'Assigned employees · ' + (counts.get(item.id) ?? 0)
                  : countsFailed ? 'Count unavailable' : 'Checking assignments…'}</Text>
              </View><Icon name="chevron" />
            </Pressable>} />
          <Action secondary label="Close" onPress={() => setList(false)} />
        </View>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  panel: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  dot: { width: 11, height: 11, borderRadius: radius.pill },
  delete: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.lg },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(17,24,39,0.38)' },
  sheet: { maxHeight: '85%', backgroundColor: colors.card, borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg, padding: space.lg, paddingBottom: space.xxl, gap: space.md },
  item: { paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: colors.border },
});
