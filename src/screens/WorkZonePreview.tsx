import React, { useEffect, useState } from 'react';
import { AppState, Modal, Platform, ScrollView, StyleSheet, Text, TurboModuleRegistry, View } from 'react-native';
import type { Profile } from '../types/account';
import type { Zone } from '../types/zone';
import { mapConfig } from '../config/adminMap';
import { areaLabel } from '../services/zoneGeometry';
import { watchMyZones } from '../services/zoneAssignments';
import type { ZoneFeed } from '../services/zones';
import { Action, Badge, Card, Feedback } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

export function zoneDescription(zone: Zone) {
  return zone.type === 'polygon' ? 'Polygon · ' + areaLabel(zone) : 'Circular · ' + zone.radiusMeters + ' m radius';
}

export function ZonePreview({ zone, close }: { zone: Zone; close: () => void }) {
  const [config] = useState(() => mapConfig(process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY,
    Platform.OS === 'android' && !!TurboModuleRegistry.get('MLRNMapViewModule')));
  const Map = config.styleURL ? require('./EmployeeMap').default as typeof import('./EmployeeMap').default : null;
  return <Modal visible onRequestClose={close} animationType="slide">
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={type.title}>{zone.name}</Text>
      <Text style={type.body}>{zoneDescription(zone)} · {zone.active ? 'Active' : 'Inactive'}</Text>
      {Map && config.styleURL
        ? <Map key={zone.id} markers={[]} onSelect={() => {}} focusKey={zone.id} zones={[zone]}
            zoneFocus={zone} styleURL={config.styleURL} />
        : <Feedback>Map preview is unavailable. Check the map configuration and development client.</Feedback>}
      <Action label="Close preview" secondary onPress={close} />
    </ScrollView>
  </Modal>;
}

export function MyWorkZones({ profile, label = 'My Work Zones' }: { profile: Profile; label?: string }) {
  const [visible, show] = useState(false);
  const [selected, select] = useState('');
  const [attempt, retry] = useState(0);
  const [feed, setFeed] = useState<ZoneFeed>();
  useEffect(() => {
    if (!visible || !profile.active || profile.role !== 'employee') return;
    let stop: (() => void) | undefined;
    function refresh(status: string) {
      stop?.();
      stop = undefined;
      setFeed(undefined);
      if (status === 'active') stop = watchMyZones(profile.companyId, profile.uid, setFeed);
    }
    refresh(AppState.currentState ?? 'active');
    const sub = AppState.addEventListener('change', refresh);
    return () => { sub.remove(); stop?.(); };
  }, [visible, attempt, profile.companyId, profile.uid, profile.role, profile.active]);
  const zone = feed?.records.find(item => item.id === selected);
  function close() { show(false); select(''); setFeed(undefined); }
  return <>
    <Action secondary icon="pin" label={label} onPress={() => show(true)} />
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={type.title}>My Work Zones</Text>
        <Text style={type.body}>Your company may use these areas for work-hour location monitoring.
          Viewing a zone does not start sharing. Your existing shift and location controls still apply.</Text>
        {!feed || feed.state === 'loading' ? <Feedback tone="loading">Loading assigned zones…</Feedback>
          : feed.state !== 'ready' ? <>
            <Feedback tone="error">Unable to verify your zones. Check your connection and access.</Feedback>
            <Action secondary label="Retry" onPress={() => retry(n => n + 1)} />
          </> : !feed.records.length ? <Feedback>You have no active work zones assigned.</Feedback>
          : feed.records.map(item => <Card key={item.id}>
            <View style={styles.row}>
              <Text style={[type.heading, { flex: 1 }]}>{item.name}</Text><Badge success label="Active" />
            </View>
            <Text style={type.body}>{zoneDescription(item)}</Text>
            <Action secondary icon="pin" label="View boundary" onPress={() => select(item.id)} />
          </Card>)}
        <Action label="Close" onPress={close} />
      </ScrollView>
      {zone && <ZonePreview zone={zone} close={() => select('')} />}
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingVertical: 44, gap: space.lg, backgroundColor: colors.canvas, flexGrow: 1 },
  row: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
});
