import React, { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { LogManager } from '@maplibre/maplibre-react-native';
import { type } from '../ui/theme';

// Do not forward native HTTP errors containing the tile key to the JS console.
LogManager.onLog(({ message }) => /apiKey=|maps\.geoapify\.com/i.test(message));

export default function Attribution() {
  const [failed, setFailed] = useState(false);
  const link = (url: string, label: string) => <Text accessibilityRole="link" style={styles.link}
    onPress={() => void Linking.openURL(url).catch(() => setFailed(true))}>{label}</Text>;
  return <View>
    <Text style={styles.credits}>
      {link('https://www.geoapify.com/', 'Powered by Geoapify')} · {link('https://openmaptiles.org/', '© OpenMapTiles')}
      {' · '}{link('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}
    </Text>
    {failed && <Text style={type.error}>Could not open the attribution link.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  credits: { ...type.caption, fontSize: 12, textAlign: 'center' },
  link: { textDecorationLine: 'underline' },
});
