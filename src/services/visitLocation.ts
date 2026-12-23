import { AppState, Linking, Platform } from 'react-native';
import { reverseGeocodeAsync, type LocationGeocodedAddress } from 'expo-location';
import type { AttendanceLocation } from '../types/attendance';
import type { StoreVisit } from '../types/visit';

function clean(value: unknown) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim()
    : '';
}

export function placeLabel(address?: LocationGeocodedAddress) {
  if (!address) return;
  const city = clean(address.city) || clean(address.subregion) || clean(address.region);
  const local = [address.district, address.street, address.name].map(clean)
    .find(part => part && part.toLowerCase() !== city.toLowerCase() && !/^[\d\s.,+-]+$/.test(part));
  const parts = [local, city, clean(address.country)].filter((part): part is string => !!part);
  const label = local || city
    ? parts.filter((part, i) => parts.findIndex(other => other.toLowerCase() === part.toLowerCase()) === i).join(', ')
    : clean(address.formattedAddress);
  return label && label.length <= 160 ? label : undefined;
}

export function validVisitPoint(point?: AttendanceLocation): point is AttendanceLocation {
  return !!point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

// Submit-time only. An unavailable platform geocoder, a late result or an
// interrupted foreground session must never prevent saving the original fix.
export async function resolveVisitPlace(point: AttendanceLocation) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
  try {
    if (!validVisitPoint(point) || AppState.currentState !== 'active') return;
    const deadline = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), 2000);
      subscription = AppState.addEventListener('change', state => { if (state !== 'active') resolve(undefined); });
    });
    const { latitude, longitude } = point;
    const results = await Promise.race([reverseGeocodeAsync({ latitude, longitude }), deadline]);
    if (AppState.currentState === 'active') return placeLabel(results?.[0]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    subscription?.remove();
  }
}

export function visitLabels(visit: StoreVisit) {
  const name = clean(visit.placeName);
  const address = clean(visit.address);
  return { name, address, display: name || address || 'Location name unavailable' };
}

export function visitAccuracy(point: AttendanceLocation) {
  return Number.isFinite(point.accuracy) && point.accuracy > 0 ? point.accuracy : undefined;
}

export async function openVisitDirections(point: AttendanceLocation) {
  if (!validVisitPoint(point)) return false;
  const pair = point.latitude + ',' + point.longitude;
  const urls = Platform.OS === 'android' ? ['google.navigation:q=' + pair, 'geo:' + pair + '?q=' + pair] : [];
  urls.push('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(pair));
  for (const url of urls) {
    try { await Linking.openURL(url); return true; }
    catch { /* Fall through to the next installed handler or browser. */ }
  }
  return false;
}
