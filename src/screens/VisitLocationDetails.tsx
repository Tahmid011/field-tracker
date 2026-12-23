import React, { useState } from 'react';
import { Modal, Platform, Pressable, StatusBar, StyleSheet, Text, TurboModuleRegistry, View } from 'react-native';
import { mapConfig } from '../config/adminMap';
import { openVisitDirections, validVisitPoint, visitAccuracy, visitLabels } from '../services/visitLocation';
import type { StoreVisit } from '../types/visit';
import { Action, Detail, Feedback } from '../ui/controls';
import { colors, space, type } from '../ui/theme';

type Props = { visit: StoreVisit; timestamp: string };

function VisitMapSheet({ visit, timestamp, close }: Props & { close: () => void }) {
  const [config] = useState(() => mapConfig(process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY,
    Platform.OS === 'android' && !!TurboModuleRegistry.get('MLRNMapViewModule')));
  const supported = Math.abs(visit.location.latitude) <= 85;
  const Map = supported && config.styleURL ? require('./VisitMap').default as typeof import('./VisitMap').default : null;
  const accuracy = visitAccuracy(visit.location);
  return <Modal visible animationType="slide" onRequestClose={close}>
    <View style={styles.sheet}>
      <Text style={type.heading} numberOfLines={2}>{visit.storeName}</Text>
      <Text style={type.body} numberOfLines={2}>{visitLabels(visit).display}</Text>
      <Text style={type.caption}>{timestamp} · Dhaka time</Text>
      <Text style={type.caption}>{accuracy ? 'Reported GPS accuracy ±' + accuracy + ' m' : 'GPS accuracy unavailable'}</Text>
      {Map && config.styleURL ? <Map location={visit.location} styleURL={config.styleURL} />
        : <Feedback>{supported ? 'Map unavailable in this app configuration. You can still use Get Directions.'
          : 'This latitude is outside the map coverage. Use GPS Details for the saved coordinates.'}</Feedback>}
      <Action label="Close map" onPress={close} />
    </View>
  </Modal>;
}

export default function VisitLocationDetails({ visit, timestamp }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [error, setError] = useState(false);
  const point = visit.location;
  if (!validVisitPoint(point)) return <Feedback>Saved GPS coordinates are unavailable for this visit.</Feedback>;
  const accuracy = visitAccuracy(point);
  return <>
    <View style={styles.row}>
      <View style={styles.button}><Action secondary label="View on Map" icon="pin" onPress={() => setMapOpen(true)} /></View>
      <View style={styles.button}><Action secondary label="Get Directions" onPress={async () => {
        setError(false);
        if (!await openVisitDirections(point)) { setError(true); setExpanded(true); }
      }} /></View>
    </View>
    {error && <Feedback tone="error">No navigation app or browser could open. Copy the saved coordinates below.</Feedback>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.toggle}
      onPress={() => setExpanded(value => !value)}>
      <Text style={type.link}>GPS Details</Text>
      <Text style={type.link}>{expanded ? '−' : '+'}</Text>
    </Pressable>
    {expanded && <>
      <Detail label="Latitude" value={String(point.latitude)} />
      <Detail label="Longitude" value={String(point.longitude)} />
      <Detail label="Accuracy" value={accuracy ? '±' + accuracy + ' m' : 'Unavailable'} />
    </>}
    {mapOpen && <VisitMapSheet visit={visit} timestamp={timestamp} close={() => setMapOpen(false)} />}
  </>;
}

const styles = StyleSheet.create({
  sheet: { flex: 1, padding: space.lg, paddingTop: (StatusBar.currentHeight ?? 24) + space.md,
    paddingBottom: 44, gap: space.sm, backgroundColor: colors.canvas },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  button: { flexGrow: 1, flexBasis: 132 },
  toggle: { flexDirection: 'row', minHeight: 44, alignItems: 'center', justifyContent: 'space-between' },
});
