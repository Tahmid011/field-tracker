export function mapConfig(key: string | undefined, nativeAvailable: boolean) {
  const value = key?.trim();
  if (!value) return { message: 'Map View is unavailable because the map service is not configured. Use List View to see employee reports.' };
  if (!nativeAvailable) return { message: 'This app version needs an update for Map View. You can still use List View.' };
  return { styleURL: `https://maps.geoapify.com/v1/styles/osm-bright/style.json?apiKey=${encodeURIComponent(value)}` };
}

export type LoadState = 'loading' | 'slow' | 'ready' | 'failed';

// Only an explicit user retry starts a new request after a load failure.
export function mapLoadState(state: LoadState, event: 'timeout' | 'loaded' | 'error' | 'retry'): LoadState {
  if (event === 'retry') return 'loading';
  if (state === 'failed') return state;
  if (event === 'error') return 'failed';
  if (state === 'ready') return state;
  return event === 'loaded' ? 'ready' : 'slow';
}
