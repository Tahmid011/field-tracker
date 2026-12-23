import type { Timestamp } from 'firebase/firestore';
import type { TrackingRow } from './trackingRoster';

export const indicators = {
  OUTSIDE: { label: 'Outside Zone', color: '#DC2626' },
  INSIDE: { label: 'Inside Zone', color: '#16A34A' },
  PENDING_EXIT: { label: 'Pending Exit', color: '#F97316' },
  UNKNOWN: { label: 'GPS Unknown', color: '#EAB308' },
  UNASSIGNED: { label: 'Unassigned', color: '#2563EB' },
  NOT_TRACKING: { label: 'Not Tracking', color: '#94A3B8' },
};
export type Status = keyof typeof indicators;
export type ZoneFilter = Status | 'All';
export type State = {
  precisionMode?: 'legacy' | 'unmarked' | 'precise6' | null;
  companyId: string; employeeUid: string; status: Status; shiftId?: string; sharingId?: string;
  sampleAt?: Timestamp; validUntil?: Timestamp; incidentId?: string | null;
  firstOutsideAt?: Timestamp; confirmedAt?: Timestamp; pendingAt?: Timestamp;
};
export type Incident = {
  id: string; companyId: string; employeeUid: string; firstOutsideAt: Timestamp; confirmedAt: Timestamp;
  resolvedAt?: Timestamp; resolution: string | null; durationMs?: number | null;
};
export type Observation = { status: Status; state?: State };
export const milliseconds = (stamp?: Timestamp | null) => stamp?.toMillis?.() ?? NaN;
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric',
  month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function dhaka(stamp?: Timestamp) {
  const t = milliseconds(stamp);
  return Number.isFinite(t) ? date.format(t) : 'Unavailable';
}

export function duration(start: Timestamp | undefined, end: number) {
  const elapsed = end - milliseconds(start);
  if (!Number.isFinite(elapsed) || elapsed < 0) return 'Unavailable';
  const minutes = Math.floor(elapsed / 60000);
  return minutes < 1 ? 'Under a minute' : minutes < 60 ? minutes + ' min'
    : Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
}

export function incidentLabel(resolution: string | null, current?: Status) {
  if (resolution === 'RETURNED') return 'Returned';
  if (resolution) return 'Monitoring ended';
  return current === 'OUTSIDE' ? 'Outside Zone' : 'Open · confirmation suspended';
}

// An open incident can resolve between page taps. Keep the last nonempty page visible.
export function activePage(incidents: Incident[], page: number) {
  const index = Math.min(page, Math.max(0, Math.ceil(incidents.length / 20) - 1));
  return { index, items: incidents.slice(index * 20, index * 20 + 20), more: (index + 1) * 20 < incidents.length };
}

// Mirrors functions/geofence.js effectiveStatus. Never extend the backend deadline.
export function currentStatus(state: State | undefined, now: number): Status {
  if (!state || state.status === 'NOT_TRACKING') return 'NOT_TRACKING';
  if (state.status === 'UNASSIGNED') return 'UNASSIGNED';
  if (!state.precisionMode || !['legacy', 'unmarked', 'precise6'].includes(state.precisionMode)) return 'UNKNOWN';
  const at = milliseconds(state.sampleAt);
  if (!(at <= now && now < milliseconds(state.validUntil) && now < at + 480000)) return 'UNKNOWN';
  if (state.status === 'OUTSIDE' && (!state.incidentId || !(milliseconds(state.confirmedAt) <= at))) return 'UNKNOWN';
  return Object.prototype.hasOwnProperty.call(indicators, state.status) ? state.status : 'UNKNOWN';
}

export function summarize(rows: TrackingRow[], states: Map<string, State> | undefined, now: number) {
  const counts = { All: rows.length, OUTSIDE: 0, INSIDE: 0, UNKNOWN: 0,
    PENDING_EXIT: 0, NOT_TRACKING: 0, UNASSIGNED: 0 };
  let nextChange = Infinity;
  const observed = rows.map(row => {
    const { employee, point } = row;
    const candidate = states?.get(employee.uid);
    const state = candidate?.companyId === employee.companyId && candidate.employeeUid === employee.uid
      ? candidate : undefined;
    let status: Status = states ? currentStatus(state, now) : 'UNKNOWN';
    if (!employee.active || row.stopped) status = 'NOT_TRACKING';
    else if (state && status !== 'NOT_TRACKING' && status !== 'UNASSIGNED') {
      // Independent snapshots may arrive in either order, especially after a new shift.
      if (row.status !== 'Live' || !point || !state.sharingId || state.sharingId !== point.sharingId ||
          !state.shiftId || state.shiftId !== point.shiftId ||
          milliseconds(state.sampleAt) !== milliseconds(point.updatedAt)) status = 'UNKNOWN';
      if (status !== 'UNKNOWN') nextChange = Math.min(nextChange,
        milliseconds(state.validUntil), milliseconds(state.sampleAt) + 480000);
    }
    counts[status]++;
    return { ...row, zone: { status, state } };
  });
  return { rows: observed, counts, nextChange };
}

export function byZone(rows: TrackingRow[], filter: ZoneFilter) {
  return filter === 'All' ? rows : rows.filter(row => row.zone?.status === filter);
}

export function groupStatus(rows: TrackingRow[]) {
  const outside = rows.filter(row => row.zone?.status === 'OUTSIDE').length;
  const status = outside ? 'OUTSIDE' : rows[0]?.zone?.status ?? 'NOT_TRACKING';
  return { ...indicators[status], outside };
}
