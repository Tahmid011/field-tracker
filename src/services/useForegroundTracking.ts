import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { watchOpenShift } from './attendance';
import {
  requestBackgroundTrackingPermissions, restoreBackgroundTracking, startBackgroundTracking, stopBackgroundTracking,
  supportsBackgroundTracking,
} from './backgroundTracking';
import { liveStaleAfterMs, liveUpdateIntervalMs, locationAccess, publishLiveLocation, signalStop, usableFix,
  type PermissionAccuracy } from './liveTracking';
import type { Profile } from '../types/account';

export function useForegroundTracking(profile: Profile) {
  const { uid, companyId, role } = profile;
  // A prior boolean opt-in cannot be carried into a higher-precision watch.
  const [consentedAt, setConsentedAt] = useState<number | null>(null);
  const enabled = typeof consentedAt === 'number';
  const [access, setAccess] = useState<PermissionAccuracy>();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [shiftCurrent, setShiftCurrent] = useState(false);
  const [status, setStatus] = useState('Waiting for GPS');
  const [backgroundAvailable, setBackgroundAvailable] = useState(false);
  const [backgroundOn, setBackgroundOn] = useState(false);
  const wasBackground = useRef(false);
  wasBackground.current = backgroundOn;
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [backgroundError, setBackgroundError] = useState('');
  const stopWatch = useRef<() => void>(() => {});
  const backgroundRequest = useRef(0);
  const shift = useRef<{ id: string | null; current: boolean }>({ id: null, current: false });
  const sharingEnabled = useRef(false);
  const enablingBackground = useRef(false);

  function enable(at = Date.now()) {
    sharingEnabled.current = true;
    setConsentedAt(at);
  }

  function stop() {
    stopWatch.current();
    sharingEnabled.current = false;
    backgroundRequest.current++;
    setBackgroundOn(false);
    setConsentedAt(null);
    setAccess(undefined);
    setBackgroundError('');
    if (role === 'employee') void stopBackgroundTracking().catch(() => {
      setBackgroundError('Android could not stop the location service. Check app permissions.');
    });
  }

  async function enableBackground() {
    const activeShift = shift.current.id;
    if (enablingBackground.current || !backgroundAvailable || !activeShift || !shift.current.current || !sharingEnabled.current) return;
    const request = ++backgroundRequest.current;
    const stillConsenting = () => backgroundRequest.current === request &&
      sharingEnabled.current && shift.current.id === activeShift;
    enablingBackground.current = true;
    setBackgroundBusy(true);
    setBackgroundError('');
    try {
      await requestBackgroundTrackingPermissions();
      if (!stillConsenting()) return;
      stopWatch.current();
      const started = await startBackgroundTracking({ uid, companyId, shiftId: activeShift }, stillConsenting);
      if (!stillConsenting()) return;
      setBackgroundOn(started);
      if (!started) setBackgroundError('Open FieldTrack and enable background sharing again.');
    } catch (error) {
      if (stillConsenting()) setBackgroundError(error instanceof Error ? error.message : 'Could not start background sharing.');
    } finally {
      enablingBackground.current = false;
      setBackgroundBusy(false);
    }
  }

  useEffect(() => {
    if (role !== 'employee') return;
    let mounted = true;
    async function restore() {
      const request = backgroundRequest.current;
      const available = await supportsBackgroundTracking();
      if (!mounted) return;
      setBackgroundAvailable(available);
      if (!available || enablingBackground.current || backgroundRequest.current !== request) return;
      const session = await restoreBackgroundTracking(uid, companyId);
      if (!mounted || backgroundRequest.current !== request) return;
      if (session && !shift.current.current) return;
      if (session && shift.current.id !== session.shiftId) {
        stop();
      } else {
        setBackgroundOn(!!session);
        if (session) {
          setAccess(session.access);
          enable(session.consentedAt);
        } else if (wasBackground.current) stop();
      }
    }
    let restoring = false;
    const restoreOnOpen = () => {
      if (restoring) return;
      restoring = true;
      void restore().catch(() => {
        if (mounted) setBackgroundError('Could not verify Android background sharing.');
      }).finally(() => { restoring = false; });
    };
    const unsubscribe = watchOpenShift(uid, (next, current) => {
      const confirmed = shift.current.current;
      if (!current || next !== shift.current.id) stopWatch.current();
      if (current) {
        if (shift.current.id && shift.current.id !== next) stop();
        setShiftId(next);
        shift.current.id = next;
      }
      shift.current.current = current;
      setShiftCurrent(current);
      if (current && !confirmed) restoreOnOpen();
    }, () => {
      stop();
      shift.current.current = false;
      setShiftCurrent(false);
    });
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') stopWatch.current();
      if (state !== 'active' && sharingEnabled.current && !wasBackground.current && !enablingBackground.current) signalStop();
      setForeground(state === 'active');
      if (state === 'active') restoreOnOpen();
    });
    restoreOnOpen();
    return () => {
      mounted = false;
      backgroundRequest.current++;
      unsubscribe();
      subscription.remove();
      stopWatch.current();
    };
  }, [role, uid, companyId]);

  useEffect(() => {
    if (!backgroundOn || !foreground) return;
    let checking = false;
    let disposed = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void restoreBackgroundTracking(uid, companyId).then(session => {
        if (!disposed && !session) stop();
        else if (!disposed && session) setAccess(session.access);
      }).catch(() => {
        if (!disposed) setBackgroundError('Could not verify Android background sharing.');
      }).finally(() => { checking = false; });
    }, 10_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [backgroundOn, foreground, uid, companyId]);

  useEffect(() => {
    if (role !== 'employee' || typeof consentedAt !== 'number' || !foreground || !shiftCurrent || !shiftId || backgroundOn || backgroundBusy) return;
    const earliestFix = consentedAt;
    const session = { uid, companyId, shiftId };
    let cancelled = false;
    let writing = false;
    let confirmedAt: number | undefined;
    let checking = false;
    const stillSharing = () => !cancelled && sharingEnabled.current && AppState.currentState === 'active' &&
      shift.current.current && shift.current.id === session.shiftId;
    let subscription: Location.LocationSubscription | undefined;
    let providerCheck: ReturnType<typeof setInterval> | undefined;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      clearInterval(providerCheck);
      subscription?.remove();
    };
    stopWatch.current = cancel;
    const pause = (reason: string) => {
      if (cancelled) return;
      cancel();
      signalStop();
      setStatus(reason);
    };

    async function start() {
      setStatus('Waiting for GPS');
      const permission = locationAccess(await Location.getForegroundPermissionsAsync());
      if (!permission) {
        pause('Location permission is off. Allow location in Android settings, then turn sharing on again.');
        return;
      }
      if (!await Location.hasServicesEnabledAsync()) {
        pause('Location services are off. Turn them on, then turn sharing on again.');
        return;
      }
      if (!stillSharing()) return;
      setAccess(permission);

      subscription = await Location.watchPositionAsync({
        accuracy: permission === 'precise' ? Location.Accuracy.High : Location.Accuracy.Balanced,
        timeInterval: liveUpdateIntervalMs,
        distanceInterval: 0,
        mayShowUserSettingsDialog: false,
      }, async fix => {
        if (!stillSharing() || writing) return;
        if (!usableFix(fix, liveUpdateIntervalMs) || fix.timestamp < earliestFix) {
          setStatus('Waiting for a valid, fresh location fix.');
          return;
        }
        writing = true;
        try {
          const currentAccess = locationAccess(await Location.getForegroundPermissionsAsync());
          if (!stillSharing()) return;
          if (!currentAccess || currentAccess !== permission) {
            pause('Location permission changed. Check settings, then turn sharing on again.');
            return;
          }
          const sent = await publishLiveLocation(session, fix, liveUpdateIntervalMs, stillSharing, currentAccess);
          if (!cancelled && sent !== undefined && Date.now() - sent < liveStaleAfterMs) {
            confirmedAt = fix.timestamp;
            setStatus(fix.coords.accuracy! > 200 ? 'Sharing on · Low accuracy signal' : 'Live sharing on');
          }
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
        if (checking || !stillSharing()) return;
        if (confirmedAt !== undefined && Date.now() - confirmedAt >= liveStaleAfterMs) {
          confirmedAt = undefined;
          setStatus('Last update is stale. Waiting for a fresh GPS reading.');
        }
        checking = true;
        try {
          if (!await Location.hasServicesEnabledAsync() || locationAccess(await Location.getForegroundPermissionsAsync()) !== permission) {
            pause('Location services or permission changed. Check settings, then turn sharing on again.');
          }
        } catch {
          pause('GPS is unavailable. Check location settings, then turn sharing on again.');
        } finally {
          checking = false;
        }
      }, 10_000);
    }
    void start().catch(() => pause('GPS is unavailable. Check location settings, then turn sharing on again.'));
    return cancel;
  }, [role, consentedAt, foreground, shiftCurrent, shiftId, uid, companyId, backgroundOn, backgroundBusy]);

  const message = !enabled ? 'Live sharing off'
    : !shiftCurrent ? 'Waiting for shift confirmation'
    : !shiftId ? 'Live sharing will start after check-in'
    : backgroundOn ? 'Background sharing on'
    : !foreground ? 'Live sharing paused'
    : status;
  return {
    confirmedShift: shiftCurrent ? shiftId : undefined,
    message, enabled, enable, stop, access, backgroundOn, backgroundError, backgroundBusy, enableBackground,
    canEnableBackground: backgroundAvailable && enabled && foreground && shiftCurrent && !!shiftId && !backgroundOn,
  };
}
