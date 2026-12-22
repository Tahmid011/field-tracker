import type { Profile } from '../types/account';
import type { Observation } from './geofenceMonitoring';
import { watchAttendanceEmployees } from './attendance';
import { isLivePoint, liveStaleAfterMs, watchLiveLocations, type LiveLocation } from './liveTracking';

export const filters = ['All', 'Live', 'Stale', 'Offline'] as const;
export type Filter = typeof filters[number];
type Entry = { employee: Profile; zone?: Observation; stopped?: boolean };
export type Located = Entry & { point: LiveLocation; status: 'Live' | 'Stale' };
export type TrackingRow = Located | (Entry & { point?: undefined; status: 'Offline' | 'Unknown' });

export type TrackingFeed = {
  employees?: Profile[];
  points?: LiveLocation[];
  rosterCurrent: boolean;
  pointsCurrent: boolean;
  error?: string;
};

export const emptyFeed: TrackingFeed = { rosterCurrent: false, pointsCurrent: false };

// Keep only the last server-confirmed snapshot of each stream during a connection loss.
export function watchTracking(companyId: string, receive: (feed: TrackingFeed) => void) {
  let feed = emptyFeed;
  function update(change: Partial<TrackingFeed>) {
    if (feed.error) return;
    feed = { ...feed, ...change };
    receive(feed);
  }
  function fail(error: string) { update({ ...emptyFeed, employees: [], points: [], error }); }
  const stopRoster = watchAttendanceEmployees(companyId, (employees, confirmed) => {
    update({ rosterCurrent: confirmed, ...(confirmed && { employees }) });
  }, () => fail('Could not load employees. Reopen Live Tracking to retry.'));
  const stopPoints = watchLiveLocations(companyId, (points, confirmed) => {
    update({ pointsCurrent: confirmed, ...(confirmed && { points }) });
  }, () => fail('Live tracking could not load. Check your connection and company access.'));
  return () => { stopRoster(); stopPoints(); };
}

function validPoint(point: LiveLocation, now: number) {
  const { latitude, longitude, accuracy, updatedAt, expiresAt } = point;
  if (typeof updatedAt?.toMillis !== 'function' || typeof expiresAt?.toMillis !== 'function') return false;
  const updated = updatedAt.toMillis();
  const expires = expiresAt.toMillis();
  return [latitude, longitude, accuracy, updated, expires].every(Number.isFinite) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && accuracy >= 0 && accuracy <= 10_000 &&
    updated <= now && expires > now;
}

export function trackingRoster(companyId: string, feed: TrackingFeed, now: number) {
  const current = feed.rosterCurrent && feed.pointsCurrent;
  const latest = new Map<string, LiveLocation>();
  let nextChange = Infinity;
  for (const point of feed.points ?? []) {
    if (point.companyId !== companyId || !validPoint(point, now)) continue;
    latest.set(point.employeeUid, point);
  }
  const rows: TrackingRow[] = [];
  for (const employee of feed.employees ?? []) {
    if (employee.companyId !== companyId || employee.role !== 'employee') continue;
    const point = employee.active === true ? latest.get(employee.uid) : undefined;
    if (!point || point.sharingStoppedAt) {
      rows.push({ employee, stopped: !!point?.sharingStoppedAt, status: current ? 'Offline' : 'Unknown' });
      continue;
    }
    const live = current && isLivePoint(point, now);
    nextChange = Math.min(nextChange, point.expiresAt.toMillis(),
      live ? point.updatedAt.toMillis() + liveStaleAfterMs : Infinity);
    rows.push({ employee, point, status: live ? 'Live' : 'Stale' });
  }
  return { rows, current, nextChange };
}

export function filterRoster(rows: TrackingRow[], search: string, filter: Filter) {
  const term = search.trim().toLowerCase();
  return rows.filter(({ employee, status }) => (filter === 'All' || filter === status) &&
    [employee.displayName, employee.employeeId].some(value => value?.toLowerCase().includes(term)));
}

export function locatedEmployees(rows: TrackingRow[]): Located[] {
  return rows.filter((row): row is Located => !!row.point);
}

// Selection stores IDs only. Removed, filtered and expired points must disappear even in an open sheet.
export function selectedEmployees(markers: Located[], ids: string[]) {
  const selected = new Set(ids);
  return markers.filter(row => selected.has(row.employee.uid));
}

export function pointDetails(point: LiveLocation) {
  return {
    timestamp: new Date(point.updatedAt.toMillis()).toLocaleString(undefined,
      { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Dhaka' }),
    coordinates: `${point.latitude.toFixed(3)}, ${point.longitude.toFixed(3)}`,
    accuracy: `±${Math.round(point.accuracy)} m`,
  };
}
