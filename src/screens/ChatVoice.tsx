import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import type { RecordingStatus } from 'expo-audio';
import { maxVoiceDurationMs, removeLocalChatFile } from '../services/chatMedia';
import type { LocalChatAttachment } from '../types/chat';
import { chatStyles as styles } from './chatStyles';

import { Progress, Tool } from './ChatControls';

// Load the JS binding only when the installed app has the native module.
const audio: typeof import('expo-audio') | null =
  Platform.OS === 'android' && requireOptionalNativeModule('ExpoAudio') ? require('expo-audio') : null;
export const voiceAvailable = audio !== null;

export function voiceTime(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

type Phase = 'idle' | 'permission' | 'preparing' | 'recording' | 'stopping';

export function VoiceRecorder({ onReady, onClose }: {
  onReady: (attachment: LocalChatAttachment) => void;
  onClose: () => void;
}) {
  const module = audio!;
  const [phase, setPhase] = useState<Phase>('idle');
  const [feedback, setFeedback] = useState('');
  const session = useRef<Phase>('idle');
  const generation = useRef(0);
  const preparing = useRef(false);
  const startedAt = useRef(0);
  const discarded = useRef(false);
  const durationAtStop = useRef(0);
  const recordingUri = useRef<string | null>(null);
  const mounted = useRef(true);
  const recorder = module.useAudioRecorder({
    ...module.RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64_000, directory: 'document',
  }, onStatus);
  const status = module.useAudioRecorderState(recorder, 250);

  function move(next: Phase) {
    session.current = next;
    if (mounted.current) setPhase(next);
  }

  function ready(uri: string | null, durationMs: number) {
    if (!uri || durationMs <= 0 || AppState.currentState !== 'active' || !mounted.current) {
      if (uri) removeLocalChatFile(uri);
      if (mounted.current) setFeedback('No recording was saved. Try again.');
      return;
    }
    onReady({ kind: 'voice', uri, durationMs: Math.min(maxVoiceDurationMs, durationMs) });
  }

  function onStatus(event: RecordingStatus) {
    if (session.current !== 'recording' && session.current !== 'stopping') return;
    if (event.isFinished) {
      move('idle');
      if (discarded.current || event.hasError || !mounted.current) {
        const uri = event.url ?? recordingUri.current;
        if (uri) removeLocalChatFile(uri);
        if (event.hasError && !discarded.current && mounted.current) setFeedback('The recording could not be saved.');
      } else {
        ready(event.url, durationAtStop.current || Date.now() - startedAt.current);
      }
      void module.setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    } else if (event.hasError || event.mediaServicesDidReset) {
      void finish(true, 'Recording was interrupted and discarded.');
    }
  }

  async function start() {
    if (session.current !== 'idle' || preparing.current) return;
    preparing.current = true;
    const id = ++generation.current;
    let started = false;
    setFeedback('');
    move('permission');
    try {
      const permission = await module.requestRecordingPermissionsAsync();
      if (id !== generation.current) return;
      if (!permission.granted) throw new Error(permission.canAskAgain
        ? 'Allow microphone access to record a voice message.' : 'Enable microphone access for FieldTrack in Android Settings.');
      if (AppState.currentState !== 'active') throw new Error('Return to FieldTrack and tap Record again.');
      move('preparing');
      await module.setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: false, shouldPlayInBackground: false });
      if (id !== generation.current) return;
      await recorder.prepareToRecordAsync();
      if (id !== generation.current || AppState.currentState !== 'active') {
        await recorder.stop().catch(() => {});
        if (recorder.uri) removeLocalChatFile(recorder.uri);
        return;
      }
      startedAt.current = Date.now();
      discarded.current = false;
      durationAtStop.current = 0;
      recordingUri.current = recorder.uri;
      // Leave room for the AAC container's final frame at the two-minute limit.
      recorder.record({ forDuration: (maxVoiceDurationMs - 250) / 1000 });
      started = true;
      move('recording');
    } catch (error) {
      if (id !== generation.current) return;
      if (recorder.uri) removeLocalChatFile(recorder.uri);
      move('idle');
      setFeedback(error instanceof Error ? error.message : 'Recording could not start.');
    } finally {
      preparing.current = false;
      if (!started) void module.setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
  }

  async function finish(discard: boolean, message = '') {
    generation.current++;
    if (discard) discarded.current = true;
    if (mounted.current && message) setFeedback(message);
    if (session.current === 'stopping') return;
    if (session.current === 'recording') {
      recordingUri.current = recorder.uri;
      durationAtStop.current = recorder.getStatus().durationMillis || Date.now() - startedAt.current;
      move('stopping');
      try {
        await recorder.stop();
        if (discarded.current && recordingUri.current) removeLocalChatFile(recordingUri.current);
      } catch {
        if (recordingUri.current) removeLocalChatFile(recordingUri.current);
        if (mounted.current && !discarded.current) setFeedback('The recording could not be saved.');
        move('idle');
      }
    } else {
      move('idle');
    }
    void module.setAudioModeAsync({ allowsRecording: false }).catch(() => {});
  }

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active' && ['preparing', 'recording', 'stopping'].includes(session.current)) {
        void finish(true, 'Recording was interrupted and discarded.');
      }
    });
    return () => {
      mounted.current = false;
      subscription.remove();
      if (session.current !== 'idle') void finish(true);
    };
  }, [recorder]);

  useEffect(() => {
    if (phase === 'recording' && session.current === 'recording' && status.canRecord && !status.isRecording &&
        status.durationMillis > 0 && Date.now() - startedAt.current > 750) {
      void finish(true, 'Recording was interrupted and discarded.');
    }
  }, [phase, status.canRecord, status.isRecording, status.durationMillis]);

  return <View style={styles.card}>
    <Text accessibilityLiveRegion="polite" style={styles.title}>{phase === 'recording'
      ? `Recording · ${voiceTime(Math.min(status.durationMillis, maxVoiceDurationMs))} / 2:00`
      : phase === 'idle' ? 'Voice message' : phase === 'stopping' ? 'Stopping recording…' : 'Preparing microphone…'}</Text>
    {phase === 'recording' && <Progress label="Recording duration" value={status.durationMillis / maxVoiceDurationMs} />}
    {!!feedback && <Text accessibilityRole="alert" style={styles.error}>{feedback}</Text>}
    <View style={styles.row}>
      {phase === 'idle' && <Tool filled title="Record" onPress={() => void start()} />}
      {phase === 'recording' && <Tool danger title="Stop and preview" onPress={() => void finish(false)} />}
      <Tool title="Cancel recording" onPress={() => { void finish(true).finally(onClose); }} />
    </View>
  </View>;
}

export function VoicePlayback({ uri, durationMs }: { uri: string; durationMs?: number }) {
  const module = audio!;
  const player = module.useAudioPlayer(uri, { updateInterval: 250 });
  const status = module.useAudioPlayerStatus(player);
  const [error, setError] = useState(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') player.pause();
    });
    return () => subscription.remove();
  }, [player]);
  return <View style={[styles.line, styles.player]}>
    <Tool filled title={status.playing ? 'Pause' : status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration) ? 'Replay' : 'Play'}
      disabled={!status.isLoaded && !status.error} onPress={() => void (async () => {
        try {
          if (status.playing) { player.pause(); return; }
          if (AppState.currentState !== 'active') return;
          setError(false);
          await module.setAudioModeAsync({ allowsRecording: false, shouldPlayInBackground: false, playsInSilentMode: true });
          if (AppState.currentState !== 'active') return;
          if (status.error) player.replace(uri);
          if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration)) await player.seekTo(0);
          if (AppState.currentState === 'active') player.play();
        } catch { setError(true); }
      })()} />
    <View style={styles.grow}>
      <Progress label="Playback" value={status.duration > 0 ? status.currentTime / status.duration : 0} />
      <Text style={styles.muted}>{status.isLoaded || status.error
        ? `${voiceTime(status.currentTime * 1000)} / ${voiceTime(status.duration * 1000 || durationMs || 0)}`
        : 'Loading audio…'}</Text>
      {!!(error || status.error) && <Text accessibilityRole="alert" style={styles.error}>Voice message could not play.</Text>}
    </View>
  </View>;
}
