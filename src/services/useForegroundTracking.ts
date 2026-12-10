import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { watchOpenShift } from './attendance';
import { liveUpdateIntervalMs, publishLiveLocation } from './liveTracking';
import type { Profile } from '../types/account';

export function useForegroundTracking(profile: Profile) {
  const { uid, companyId, role } = profile;
  const [enabled, setEnabled] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [shiftCurrent, setShiftCurrent] = useState(false);
  const [status, setStatus] = useState('Waiting for GPS');
  const stopWatch = useRef<() => void>(() => {});
  const lastAttempt = useRef({ shiftId: '', time: 0 });

  function stop() {
    stopWatch.current();
    setEnabled(false);
  }

  useEffect(() => {
    if (role !== 'employee') return;
    let confirmedShift: string | null = null;
    const unsubscribe = watchOpenShift(uid, (next, current) => {
      if (!current || next !== confirmedShift) stopWatch.current();
      if (current) {
        if (confirmedShift && confirmedShift !== next) setEnabled(false);
        confirmedShift = next;
        setShiftId(next);
      }
      setShiftCurrent(current);
    }, () => {
      stopWatch.current();
      setShiftCurrent(false);
    });
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') stopWatch.current();
      setForeground(state === 'active');
    });
    return () => { unsubscribe(); subscription.remove(); };
  }, [role, uid, companyId]);

  useEffect(() => {
    if (role !== 'employee' || !enabled || !foreground || !shiftCurrent || !shiftId) return;
    const activeShift = shiftId;
    let cancelled = false;
    let writing = false;
    let subscription: Location.LocationSubscription | undefined;
    let providerCheck: ReturnType<typeof setInterval> | undefined;
    const cancel = () => {
      cancelled = true;
      clearInterval(providerCheck);
      subscription?.remove();
    };
    stopWatch.current = cancel;
    const pause = (reason: string) => {
      if (cancelled) return;
      cancel();
      setStatus(reason);
    };

    async function start() {
      setStatus('Waiting for GPS');
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) {
        pause('Location permission is off. Allow location in Android settings, then turn sharing on again.');
        return;
      }
      if (!await Location.hasServicesEnabledAsync()) {
        pause('Location services are off. Turn them on, then turn sharing on again.');
        return;
      }
      if (cancelled || AppState.currentState !== 'active') return;

      subscription = await Location.watchPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        timeInterval: liveUpdateIntervalMs,
        distanceInterval: 0,
        mayShowUserSettingsDialog: false,
      }, async ({ coords, timestamp }) => {
        if (cancelled || AppState.currentState !== 'active' || writing) return;
        const now = Date.now();
        const { latitude, longitude, accuracy } = coords;
        if (accuracy === null || ![latitude, longitude, accuracy].every(Number.isFinite) ||
            accuracy < 0 || accuracy > 10_000 || now - timestamp > liveUpdateIntervalMs) return;
        if (lastAttempt.current.shiftId === activeShift && now - lastAttempt.current.time < liveUpdateIntervalMs) return;
        lastAttempt.current = { shiftId: activeShift, time: now };
        writing = true;
        try {
          await publishLiveLocation(uid, companyId, activeShift, latitude, longitude, accuracy,
            () => !cancelled && AppState.currentState === 'active');
          if (!cancelled) setStatus('Sharing live location');
        } catch {
          if (!cancelled) setStatus('Location update failed. Waiting for the next GPS reading.');
        } finally {
          writing = false;
        }
      }, () => pause('GPS is unavailable. Check location settings, then turn sharing on again.'));
      if (cancelled) {
        subscription.remove();
        return;
      }
      providerCheck = setInterval(async () => {
        try {
          if (!await Location.hasServicesEnabledAsync() || !(await Location.getForegroundPermissionsAsync()).granted) {
            pause('Location services or permission is off. Check settings, then turn sharing on again.');
          }
        } catch {
          pause('GPS is unavailable. Check location settings, then turn sharing on again.');
        }
      }, 10_000);
    }
    void start().catch(() => pause('GPS is unavailable. Check location settings, then turn sharing on again.'));
    return cancel;
  }, [role, enabled, foreground, shiftCurrent, shiftId, uid, companyId]);

  const message = !enabled ? 'Live sharing off'
    : !shiftCurrent ? 'Waiting for shift confirmation'
    : !shiftId ? 'Live sharing will start after check-in'
    : !foreground ? 'Live sharing paused'
    : status;
  return { message, enabled, enable: () => setEnabled(true), stop };
}
