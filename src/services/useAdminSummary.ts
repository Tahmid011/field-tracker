import { useEffect, useState } from 'react';
import type { Profile } from '../types/account';
import type { AttendanceShift } from '../types/attendance';
import type { StoreVisit } from '../types/visit';
import { watchAttendanceEmployees, watchShifts } from './attendance';
import { liveStaleAfterMs, watchLiveLocations, type LiveLocation } from './liveTracking';
import { watchVisits } from './visits';

export function useAdminSummary(profile: Profile, day: string, now: number) {
  const [employees, setEmployees] = useState<Profile[]>();
  const [shifts, setShifts] = useState<AttendanceShift[]>();
  const [visits, setVisits] = useState<StoreVisit[]>();
  const [locations, setLocations] = useState<LiveLocation[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (profile.role !== 'admin') return;
    setFailed(false);
    function source<T>(update: (records: T[] | undefined) => void) {
      update(undefined);
      return [
        (records: T[], current: boolean) => update(current ? records : undefined),
        () => { update(undefined); setFailed(true); },
      ] as const;
    }
    const stopEmployees = watchAttendanceEmployees(profile.companyId, ...source<Profile>(setEmployees));
    const stopShifts = watchShifts(profile, day, ...source<AttendanceShift>(setShifts));
    // The visits screen pages its history. The daily total needs every visit in this Dhaka date range.
    const stopVisits = watchVisits(profile, '', day, null, ...source<StoreVisit>(setVisits));
    const stopLocations = watchLiveLocations(profile.companyId, ...source<LiveLocation>(setLocations));
    return () => { stopEmployees(); stopShifts(); stopVisits(); stopLocations(); };
  }, [profile, day, attempt]);

  const active = employees?.filter(employee => employee.active);
  const fresh = new Set(locations?.filter(point => point.expiresAt.toMillis() > now &&
    now - point.updatedAt.toMillis() < liveStaleAfterMs).map(point => point.employeeUid));
  const sharing = locations && active?.filter(employee => fresh.has(employee.uid)).length;
  const byEmployee = new Map(shifts?.map(shift => [shift.employeeUid, shift]));
  const present = active?.filter(employee => byEmployee.has(employee.uid));
  const completed = present?.filter(employee => byEmployee.get(employee.uid)?.checkOutAt);
  const attendance = active && shifts && present && completed ? {
    total: active.length, onShift: present.length - completed.length,
    finished: completed.length, missing: active.length - present.length,
  } : undefined;

  return { employees, active, attendance, visits, sharing, failed, retry: () => setAttempt(value => value + 1) };
}
