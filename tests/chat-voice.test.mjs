import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/screens/ChatVoice.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ available = true, granted = true, permissionGate } = {}) {
  const hooks = [];
  const listeners = new Set();
  const calls = [];
  let index = 0;
  let listener;
  let playing = false;
  const element = (type, props) => ({ type, props });
  const react = {
    useState(initial) {
      const key = index++;
      if (!(key in hooks)) hooks[key] = initial;
      return [hooks[key], value => { hooks[key] = value; }];
    },
    useRef(initial) {
      const key = index++;
      return hooks[key] ??= { current: initial };
    },
    useEffect(action, dependencies) {
      const key = index++;
      if (hooks[key]?.dependencies.every((value, position) => Object.is(value, dependencies[position]))) return;
      hooks[key]?.cleanup?.();
      hooks[key] = { dependencies, cleanup: action() };
    },
  };
  const appState = {
    currentState: 'active',
    addEventListener(_, callback) { listeners.add(callback); return { remove: () => listeners.delete(callback) }; },
  };
  const recorder = {
    uri: 'file:///voice.m4a',
    getStatus: () => ({ durationMillis: 3400 }),
    prepareToRecordAsync: async () => { calls.push('prepare'); },
    record: options => calls.push(['record', options]),
    stop: async () => {
      calls.push('stop');
      listener({ isFinished: true, hasError: false, url: recorder.uri });
    },
  };
  const player = {
    pause: () => { playing = false; calls.push('pause'); },
    play: () => { playing = true; calls.push('play'); },
    seekTo: async position => { calls.push(['seek', position]); },
  };
  const audio = {
    RecordingPresets: { HIGH_QUALITY: {} },
    useAudioRecorder(_, callback) { listener = callback; return recorder; },
    useAudioRecorderState: () => ({ canRecord: true, isRecording: true, durationMillis: 3400 }),
    useAudioPlayer: () => player,
    useAudioPlayerStatus: () => ({ playing, isLoaded: true, currentTime: 3.4, duration: 3.4, didJustFinish: !playing }),
    requestRecordingPermissionsAsync: async () => {
      calls.push('permission');
      if (permissionGate) await permissionGate;
      return { granted, canAskAgain: true };
    },
    setAudioModeAsync: async options => { calls.push(['mode', options]); },
  };
  const modules = {
    react,
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    'react-native': { AppState: appState, Text: 'Text', View: 'View', Platform: { OS: 'android' } },
    expo: { requireOptionalNativeModule: () => available ? {} : null },
    'expo-audio': audio,
    '../services/chatMedia': { maxVoiceDurationMs: 120_000, removeLocalChatFile: uri => calls.push(['delete', uri]) },
    './ChatControls': { Tool: 'Tool', Progress: 'Progress' },
    './chatStyles': { chatStyles: {} },
  };
  const api = {};
  new Function('require', 'exports', outputText)(name => {
    if (name === 'expo-audio') calls.push('loadAudio');
    return modules[name];
  }, api);
  return {
    api, calls,
    render(component, props = {}) { index = 0; return api[component](props); },
    background() { appState.currentState = 'background'; for (const callback of listeners) callback('background'); },
  };
}

function press(tree, title) {
  if (tree?.type === 'Tool' && tree.props.title === title) {
    tree.props.onPress();
    return true;
  }
  return Array.isArray(tree) ? tree.some(child => press(child, title))
    : !!tree?.props?.children && press(tree.props.children, title);
}

test('older builds skip the audio binding and recording requires explicit permission and action', async () => {
  const old = fixture({ available: false });
  assert.equal(old.api.voiceAvailable, false);
  assert.ok(!old.calls.includes('loadAudio'));
  const denied = fixture({ granted: false });
  const view = denied.render('VoiceRecorder', { onReady: () => assert.fail('Denied recording'), onClose: () => {} });
  assert.ok(!denied.calls.includes('permission'));
  assert.ok(press(view, 'Record'));
  await tick();
  assert.ok(denied.calls.includes('permission'));
  assert.ok(!denied.calls.includes('prepare'));
});

test('recording is capped, stops to preview, and cancellation or background discards the file', async () => {
  for (const action of ['Stop and preview', 'Cancel recording', 'background']) {
    const harness = fixture();
    const previews = [];
    const props = { onReady: value => previews.push(value), onClose: () => {} };
    assert.ok(press(harness.render('VoiceRecorder', props), 'Record'));
    await tick();
    const call = harness.calls.find(entry => entry[0] === 'record');
    assert.ok(call[1].forDuration > 119 && call[1].forDuration <= 120);
    assert.ok(harness.calls.some(entry => entry[0] === 'mode' && entry[1].allowsBackgroundRecording === false));
    if (action === 'background') harness.background();
    else assert.ok(press(harness.render('VoiceRecorder', props), action));
    await tick();
    assert.equal(harness.calls.filter(entry => entry === 'stop').length, 1);
    if (action === 'Stop and preview') assert.deepEqual(previews, [{ kind: 'voice', uri: 'file:///voice.m4a', durationMs: 3400 }]);
    else {
      assert.deepEqual(previews, []);
      assert.ok(harness.calls.some(entry => entry[0] === 'delete'));
    }
  }
});

test('permission arriving after cancellation cannot start a recording', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const harness = fixture({ permissionGate: promise });
  const props = { onReady: () => assert.fail('Cancelled recording'), onClose: () => {} };
  assert.ok(press(harness.render('VoiceRecorder', props), 'Record'));
  assert.ok(press(harness.render('VoiceRecorder', props), 'Cancel recording'));
  resolve();
  await tick();
  assert.ok(!harness.calls.includes('prepare'));
  assert.ok(!harness.calls.some(entry => entry[0] === 'record'));
});

test('voice playback can replay, pause, and stops playing in the background', async () => {
  const harness = fixture();
  const props = { uri: 'file:///voice.m4a', durationMs: 3400 };
  assert.ok(press(harness.render('VoicePlayback', props), 'Replay'));
  await tick();
  assert.deepEqual(harness.calls.filter(entry => entry === 'play' || entry[0] === 'seek'), [['seek', 0], 'play']);
  assert.ok(press(harness.render('VoicePlayback', props), 'Pause'));
  await tick();
  assert.ok(press(harness.render('VoicePlayback', props), 'Replay'));
  await tick();
  harness.background();
  assert.equal(harness.calls.at(-1), 'pause');
});
